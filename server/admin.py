"""/api/admin: 관리자 전용 (관리 탭)

POST {"session", "action", ...} → {"ok", "result"} / {"ok": false, "error"}
관리자 계정끼리는 비밀번호 초기화·삭제 불가.
"""
import json
import logging
import os
import secrets
import sqlite3
import time

from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse

import community
import stats
from api_call import DAYS_OK, PLATFORMS, OpError, clean_tracked, save_tracked
from groups import NAME_MAX, NOTICE_GID, groups_of, new_gid, normalize
from notice import NOTICE_GROUP, NOTICE_IDS
from auth import hash_pw, sha, user_by_session
from collector import collector, get_login_state
from collector.runner import AUTO_EVERY_MS, LOGIN_ACCTS, kv_get, page_urls
from db import DB_PATH, GHOST_ID, delete_user, get_db, reset_seen

router = APIRouter()
log = logging.getLogger("admin")

RESET_PW = "000000"       # 비밀번호 초기화 값
STALE_MS = 2 * AUTO_EVERY_MS + 10 * 60000   # 이보다 오래 성공이 없으면 '오래됨'


def now_ms() -> int:
    return int(time.time() * 1000)


def _uid(p) -> str:
    u = p.get("uid")
    if not isinstance(u, str) or not 1 <= len(u) <= 40:
        raise OpError("사용자 아이디가 올바르지 않습니다.")
    return u


def _user(db, uid: str):
    u = db.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
    if not u or u["id"] == GHOST_ID:   # 예약 계정 제외
        raise OpError("없는 사용자입니다(이미 삭제되었을 수 있습니다).")
    return u


def _state(db, uid: str) -> dict:
    """사용자 상태 읽기"""
    db.execute("INSERT OR IGNORE INTO user_state(user_id) VALUES (?)", (uid,))
    r = db.execute("SELECT * FROM user_state WHERE user_id = ?", (uid,)).fetchone()
    tracked, groups = normalize(json.loads(r["tracked"]), json.loads(r["groups"] or "[]"))
    return {"tracked": tracked, "groups": groups, "settings": json.loads(r["settings"]), "windowDays": r["window_days"],
            "status": json.loads(r["status"]), "clearedBefore": r["cleared_before"]}


def _not_admin(u, what: str):
    if u["is_admin"]:
        raise OpError(f"관리자 계정은 여기서 {what}할 수 없습니다.")


# ---------- 사용자 ----------
def users(db):
    """사용자 목록 요약"""
    rows = db.execute("""SELECT u.id, u.is_admin, u.must_change, u.created_at, s.tracked, s.groups, s.status,
                                (SELECT COUNT(*) FROM sessions x WHERE x.user_id = u.id AND x.expires_at > ? AND x.sv = u.sv) AS logins
                         FROM users u LEFT JOIN user_state s ON s.user_id = u.id WHERE u.id != ? ORDER BY u.is_admin DESC, u.id""",
                      (now_ms(), GHOST_ID)).fetchall()
    out = []
    for r in rows:
        tracked = json.loads(r["tracked"] or "[]")
        st = json.loads(r["status"] or "{}")
        out.append({"id": r["id"], "admin": bool(r["is_admin"]), "mustChange": bool(r["must_change"]), "createdAt": r["created_at"],
                    "accounts": sum(1 for t in tracked if t.get("id") not in NOTICE_IDS),
                    "hidden": sum(1 for t in tracked if t.get("hidden") is True and t.get("id") not in NOTICE_IDS),
                    "groups": sum(1 for g in json.loads(r["groups"] or "[]") if g.get("id") != NOTICE_GID), "logins": r["logins"],
                    "running": bool(st.get("running")), "lastRun": st.get("lastRun") or 0, "message": st.get("message") or ""})
    return out


def user_detail(db, uid: str):
    """사용자 한 명 상세"""
    u = _user(db, uid)
    st = _state(db, uid)
    vias = [t["id"] for t in st["tracked"]]
    counts = {}
    if vias:
        marks = ",".join("?" * len(vias))
        for r in db.execute(f"""SELECT v.via, COUNT(*) AS n, MAX(i.published_at) AS last FROM item_via v JOIN items i ON i.id = v.item_id
                                WHERE v.via IN ({marks}) AND MAX(i.collected_at, i.seen_at) > ? GROUP BY v.via""", (*vias, st["clearedBefore"])):
            counts[r["via"]] = {"n": r["n"], "last": r["last"] or ""}
    seen = db.execute("SELECT COUNT(*) FROM seen WHERE user_id = ?", (uid,)).fetchone()[0]
    logins = db.execute("SELECT COUNT(*) FROM sessions WHERE user_id = ? AND expires_at > ? AND sv = ?", (uid, now_ms(), u["sv"])).fetchone()[0]
    return {"id": u["id"], "admin": bool(u["is_admin"]), "mustChange": bool(u["must_change"]), "createdAt": u["created_at"],
            "logins": logins, "seen": seen, **st, "counts": counts}


def edit_tracked(db, uid: str, p: dict):
    """추적 계정·그룹 수정 → 다시 보이게 된 계정 ID 목록"""
    ch = p.get("change")
    if not isinstance(ch, dict):
        raise OpError("무엇을 고칠지 알 수 없습니다.")
    st = _state(db, uid)
    tracked, groups = st["tracked"], st["groups"]
    was_hidden = {t["id"] for t in tracked if t.get("hidden") is True}
    gid = p.get("gid") if isinstance(p.get("gid"), str) else ""
    grp = next((g for g in groups if g["id"] == gid), None) if gid else None
    if gid and not grp:
        raise OpError("그룹을 찾지 못했습니다(사용자가 그새 바꿨을 수 있습니다).")
    if grp and grp["id"] == NOTICE_GID:
        raise OpError("공지 그룹은 사용자가 보기 방식을 정합니다. 여기서는 바꿀 수 없습니다.")
    if isinstance(ch.get("rename"), str):
        name = ch["rename"].strip()[:NAME_MAX]
        if not grp or not name:
            raise OpError("바꿀 그룹과 새 이름을 정하세요.")
        if name == NOTICE_GROUP or any(g["name"] == name and g is not grp for g in groups):
            raise OpError(f"‘{name}’ 그룹이 이미 있습니다.")
        grp["name"] = name
    else:
        ids = p.get("ids")
        want = {x for x in ids if isinstance(x, str)} if isinstance(ids, list) else set()
        have = {t["id"] for t in tracked}
        if not want & have:
            raise OpError("고칠 계정을 찾지 못했습니다(사용자가 그새 바꿨을 수 있습니다).")
        asked = want & have
        want = asked - NOTICE_IDS   # 공지 계정은 제외
        if ch.get("remove") is True:
            tracked = [t for t in tracked if t["id"] not in want]
        elif "days" in ch:
            for t in tracked:
                if t["id"] in want:
                    if ch["days"] in DAYS_OK:
                        t["days"] = ch["days"]
                    else:
                        t.pop("days", None)
        elif isinstance(ch.get("hidden"), bool):
            hide = ch["hidden"]
            def setf(m):
                m.pop("ytOff", None)
                if hide:
                    m["hidden"] = True
                else:
                    m.pop("hidden", None)
            for g in [grp] if grp else [g for g in groups if g["id"] != NOTICE_GID]:
                for m in g["members"]:
                    if m["id"] in want:
                        setf(m)
            if not grp:   # 그룹 없는 계정
                for t in tracked:
                    if t["id"] in want and not groups_of(groups, t["id"]):
                        t["solo"] = t.get("solo") or {}
                        setf(t["solo"])
        elif isinstance(ch.get("addGroup"), str):
            name = ch["addGroup"].strip()[:NAME_MAX]
            if not name or name == NOTICE_GROUP:
                raise OpError("넣을 그룹 이름이 올바르지 않습니다.")
            tgt = next((g for g in groups if g["name"] == name), None)
            if not tgt:
                tgt = {"id": new_gid({g["id"] for g in groups}), "name": name, "members": []}
                groups.append(tgt)
            hide = bool(tgt["members"]) and all(m.get("hidden") for m in tgt["members"])   # 숨긴 그룹이면 숨김으로 넣음
            on = {m["id"] for m in tgt["members"]}
            tgt["members"] += [{"id": t["id"], **({"hidden": True} if hide else {})} for t in tracked if t["id"] in want and t["id"] not in on]
        elif ch.get("ungroup") is True:
            for g in [grp] if grp else groups:
                if g["id"] != NOTICE_GID:
                    g["members"] = [m for m in g["members"] if m["id"] not in want]
        else:
            raise OpError("무엇을 고칠지 알 수 없습니다.")
    tracked, groups = clean_tracked(tracked, groups)
    save_tracked(db, uid, tracked, groups)
    return [t["id"] for t in tracked if t["id"] in was_hidden and t.get("hidden") is not True]


def set_user(db, uid: str, p: dict):
    """매체별 수집 켜기·기본 기간 저장"""
    _state(db, uid)
    if isinstance(p.get("settings"), dict):
        s = {k: p["settings"][k] for k in PLATFORMS if isinstance(p["settings"].get(k), bool)}
        db.execute("UPDATE user_state SET settings = ? WHERE user_id = ?", (json.dumps(s), uid))
    if p.get("windowDays") in DAYS_OK:
        db.execute("UPDATE user_state SET window_days = ? WHERE user_id = ?", (p["windowDays"], uid))


# ---------- SNS 계정 상태 ----------
TAB_LABEL = {"/videos": "영상", "/shorts": "쇼츠", "/posts": "게시물"}


def merged_entry(entries: list) -> dict:
    """같은 계정의 여러 사용자 항목 합치기 (채널 ID, 유튜브 탭)"""
    m = dict(entries[0])
    live = [e for e in entries if e.get("hidden") is not True] or entries
    cid = next((e["channelId"] for e in live + entries if e.get("channelId")), "")
    if cid:
        m["channelId"] = cid
    handle = next((e["handle"] for e in live if e.get("handle")), m.get("handle") or "")
    m["handle"] = handle
    offs = [set(e.get("ytOff") or []) for e in live]
    common = set.intersection(*offs) if offs else set()
    if common:
        m["ytOff"] = sorted(common)
    else:
        m.pop("ytOff", None)
    return m


def auto_states(diag: dict) -> dict:
    """지난 자동 수집의 페이지별 결과"""
    st = {u: "visited" for u in diag.get("targets") or []}
    st.update({x["url"]: "skipped" for x in diag.get("skipped") or []})
    st.update({x["url"]: "failed" for x in diag.get("failed") or []})
    st.update({u: "unfinished" for u in diag.get("unfinished") or []})
    st.update({u: "noLogin" for u in diag.get("noLogin") or []})
    return st


def accounts(db):
    """추적 중인 모든 SNS 계정의 수집 상태"""
    login = get_login_state()
    active = collector.active_urls()
    acc, entries = {}, {}
    for r in db.execute("SELECT user_id, tracked, groups, settings FROM user_state").fetchall():
        settings = json.loads(r["settings"] or "{}")
        groups = json.loads(r["groups"] or "[]")
        for t in json.loads(r["tracked"] or "[]"):
            a = acc.setdefault(t.get("id"), {"id": t.get("id"), "platform": t.get("platform"), "owners": []})
            entries.setdefault(t.get("id"), []).append(t)
            a["owners"].append({"uid": r["user_id"], "group": ", ".join(groups_of(groups, t.get("id"))), "hidden": t.get("hidden") is True,
                                "off": settings.get(t.get("platform")) is False, "days": t.get("days") or 0})
    for tid, a in acc.items():
        m = merged_entry(entries[tid])
        a.update(handle=m.get("handle") or "", channelId=m.get("channelId") or "", urls=page_urls(m))
    if not acc:
        return []
    urls = sorted({u for a in acc.values() for u in a["urls"]})
    logs = {}
    for i in range(0, len(urls), 400):
        chunk = urls[i:i + 400]
        marks = ",".join("?" * len(chunk))
        # page_log가 없으면 coverage로 대신
        for r in db.execute(f"SELECT url, at, data FROM coverage WHERE url IN ({marks})", chunk):
            gap = '"gap"' in (r["data"] or "")
            logs[r["url"]] = {"at": r["at"], "ok_at": r["at"], "mode": "", "why": "이전 수집(자세한 결과는 다음 수집부터)" + (" · 지난번 중간에 끊김" if gap else ""),
                              "found": 0, "added": 0, "error": "", "old": True}
        for r in db.execute(f"SELECT * FROM page_log WHERE url IN ({marks})", chunk):
            logs[r["url"]] = dict(r)
    ids = list(acc)
    counts = {}
    for i in range(0, len(ids), 400):
        chunk = ids[i:i + 400]
        for r in db.execute(f"""SELECT v.via, COUNT(*) AS n, MAX(i.published_at) AS last, MAX(i.collected_at) AS got
                                FROM item_via v JOIN items i ON i.id = v.item_id WHERE v.via IN ({','.join('?' * len(chunk))}) GROUP BY v.via""", chunk):
            counts[r["via"]] = r
    now = now_ms()
    diag = kv_get("autoDiag", None) or {}
    auto = auto_states(diag)
    out = []
    for a in acc.values():
        pages = []
        for u in a["urls"]:
            lg = logs.get(u) or {}
            tab = next((v for k, v in TAB_LABEL.items() if u.endswith(k)), "")
            pages.append({"url": u, "tab": tab, "active": u in active, "at": lg.get("at", 0), "okAt": lg.get("ok_at", 0), "mode": lg.get("mode", ""),
                          "why": lg.get("why", ""), "found": lg.get("found", 0), "added": lg.get("added", 0), "error": lg.get("error", ""),
                          "old": bool(lg.get("old")), "auto": auto.get(u, "notTarget") if diag else ""})
        p = a["platform"]
        everyone_off = all(o["hidden"] or o["off"] for o in a["owners"])
        logged_out = p in ("x", "instagram") and (login.get(p) or {}).get("loggedIn") is False
        last_ok = max((x["okAt"] for x in pages), default=0)
        if any(x["active"] for x in pages):
            state = "running"
        elif everyone_off:
            state = "off"
        elif logged_out:
            state = "login"
        elif not any(x["at"] for x in pages):
            state = "never"
        elif any(x["error"] for x in pages if x["at"]):
            state = "error"
        elif now - last_ok > STALE_MS:
            state = "stale"
        else:
            state = "ok"
        c = counts.get(a["id"])
        out.append({**{k: a[k] for k in ("id", "platform", "handle", "channelId", "owners")}, "pages": pages, "state": state,
                    "lastAt": max((x["at"] for x in pages), default=0), "lastOk": last_ok,
                    "items": c["n"] if c else 0, "lastPost": (c["last"] or "") if c else "", "lastGot": (c["got"] or 0) if c else 0})
    return out


def server_info(db):
    """서버 상태"""
    n = lambda q: db.execute(q).fetchone()[0]  # noqa: E731
    diag = kv_get("autoDiag", None) or {}
    diag.pop("targets", None)
    return {"login": get_login_state(), "loginAccts": list(LOGIN_ACCTS), "lastAuto": kv_get("lastAuto", 0) or 0, "autoDiag": diag,
            "autoMinutes": AUTO_EVERY_MS // 60000, **collector.queue_info(),
            "counts": {"users": db.execute("SELECT COUNT(*) FROM users WHERE id != ?", (GHOST_ID,)).fetchone()[0], "items": n("SELECT COUNT(*) FROM items"),
                       "pages": n("SELECT COUNT(*) FROM page_log"), "errors": n("SELECT COUNT(*) FROM page_log WHERE error != ''")}}


# ---------- 커뮤니티 ----------
CM_ACTS = {
    "community": lambda db, p: community.admin_info(db),
    "cmDelPost": community.admin_del_post,
    "cmDelComment": community.admin_del_comment,
    "cmDismiss": community.admin_dismiss,                   # 신고 기각
}


def vacuum() -> dict:
    """DB VACUUM (빈 공간 반환)"""
    def size():
        n = 0
        for suffix in ("", "-wal"):
            try:
                n += os.path.getsize(str(DB_PATH) + suffix)
            except OSError:
                pass
        return n
    before = size()
    conn = sqlite3.connect(DB_PATH, timeout=30, isolation_level=None)
    try:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.execute("VACUUM")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except sqlite3.OperationalError as e:
        raise OpError("DB가 사용 중이라 정리하지 못했습니다. 수집이 끝난 뒤 다시 시도하세요. (" + str(e) + ")")
    finally:
        conn.close()
    return {"before": before, "after": size()}


# ---------- 요청 처리 ----------
def handle(db, me: str, act: str, p: dict):
    """DB 연결 안에서 처리하는 action"""
    if act == "users":
        return users(db)
    if act == "accounts":
        return {"accounts": accounts(db), "queued": collector.queue_info()["users"]}
    if act == "server":
        return server_info(db)
    if act == "dashboard":
        return stats.dashboard(db, STALE_MS, kv_get("lastAuto", 0) or 0)
    if act in CM_ACTS:
        if act != "community":
            log.info("관리자 %s: %s %s", me, act, {k: p.get(k) for k in ("id", "post", "comment") if k in p})
        return CM_ACTS[act](db, p)
    uid = _uid(p)
    if act == "user":
        return user_detail(db, uid)
    u = _user(db, uid)
    log.info("관리자 %s: %s %s", me, act, uid)
    if act == "editTracked":
        return {"shown": edit_tracked(db, uid, p)}
    if act == "setUser":
        set_user(db, uid, p)
        return True
    if act == "clearItems":
        _state(db, uid)
        db.execute("UPDATE user_state SET cleared_before = ? WHERE user_id = ?", (now_ms(), uid))
        reset_seen(db, uid, keep_notice=True)   # 본 글 기록도 비움 (공지 유지)
        return True
    if act == "clearSeen":
        return reset_seen(db, uid)
    if act == "resetPassword":
        _not_admin(u, "비밀번호를 초기화")
        salt = secrets.token_hex(16)
        db.execute("UPDATE users SET salt = ?, hash = ?, sv = sv + 1, must_change = 1 WHERE id = ?", (salt, hash_pw(RESET_PW, salt), uid))
        db.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))   # 모든 기기 로그아웃
        db.execute("DELETE FROM rate_limits WHERE key = ?", (sha("acct:" + uid),))
        return True
    if act == "deleteUser":
        _not_admin(u, "삭제")
        delete_user(db, uid)
        return True
    raise OpError("알 수 없는 요청입니다.")


def collect_users(db) -> list:
    """수집할 계정이 있는 사용자"""
    out = []
    for r in db.execute("SELECT user_id, tracked, settings FROM user_state ORDER BY user_id").fetchall():
        settings = json.loads(r["settings"] or "{}")
        if any(t.get("hidden") is not True and settings.get(t.get("platform")) is not False for t in json.loads(r["tracked"] or "[]")):
            out.append(r["user_id"])
    return out


# 수집기 요청은 DB 연결 밖에서
COLLECTOR_ACTS = ("collect", "cancel", "checkLogin", "collectAll", "cancelAll")


@router.post("/api/admin")
def admin(body: dict = Body(...)):
    """POST /api/admin"""
    act = body.get("action")
    p = body if isinstance(body, dict) else {}
    try:
        with get_db() as db:
            me = user_by_session(db, body.get("session"))
        if not me:
            code, res = 401, {"ok": False, "error": "로그인이 필요합니다."}
        elif not me["is_admin"]:
            code, res = 403, {"ok": False, "error": "관리자만 쓸 수 있습니다."}
        elif not isinstance(act, str):
            code, res = 400, {"ok": False, "error": "요청 형식이 올바르지 않습니다."}
        elif act == "vacuum":
            log.info("관리자 %s: DB 정리", me["id"])
            code, res = 200, {"ok": True, "result": vacuum()}
        elif act in COLLECTOR_ACTS:
            result = True
            if act == "checkLogin":
                collector.request_login_check(list(LOGIN_ACCTS))
            elif act == "collectAll":
                with get_db() as db:
                    uids = collect_users(db)
                log.info("관리자 %s: 모든 계정 수집(사용자 %d명)", me["id"], len(uids))
                for uid in uids:
                    collector.request_collect(uid, "deep")
                result = {"users": len(uids)}
            elif act == "cancelAll":
                uids = collector.queue_info()["users"]
                log.info("관리자 %s: 모든 수집 멈추기(사용자 %d명)", me["id"], len(uids))
                for uid in uids:
                    collector.cancel(uid)
                result = {"users": len(uids)}
            else:
                uid = _uid(p)
                with get_db() as db:
                    _user(db, uid)
                log.info("관리자 %s: %s %s", me["id"], act, uid)
                if act == "collect":
                    collector.request_collect(uid, "deep")
                else:
                    collector.cancel(uid)
            code, res = 200, {"ok": True, "result": result}
        else:
            with get_db() as db:
                result = handle(db, me["id"], act, p)
            if act == "editTracked":
                for tid in result["shown"]:   # 다시 보이는 계정은 바로 수집
                    collector.request_collect(p["uid"], "deep", tid)
            if act == "deleteUser":
                collector.cancel(p["uid"])
            code, res = 200, {"ok": True, "result": result}
    except OpError as e:
        code, res = 200, {"ok": False, "error": str(e)}
    except Exception:
        log.exception("admin 오류: %s", act)
        code, res = 500, {"ok": False, "error": "서버 오류가 발생했습니다."}
    return JSONResponse(res, status_code=code, headers={"Cache-Control": "no-store"})
