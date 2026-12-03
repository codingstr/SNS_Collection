"""/api/call: 글 목록·추적 계정·수집 요청

POST {"session", "op", "payload"} → {"ok", "result"} / {"ok": false, "error"}
"""
import base64
import hashlib
import json
import logging
import re
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse

from auth import user_by_session
from collector import SearchCancelled, collector, get_login_state
from collector.runner import AUTO_EVERY_MS, LOGIN_ACCTS, save_post, saved_post
import thumbs
from db import get_db, reset_seen
from groups import DAYS_OK, HANDLE_OK, MAX_TRACKED, PLATFORMS, YT_KINDS, normalize
from notice import NOTICE_IDS  # noqa: F401  (다른 모듈이 여기서 가져다 씀)

router = APIRouter()
log = logging.getLogger("api_call")

MAX_ITEMS = 5000

COLLECTOR_OPS = ("checkNow", "checkLogin", "cancelCheck", "searchAccount", "cancelSearch", "fetchPost")
SID_OK = re.compile(r"^[A-Za-z0-9_-]{8,40}$")   # 화면이 검색마다 붙이는 검색 번호
AVATAR_MAX = 80000




class OpError(Exception):
    """화면에 그대로 보여 줄 오류"""


def load_state(db, uid: str) -> dict:
    """사용자 상태 읽기 (없으면 행 생성, 공지 계정 포함)"""
    row = db.execute("SELECT * FROM user_state WHERE user_id = ?", (uid,)).fetchone()
    if row is None:
        db.execute("INSERT OR IGNORE INTO user_state(user_id) VALUES (?)", (uid,))
        row = db.execute("SELECT * FROM user_state WHERE user_id = ?", (uid,)).fetchone()
    tracked, groups = normalize(json.loads(row["tracked"]), json.loads(row["groups"] or "[]"))
    return {
        "tracked": tracked,
        "groups": groups,
        "settings": json.loads(row["settings"]),
        "windowDays": row["window_days"],
        "status": json.loads(row["status"]),
        "clearedBefore": row["cleared_before"],
        "seenReset": row["seen_reset"],
    }


def save_tracked(db, uid: str, tracked: list, groups: list):
    """추적 계정·그룹 저장"""
    db.execute("UPDATE user_state SET tracked = ?, groups = ? WHERE user_id = ?",
               (json.dumps(tracked, ensure_ascii=False), json.dumps(groups, ensure_ascii=False), uid))


def clean_tracked(lst, groups=None, old_groups=None) -> tuple:
    """추적 계정·그룹 검사 → (계정, 그룹)"""
    if not isinstance(lst, list):
        raise OpError("계정 목록 형식이 올바르지 않습니다.")
    if groups is not None and not isinstance(groups, list):
        raise OpError("그룹 목록 형식이 올바르지 않습니다.")
    return normalize(lst, groups, old_groups)


def item_dict(r) -> dict:
    """DB 행 → 화면용 글"""
    return {
        "id": r["id"], "source": r["source"], "url": r["url"], "title": r["title"], "author": r["author"],
        "thumb": thumbs.shown(r["id"], r["thumb"], r["stored"]), "publishedAt": r["published_at"], "publishedText": r["published_text"],
        "via": r["uvia"], "collectedAt": r["collected_at"],
        # 이 사용자 계정 중 이 글이 이어진 모든 계정
        "vias": sorted(set((r["uvias"] or r["uvia"] or "").split(","))) if (r["uvias"] or r["uvia"]) else [],
    }


def items_for(db, state: dict, known_ver: str):
    """이 사용자가 볼 글 목록. 화면 버전과 같으면 (ver, None)"""
    vias = [t["id"] for t in state["tracked"]]
    if not vias:
        return "empty", {}
    marks = ",".join("?" * len(vias))
    # 공지 글은 '글 모두 삭제'와 상관없이 먼저
    nmarks = ",".join("?" * len(NOTICE_IDS))
    src = f"FROM item_via v JOIN items i ON i.id = v.item_id WHERE v.via IN ({marks}) AND (MAX(i.collected_at, i.seen_at) > ? OR v.via IN ({nmarks}))"
    args = (*vias, state["clearedBefore"], *NOTICE_IDS)
    # 버전: 글 수·최근 수집·최근 변경
    cnt, mx, upd = db.execute(f"SELECT COUNT(DISTINCT i.id), MAX(i.collected_at), MAX(i.updated_at) {src}", args).fetchone()
    # 글 형식이 바뀌면 끝의 v번호를 올림
    ver = hashlib.sha1(f"{cnt}:{mx}:{upd}:{','.join(vias)}:{state['clearedBefore']}:v3".encode()).hexdigest()[:16]
    if ver == known_ver:
        return ver, None
    rows = db.execute(f"SELECT i.*, MIN(v.via) AS uvia, GROUP_CONCAT(v.via) AS uvias, {thumbs.STORED_COL} {src} GROUP BY i.id ORDER BY MAX(v.via IN ({nmarks})) DESC, i.collected_at DESC LIMIT {MAX_ITEMS}", (*args, *NOTICE_IDS)).fetchall()
    return ver, {r["id"]: item_dict(r) for r in rows}


def handle(db, uid: str, op: str, p: dict):
    """DB를 쓰는 op 처리 (get, set, clearItems, avatars)"""
    if op == "get":
        st = load_state(db, uid)
        ver, items = items_for(db, st, str(p.get("ver") or ""))
        res = {
            "ver": ver,
            "settings": st["settings"],
            "tracked": st["tracked"],
            "groups": st["groups"],
            "autoCheck": {"enabled": True, "minutes": AUTO_EVERY_MS // 60000},
            "status": st["status"],
            "loginState": get_login_state(),
            "windowDays": st["windowDays"],
            "nextAuto": int(collector.next_auto * 1000),
            "seenReset": st["seenReset"],
        }
        # 커뮤니티 배지도 같이 보냄
        from community import badges   # 순환 import 방지
        admin = db.execute("SELECT is_admin FROM users WHERE id = ?", (uid,)).fetchone()
        res["cm"] = badges(db, uid, bool(admin and admin[0]))
        if items is None:
            res["same"] = True
        else:
            res["items"] = items
        return res

    if op == "set":
        old = load_state(db, uid)
        if "tracked" in p:
            lst, groups = clean_tracked(p["tracked"], p.get("groups"), old["groups"])
            # 수집기가 알아낸 채널 ID·핸들은 서버 값 유지
            known = {t["id"]: t for t in old["tracked"] if isinstance(t, dict) and t.get("platform") == "youtube" and t.get("channelId")}
            for t in lst:
                k = known.get(t["id"]) if t["platform"] == "youtube" else None
                if k and t.get("channelId", k["channelId"]) == k["channelId"]:
                    t["channelId"] = k["channelId"]
                    if isinstance(k.get("handle"), str) and HANDLE_OK.match(k["handle"]):
                        t["handle"] = k["handle"]
            save_tracked(db, uid, lst, groups)
            keep_avatars(db, lst)   # 검색 때 받아 둔 프로필 사진 저장
        if isinstance(p.get("settings"), dict):
            s = {k: p["settings"][k] for k in PLATFORMS if isinstance(p["settings"].get(k), bool)}
            db.execute("UPDATE user_state SET settings = ? WHERE user_id = ?", (json.dumps(s), uid))
        if p.get("windowDays") in DAYS_OK:
            db.execute("UPDATE user_state SET window_days = ? WHERE user_id = ?", (p["windowDays"], uid))
        return True

    if op == "clearItems":
        load_state(db, uid)
        db.execute("UPDATE user_state SET cleared_before = ? WHERE user_id = ?", (int(time.time() * 1000), uid))
        # 본 글 기록도 비움 (공지는 유지)
        reset_seen(db, uid, keep_notice=True)
        return True

    if op == "avatars":
        # {계정 ID: 데이터 주소}
        ids = [x for x in (p.get("ids") or []) if isinstance(x, str) and len(x) <= 200][:60] if isinstance(p.get("ids"), list) else []
        if not ids:
            return {}
        rows = db.execute(f"SELECT id, mime, data FROM avatars WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
        return {r["id"]: f"data:{r['mime']};base64," + base64.b64encode(r["data"]).decode() for r in rows}

    raise OpError("알 수 없는 요청입니다.")


def inline_image(url: str, max_bytes: int = 150000) -> str:
    """프로필 사진 → 데이터 주소"""
    if not url.startswith("https://"):
        return ""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=6) as r:
            ctype = r.headers.get("Content-Type", "")
            data = r.read(max_bytes + 1)
        if len(data) > max_bytes or not ctype.startswith("image/"):
            return ""
        return f"data:{ctype};base64," + base64.b64encode(data).decode()
    except Exception:
        return ""


# 검색 결과 사진은 메모리에 잠깐 두고, 계정을 추가할 때만 DB에 저장
PIC_KEEP_S = 3600
PIC_CACHE_MAX = 600
_pics: dict = {}
_pics_lock = threading.Lock()


def save_avatars(platform: str, results: list, pics: list):
    """검색 결과 사진을 메모리 캐시에"""
    now = time.time()
    with _pics_lock:
        for k in [k for k, (_, at) in _pics.items() if now - at > PIC_KEEP_S]:
            del _pics[k]
        for r, pic in zip(results, pics):
            if not pic or len(pic) > AVATAR_MAX:
                continue
            for key in {(r.get("handle") or "").lower(), (r.get("channelId") or "").lower()} - {""}:
                _pics[f"{platform}:{key}"] = (pic, now)
        while len(_pics) > PIC_CACHE_MAX:
            del _pics[min(_pics, key=lambda k: _pics[k][1])]


DATA_URL = re.compile(r"^data:([\w/+.-]+)(?:;[^,;]*)*;base64,(.+)$", re.S)


def split_data_url(s: str):
    """데이터 주소 → (mime, bytes)"""
    m = DATA_URL.match(s or "")
    if not m:
        return None
    try:
        return m.group(1), base64.b64decode(m.group(2))
    except ValueError:
        return None


def keep_avatars(db, tracked: list):
    """추가한 계정의 검색 사진을 DB에 저장"""
    now = time.time()
    with _pics_lock:
        rows = []
        for t in tracked:
            keys = {t["id"].lower()} | ({f"youtube:{t['channelId'].lower()}"} if t.get("channelId") else set())
            for k in keys:
                hit = _pics.pop(k, None)
                pic = split_data_url(hit[0]) if hit and now - hit[1] <= PIC_KEEP_S else None
                if pic:
                    rows.append((k, pic[0], pic[1], int(now * 1000)))
    if rows:
        db.executemany("INSERT OR REPLACE INTO avatars(id, mime, data, at) VALUES (?, ?, ?, ?)", rows)


def handle_collector(uid: str, op: str, p: dict):
    """수집기 op 처리 (DB 연결 밖에서)"""
    if op == "checkNow":
        only = p.get("only") if isinstance(p.get("only"), str) else ""
        collector.request_collect(uid, "deep", only[:200])
        return True
    if op == "checkLogin":
        plats = p.get("platforms") if isinstance(p.get("platforms"), list) else []
        collector.request_login_check([x for x in plats if x in LOGIN_ACCTS])
        return True
    if op == "cancelCheck":
        collector.cancel(uid)
        return True
    if op == "searchAccount":
        q = p.get("q").strip()[:60] if isinstance(p.get("q"), str) else ""
        if not q or p.get("platform") not in PLATFORMS:
            raise OpError("검색어나 매체가 올바르지 않습니다.")
        sid = p.get("sid") if isinstance(p.get("sid"), str) and SID_OK.match(p.get("sid")) else ""
        key = (uid, sid) if sid else None
        try:
            results = collector.run_blocking({"kind": "search", "platform": p["platform"], "q": q}, 60, key)
        except SearchCancelled:
            raise OpError("검색을 취소했습니다.")
        except Exception as e:
            raise OpError(str(e))
        if collector.is_search_cancelled(key):
            raise OpError("검색을 취소했습니다.")   # 그사이 취소함
        with ThreadPoolExecutor(8) as ex:
            pics = list(ex.map(inline_image, [r["avatar"] for r in results]))
        save_avatars(p["platform"], results, pics)
        return [{**r, "avatarUrl": r["avatar"], "avatar": pic or r["avatar"]} for r, pic in zip(results, pics)]
    if op == "cancelSearch":
        sid = p.get("sid") if isinstance(p.get("sid"), str) else ""
        if not SID_OK.match(sid):
            raise OpError("검색 번호가 올바르지 않습니다.")
        collector.cancel_search(uid, sid)   # 자기 검색만 취소 가능
        return True
    if op == "fetchPost":
        url = p.get("url") if isinstance(p.get("url"), str) else ""
        if not re.match(r"^https://www\.youtube\.com/post/[\w-]{10,60}$", url):
            raise OpError("게시물 주소가 올바르지 않습니다.")
        # 저장해 둔 게시물이면 바로
        pid = url.rsplit("/", 1)[1]
        post = saved_post(pid)
        if post:
            return post
        try:
            post = collector.run_blocking({"kind": "post", "url": url}, 60)
        except Exception as e:
            raise OpError(str(e))
        save_post(pid, post)
        return post
    raise OpError("알 수 없는 요청입니다.")


@router.post("/api/call")
def api_call(body: dict = Body(...)):
    """POST /api/call"""
    op, payload = body.get("op"), body.get("payload") or {}
    if not isinstance(op, str) or not isinstance(payload, dict):
        code, res = 400, {"ok": False, "error": "요청 형식이 올바르지 않습니다."}
    else:
        try:
            with get_db() as db:
                user = user_by_session(db, body.get("session"))
                uid = user["id"] if user else None
            if not uid:
                code, res = 401, {"ok": False, "error": "로그인이 필요합니다."}
            elif op in COLLECTOR_OPS:
                code, res = 200, {"ok": True, "result": handle_collector(uid, op, payload)}
            else:
                with get_db() as db:
                    code, res = 200, {"ok": True, "result": handle(db, uid, op, payload)}
        except OpError as e:
            code, res = 200, {"ok": False, "error": str(e)}
        except Exception:
            log.exception("api_call 오류: %s", op)
            code, res = 500, {"ok": False, "error": "서버 오류가 발생했습니다."}
    return JSONResponse(res, status_code=code, headers={"Cache-Control": "no-store"})
