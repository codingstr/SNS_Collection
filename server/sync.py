"""/api/sync: 본 글 기록 동기화 + 글 조회 기록"""
import logging
import time

from fastapi import APIRouter, Body
from fastapi.responses import JSONResponse

import stats
from auth import user_by_session
from db import get_db

router = APIRouter()
log = logging.getLogger("sync")
MAX_SEEN = 5000


def fail(code: int, msg: str):
    """에러 응답"""
    return JSONResponse({"ok": False, "error": msg}, status_code=code, headers={"Cache-Control": "no-store"})


def view(body: dict):
    """글 조회 1회 기록 (대시보드용)"""
    iid = body.get("id")
    if not isinstance(iid, str) or not 0 < len(iid) <= 200:
        return fail(400, "요청 형식이 올바르지 않습니다.")
    try:
        with get_db() as db:
            user = user_by_session(db, body.get("session"))
            if not user:
                return fail(401, "로그인이 필요합니다.")
            return {"ok": True, "added": stats.add_view(db, user["id"], iid)}
    except Exception:
        log.exception("sync 오류: view")
        return fail(500, "서버 오류가 발생했습니다.")


@router.post("/api/sync")
def sync(body: dict = Body(...)):
    """getSeen / putSeen / delSeen / view"""
    act = body.get("action")
    if act == "view":
        return view(body)
    if act not in ("getSeen", "putSeen", "delSeen"):
        return fail(400, "알 수 없는 요청입니다.")
    add = body.get("add") if act == "putSeen" else body.get("ids") if act == "delSeen" else []
    if add is None:
        add = []
    if not isinstance(add, list):   # 문자열이 오면 글자 하나씩 저장돼서 막음
        return fail(400, "요청 형식이 올바르지 않습니다.")
    try:
        with get_db() as db:
            user = user_by_session(db, body.get("session"))
            if not user:
                return fail(401, "로그인이 필요합니다.")
            uid = user["id"]
            row = db.execute("SELECT seen_reset FROM user_state WHERE user_id = ?", (uid,)).fetchone()
            reset = row["seen_reset"] if row else 0
            if act == "getSeen":
                rows = db.execute("SELECT item_id FROM seen WHERE user_id = ? ORDER BY at DESC LIMIT ?", (uid, MAX_SEEN)).fetchall()
                return {"ok": True, "ids": [r["item_id"] for r in reversed(rows)], "reset": reset}
            # 기록을 비운 뒤 예전 기록을 올리는 기기는 무시
            base = body.get("base")
            if act == "putSeen" and reset and (not isinstance(base, (int, float)) or base < reset):
                return {"ok": True, "n": 0, "reset": reset}
            if act == "delSeen":
                ids = [x for x in add[:MAX_SEEN] if isinstance(x, str) and 0 < len(x) <= 200]
                db.executemany("DELETE FROM seen WHERE user_id = ? AND item_id = ?", [(uid, x) for x in ids])
                return {"ok": True, "n": len(ids)}
            add = [x for x in add[:500] if isinstance(x, str) and 0 < len(x) <= 200]
            if add:
                now = int(time.time() * 1000)
                db.executemany("INSERT OR IGNORE INTO seen(user_id, item_id, at) VALUES (?, ?, ?)", [(uid, x, now) for x in add])
                # 최근 MAX_SEEN개만 남김
                db.execute("""DELETE FROM seen WHERE user_id = ? AND item_id NOT IN
                              (SELECT item_id FROM seen WHERE user_id = ? ORDER BY at DESC LIMIT ?)""", (uid, uid, MAX_SEEN))
            return {"ok": True, "n": len(add)}
    except Exception:
        log.exception("sync 오류: %s", act)
        return fail(500, "서버 오류가 발생했습니다.")
