"""/api/auth: 가입·로그인·세션 (signup, login, me, logout, changePassword, deleteAccount)

시도 횟수 제한은 rate_limits 표 (IP+아이디, IP 전체, 가입, 계정별 비밀번호 확인)
"""
import hashlib
import hmac
import json
import logging
import re
import secrets
import sqlite3
import time

from fastapi import APIRouter, Body, Request
from fastapi.responses import JSONResponse

import stats
from db import delete_user, get_db

router = APIRouter()
log = logging.getLogger("auth")

SESSION_TTL = 30 * 86400          # 30일
ID_RE = re.compile(r"^[a-z0-9_.-]{3,30}$")
# (최대 횟수, 기간 초)
RL_LOGIN_ID = (10, 15 * 60)
RL_LOGIN_IP = (100, 15 * 60)
RL_SIGNUP = (60, 60 * 60)
RL_ACCOUNT = (10, 15 * 60)
LOGIN_COLLECT_COOLDOWN = 10 * 60  # 재접속 자동 수집 최소 간격


def now_ms() -> int:
    """현재 시각(ms)"""
    return int(time.time() * 1000)


def sha(s: str) -> str:
    """sha256 hex"""
    return hashlib.sha256(s.encode()).hexdigest()


def hash_pw(pw: str, salt: str) -> str:
    # Node crypto.scryptSync 기본값과 같은 설정
    return hashlib.scrypt(pw.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=32).hex()


def pw_ok(pw: str, user) -> bool:
    """비밀번호 확인"""
    return hmac.compare_digest(hash_pw(pw, user["salt"]), user["hash"])


def new_session(db, uid: str, sv: int) -> str:
    """새 세션 토큰 발급 (DB에는 해시만 저장)"""
    s = secrets.token_hex(32)
    db.execute(
        "INSERT INTO sessions(hash, user_id, sv, expires_at) VALUES (?, ?, ?, ?)",
        (sha(s), uid, sv, now_ms() + SESSION_TTL * 1000),
    )
    return s


def who(user) -> dict:
    """응답에 붙이는 사용자 정보"""
    # createdAt: 같은 아이디로 다시 가입한 계정인지 화면이 알아보는 데 씀(그 기기에 남은 예전 저장값 버림)
    return {"id": user["id"], "admin": bool(user["is_admin"]), "mustChange": bool(user["must_change"]), "createdAt": user["created_at"]}


def user_by_session(db, sess):
    """세션 토큰 → 사용자 (없거나 만료면 None)"""
    if not isinstance(sess, str) or not 20 <= len(sess) <= 200:
        return None
    user = db.execute(
        """SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.hash = ? AND s.expires_at > ? AND s.sv = u.sv""",
        (sha(sess), now_ms()),
    ).fetchone()
    if user:
        stats.touch(db, user["id"])   # 대시보드 활성 사용자
    return user


def rl_blocked(db, key: str, limit) -> bool:
    """횟수 제한에 걸렸는지"""
    row = db.execute("SELECT count, reset_at FROM rate_limits WHERE key = ?", (sha(key),)).fetchone()
    return bool(row and row["reset_at"] > now_ms() and row["count"] >= limit[0])


def rl_bump(db, key: str, limit):
    """횟수 +1 (기간이 지났으면 1부터)"""
    now = now_ms()
    db.execute(
        """INSERT INTO rate_limits(key, count, reset_at) VALUES (?, 1, ?)
           ON CONFLICT(key) DO UPDATE SET
             count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
             reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END""",
        (sha(key), now + limit[1] * 1000, now, now),
    )


def client_ip(request: Request) -> str:
    # ngrok 뒤에서는 X-Forwarded-For 맨 뒤 값이 실제 IP
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[-1].strip()
    return request.client.host if request.client else "?"


def handle(db, act: str, body: dict, ip: str):
    """action별 처리 → (상태 코드, 응답)"""
    def fail(code, msg):
        return code, {"ok": False, "error": msg}

    if act in ("signup", "login"):
        uid = str(body.get("id") or "").strip().lower()
        pw = str(body.get("password") or "")
        if not ID_RE.match(uid):
            return fail(400, "아이디는 영문·숫자·_ . - 로 3~30자여야 합니다.")
        if not 6 <= len(pw) <= 200:
            return fail(400, "비밀번호는 6자 이상이어야 합니다.")

        if act == "signup":
            if rl_blocked(db, "signup:" + ip, RL_SIGNUP):
                return fail(429, "이 네트워크에서 가입이 너무 많았습니다. 1시간 뒤에 다시 하세요.")
            rl_bump(db, "signup:" + ip, RL_SIGNUP)
            salt, now = secrets.token_hex(16), now_ms()
            try:
                db.execute(
                    "INSERT INTO users(id, salt, hash, sv, created_at) VALUES (?, ?, ?, 0, ?)",
                    (uid, salt, hash_pw(pw, salt), now),
                )
            except sqlite3.IntegrityError:
                return fail(409, "이미 사용 중인 아이디입니다.")
            # 본 글 기록 시작 시각 = 가입 시각: 탈퇴한 같은 아이디의 기록이 남은 기기가 옛 기록을 올리지 않고 버림
            db.execute("INSERT OR REPLACE INTO user_state(user_id, seen_reset) VALUES (?, ?)", (uid, now))
            return 200, {"ok": True, "id": uid}   # 가입만, 로그인은 따로

        if rl_blocked(db, f"login:{ip}:{uid}", RL_LOGIN_ID) or rl_blocked(db, "loginip:" + ip, RL_LOGIN_IP):
            return fail(429, "로그인 실패가 너무 많습니다. 15분 뒤에 다시 하세요.")
        user = db.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        if not user or not pw_ok(pw, user):
            rl_bump(db, f"login:{ip}:{uid}", RL_LOGIN_ID)
            rl_bump(db, "loginip:" + ip, RL_LOGIN_IP)
            return fail(401, "아이디 또는 비밀번호가 맞지 않습니다.")
        return 200, {"ok": True, "session": new_session(db, uid, user["sv"]), **who(user)}

    if act == "me":
        user = user_by_session(db, body.get("session"))
        if not user:
            return fail(401, "로그인이 필요합니다.")
        return 200, {"ok": True, **who(user)}

    if act in ("changePassword", "deleteAccount"):
        user = user_by_session(db, body.get("session"))
        if not user:
            return fail(401, "로그인이 필요합니다.")
        if rl_blocked(db, "acct:" + user["id"], RL_ACCOUNT):
            return fail(429, "비밀번호를 너무 많이 틀렸습니다. 15분 뒤에 다시 하세요.")
        if not pw_ok(str(body.get("password") or ""), user):
            rl_bump(db, "acct:" + user["id"], RL_ACCOUNT)
            return fail(403, "현재 비밀번호가 맞지 않습니다.")

        if act == "changePassword":
            np = str(body.get("newPassword") or "")
            if not 6 <= len(np) <= 200:
                return fail(400, "새 비밀번호는 6자 이상이어야 합니다.")
            if np == str(body.get("password") or ""):
                return fail(400, "새 비밀번호가 지금 비밀번호와 같습니다.")
            salt, sv = secrets.token_hex(16), user["sv"] + 1
            db.execute("UPDATE users SET salt = ?, hash = ?, sv = ?, must_change = 0 WHERE id = ?", (salt, hash_pw(np, salt), sv, user["id"]))
            db.execute("DELETE FROM sessions WHERE user_id = ?", (user["id"],))  # 다른 기기 로그아웃
            return 200, {"ok": True, "session": new_session(db, user["id"], sv)}

        # 계정 삭제 (딸린 데이터는 CASCADE)
        if user["is_admin"] and not db.execute("SELECT 1 FROM users WHERE is_admin = 1 AND id != ?", (user["id"],)).fetchone():
            return fail(400, "마지막 관리자 계정은 지울 수 없습니다. (서버 PC의 admin_setup으로 다른 관리자를 먼저 정하세요)")
        delete_user(db, user["id"])
        from collector import collector
        collector.cancel(user["id"])   # 수집 중이었으면 멈춤 (관리자 삭제와 같게)
        return 200, {"ok": True}

    if act == "logout":
        sess = body.get("session")
        if isinstance(sess, str) and len(sess) < 200:
            db.execute("DELETE FROM sessions WHERE hash = ?", (sha(sess),))
        return 200, {"ok": True}

    return fail(400, "알 수 없는 요청입니다.")


def collect_on_login(uid: str, fresh_login: bool):
    """로그인 직후 그 사용자 계정 수집 요청 (재접속은 10분 간격)"""
    from collector import collector
    try:
        with get_db() as db:
            row = db.execute("SELECT tracked, settings, status FROM user_state WHERE user_id = ?", (uid,)).fetchone()
        if not row:
            return
        tracked, settings, status = json.loads(row["tracked"]), json.loads(row["settings"]), json.loads(row["status"])
        if status.get("running") or not any(settings.get(t.get("platform")) is not False and t.get("hidden") is not True for t in tracked):
            return
        if not fresh_login and time.time() * 1000 - (status.get("lastRun") or 0) < LOGIN_COLLECT_COOLDOWN * 1000:
            return
        collector.request_collect(uid, "deep")
    except Exception:
        log.exception("로그인 후 자동 수집 요청 오류: %s", uid)


@router.post("/api/auth")
def auth(request: Request, body: dict = Body(...)):
    """POST /api/auth"""
    act = body.get("action")
    if not isinstance(act, str):
        code, res = 400, {"ok": False, "error": "요청 형식이 올바르지 않습니다."}
    else:
        try:
            with get_db() as db:
                code, res = handle(db, act, body, client_ip(request))
        except Exception:
            log.exception("auth 오류")
            code, res = 500, {"ok": False, "error": "서버 오류가 발생했습니다."}
        # DB 처리가 끝난 뒤에 수집 요청
        if code == 200 and act in ("login", "me"):
            collect_on_login(res["id"], act == "login")
    return JSONResponse(res, status_code=code, headers={"Cache-Control": "no-store"})
