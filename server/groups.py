"""추적 계정(user_state.tracked)과 그룹(user_state.groups) 검사·정리

계정: {id, platform, handle, channelId?, resolveUrl?, days?, solo?, hidden?, ytOff?}
그룹: {id, name, members: [{id, hidden?, ytOff?}]}  (맨 앞은 공지 그룹)
hidden·ytOff는 서버가 그룹 설정으로 계산하는 수집 기준 값.
"""
import re
import secrets

from notice import NOTICE_ACCTS, NOTICE_DAYS, NOTICE_GROUP, NOTICE_IDS, NOTICE_MODES, OLD_NOTICE_IDS, with_notice

PLATFORMS = ("youtube", "x", "instagram")
YT_KINDS = ("video", "short", "post")   # 일반 영상 / 쇼츠 / 게시물
MAX_TRACKED = 30                         # 공지 계정 제외
MAX_GROUPS = 40
NAME_MAX = 30
DAYS_OK = (7, 14, 30, 60)
NOTICE_GID = "notice"
GID_OK = re.compile(r"^g[a-z0-9]{4,16}$")
HANDLE_OK = re.compile(r"^[^\s/?#@]{1,60}$")
CHANNEL_OK = re.compile(r"^UC[\w-]{22}$")
RESOLVE_OK = re.compile(r"^https://www\.youtube\.com/(c|user)/[^/?#]+$")


def new_gid(taken=()) -> str:
    """새 그룹 ID"""
    while True:
        g = "g" + secrets.token_hex(4)
        if g not in taken:
            return g


def flags(m, platform: str = "youtube") -> dict:
    """숨김 값 정리 ({hidden} / {ytOff} / {})"""
    if not isinstance(m, dict):
        return {}
    if m.get("hidden") is True:
        return {"hidden": True}
    off = [k for k in YT_KINDS if isinstance(m.get("ytOff"), list) and k in m["ytOff"]] if platform == "youtube" else []
    if len(off) == len(YT_KINDS):
        return {"hidden": True}
    return {"ytOff": off} if off else {}


def clean_accounts(lst: list, legacy: bool = False) -> list:
    """계정 목록 검사. legacy면 예전 숨김 값을 solo로 옮김"""
    out, n, have = [], 0, set()
    notice = {a["id"]: a for a in NOTICE_ACCTS}
    for t in lst[:200]:
        if not isinstance(t, dict) or t.get("platform") not in PLATFORMS:
            continue
        tid = t.get("id")
        if not isinstance(tid, str) or len(tid) > 200 or tid in have or tid in OLD_NOTICE_IDS:   # 예전 임시 공지 계정 제거
            continue
        have.add(tid)
        if tid in notice:
            out.append(dict(notice[tid]))
            continue
        if t.get("kind") == "feed" or n >= MAX_TRACKED:
            continue  # 내 피드는 미지원
        handle = t.get("handle")
        if not (isinstance(handle, str) and (handle == "" or HANDLE_OK.match(handle))):
            continue
        n += 1
        c = {"id": tid, "platform": t["platform"], "handle": handle}
        if isinstance(t.get("channelId"), str) and CHANNEL_OK.match(t["channelId"]):
            c["channelId"] = t["channelId"]
        if isinstance(t.get("resolveUrl"), str) and len(t["resolveUrl"]) < 200 and RESOLVE_OK.match(t["resolveUrl"]):
            c["resolveUrl"] = t["resolveUrl"]
        solo = flags(t if legacy else t.get("solo"), c["platform"])
        if solo:
            c["solo"] = solo
        if t.get("days") in DAYS_OK:
            c["days"] = t["days"]
        out.append(c)
    # 공지 계정은 항상 포함, 기간 1개월 고정
    return [({**t, "days": NOTICE_DAYS} if t["id"] in NOTICE_IDS else t) for t in with_notice(out)]


def notice_group(src=None) -> dict:
    """공지 그룹 기본값 + 저장된 보기 방식"""
    g = {"id": NOTICE_GID, "name": NOTICE_GROUP, "nmode": "off"}
    if isinstance(src, dict):
        if src.get("nmode") in NOTICE_MODES:
            g["nmode"] = src["nmode"]
        if src.get("ntop") is True:
            g["ntop"] = True
    return g


def clean_groups(raw, accounts: list) -> list:
    """그룹 목록 검사 (빈 그룹 제거, 같은 이름 합치기, 공지 그룹 맨 앞)"""
    plat = {t["id"]: t["platform"] for t in accounts}
    out, by_name, taken, notice = [], {}, {NOTICE_GID}, None
    for g in raw[:MAX_GROUPS * 2] if isinstance(raw, list) else []:
        if not isinstance(g, dict):
            continue
        if g.get("id") == NOTICE_GID:
            notice = notice or notice_group(g)
            continue
        name = g["name"].strip()[:NAME_MAX] if isinstance(g.get("name"), str) else ""
        if not name or name == NOTICE_GROUP:
            continue
        mems, seen = [], set()
        for m in g.get("members") if isinstance(g.get("members"), list) else []:
            mid = m.get("id") if isinstance(m, dict) else m
            if not isinstance(mid, str) or mid not in plat or mid in NOTICE_IDS or mid in seen:
                continue
            seen.add(mid)
            mems.append({"id": mid, **flags(m, plat[mid])})
        if name in by_name:
            tgt = by_name[name]
            have = {x["id"] for x in tgt["members"]}
            tgt["members"] += [x for x in mems if x["id"] not in have]
            continue
        if not mems or len(out) >= MAX_GROUPS:
            continue
        gid = g.get("id")
        if not (isinstance(gid, str) and GID_OK.match(gid)) or gid in taken:
            gid = new_gid(taken)
        taken.add(gid)
        grp = {"id": gid, "name": name, "members": mems}
        by_name[name] = grp
        out.append(grp)
    notice = notice or notice_group()
    notice["members"] = [{"id": a["id"], **({"hidden": True} if notice["nmode"] == "off" else {})} for a in NOTICE_ACCTS if a["id"] in plat]
    return [notice] + out


def groups_from_legacy(lst) -> list:
    """예전 형식(계정마다 group 값)에서 그룹 목록 만들기"""
    groups, by_name, notice = [], {}, None
    for t in lst if isinstance(lst, list) else []:
        if not isinstance(t, dict) or not isinstance(t.get("id"), str):
            continue
        if t["id"] in NOTICE_IDS:
            notice = notice or notice_group(t)
            continue
        names = t.get("groups") if isinstance(t.get("groups"), list) else [t.get("group")]
        f = flags(t, t.get("platform"))
        for nm in names[:10]:
            nm = nm.strip()[:NAME_MAX] if isinstance(nm, str) else ""
            if not nm or nm == NOTICE_GROUP:
                continue
            if nm not in by_name:
                by_name[nm] = {"id": new_gid({g["id"] for g in groups}), "name": nm, "members": []}
                groups.append(by_name[nm])
            if not any(m["id"] == t["id"] for m in by_name[nm]["members"]):
                by_name[nm]["members"].append({"id": t["id"], **f})
    return [notice or notice_group()] + groups


def has_legacy_groups(lst) -> bool:
    """예전 형식 그룹 값이 있는지"""
    return isinstance(lst, list) and any(isinstance(t, dict) and (t.get("group") or t.get("groups") or t.get("nmode")) for t in lst)


def apply_effective(accounts: list, groups: list) -> list:
    """그룹 설정으로 계정별 수집 기준 값(hidden·ytOff) 계산"""
    ms = {}
    for g in groups:
        for m in g["members"]:
            ms.setdefault(m["id"], []).append(m)
    for t in accounts:
        mine = ms.get(t["id"])
        if mine:
            t.pop("solo", None)
        else:
            mine = [t.get("solo") or {}]
        t.pop("hidden", None)
        t.pop("ytOff", None)
        vis = [m for m in mine if m.get("hidden") is not True]
        if not vis:
            t["hidden"] = True
        elif t["platform"] == "youtube":
            off = set(YT_KINDS)
            for m in vis:
                off &= set(m.get("ytOff") or [])
            if off:
                t["ytOff"] = [k for k in YT_KINDS if k in off]
    return accounts


def normalize(tracked_raw, groups_raw=None, old_groups=None) -> tuple:
    """저장 전 계정·그룹 검사 → (계정, 그룹)"""
    legacy = groups_raw is None and old_groups is None and has_legacy_groups(tracked_raw)
    accounts = clean_accounts(tracked_raw, legacy=legacy)
    if groups_raw is None:
        groups_raw = groups_from_legacy(tracked_raw) if legacy else (old_groups or [])
    groups = clean_groups(groups_raw, accounts)
    return apply_effective(accounts, groups), groups


def groups_of(groups: list, tid: str) -> list:
    """계정이 든 그룹 이름들"""
    return [g["name"] for g in groups if any(m["id"] == tid for m in g["members"])]
