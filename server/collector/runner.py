"""수집기: 서버 PC의 크롬(Playwright)으로 SNS 페이지를 열어 글 수집

페이지 안 동작은 scripts/*.js를 그대로 쓰고 확장 API만 SHIM으로 바꿔 끼움.
Playwright는 작업 스레드 하나에서만 사용. 프로필: server/profiles/<컴퓨터 이름>/<프로필>
"""
import asyncio
import contextlib
import heapq
import itertools
import json
import logging
import queue
import random
import re
import sys
import threading
import time
import warnings
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import thumbs
from db import get_db
from groups import MAX_TRACKED
from notice import NOTICE_ACCTS, NOTICE_IDS
from machine import machine_name
from . import winpos

log = logging.getLogger("collector")

BASE = Path(__file__).resolve().parent
PROFILES = BASE.parent / "profiles" / machine_name()
SCRIPTS = BASE / "scripts"

PLATFORMS = ("youtube", "x", "instagram")
PLATFORM_KO = {"youtube": "유튜브", "x": "X", "instagram": "인스타"}
DAY_MS = 86400000
MAX_ITEMS = 20000                 # DB에 남길 글 수
UNTRACKED_KEEP_MS = 10 * DAY_MS   # 아무도 추적 안 하는 계정의 글 보관 기간

DEEP_WAIT, SHALLOW_WAIT = 510, 40   # 페이지당 최대 대기(초): 지금 최신화 / 자동
SEARCH_WAIT, POST_WAIT, LOGIN_WAIT = 30, 30, 15
SEARCH_CANCEL_KEEP = 180          # 취소한 검색 번호 기억 시간(초)
SEARCH_CANCEL_PER_USER = 20
SEARCH_CANCEL_MAX = 2000
SEARCH_BATCH_TAKE = 40            # 검색 묶음이 새 검색을 받는 시간(초)
# 같은 매체 검색 페이지 최소 간격(초, 봇 탐지 방지)
SEARCH_MIN_GAP = {"youtube": 0.0, "x": 2.0, "instagram": 2.0}
AUTO_EVERY_MS = 30 * 60000        # 자동 수집 주기
AUTO_LABEL = "30분마다"
AUTO_FIRST_DELAY = 60             # 서버 시작 후 첫 자동 수집까지(초)
# 같은 페이지 재방문 최소 간격(ms, 봇 탐지 방지)
USER_MIN_GAP_MS = {"youtube": 0, "x": 30000, "instagram": 30000}
# 자동 수집은 최근 모은 페이지 건너뜀 (주기보다 짧게)
RECENT_ANY_MS = AUTO_EVERY_MS * 2 // 3
LOGIN_OK_MS = 60 * 60000          # 로그인 재확인 간격: 로그인됨
LOGIN_BAD_MS = 10 * 60000         #   로그인 안 됨/모름
STALL_RETRY_MS = 24 * 3600 * 1000 # 로딩이 막혔던 페이지 끝까지 재시도는 하루 한 번
COVER_KEEP_MS = 90 * DAY_MS       # 수집 범위 기억 보관 기간
ALIVE_EVERY = 3.0                 # 스크립트 생존 확인 간격(초)
# 멈춤 감시(_watchdog)
WATCH_EVERY = 5
NEXT_STALL_S = 20                 # 페이지 사이 멈춤 판단(초)
STALL_S = 120                     # 그 밖의 멈춤 판단(초)
IG_DATES_MAX = 6000
ALL = "*"                         # 대상: 추적 계정 전체

LOGIN_URLS = {"youtube": "https://www.youtube.com/", "x": "https://x.com/home", "instagram": "https://www.instagram.com/"}
# X·인스타는 수집용/검색용 계정 분리 (검색 계정이 막혀도 수집 유지)
SEARCH_ACCTS = {"x": "x-search", "instagram": "instagram-search"}
LOGIN_ACCTS = ("youtube", "x", "instagram", *SEARCH_ACCTS.values())
# 크롬 프로필 2개(collect/search), 일마다 창 고정 (총 8개, 탭이 아니라 창)
PROFILE_COLLECT, PROFILE_SEARCH = "collect", "search"
SETUP_MARK = "sns_login_setup.json"   # login_setup이 남기는 표시 파일
YT_TABS = ("videos", "shorts", "posts")   # 유튜브 채널에서 모으는 탭
YT_READ = "youtube.posts"              # 게시물 읽기 창
# 8분할 화면에서 창별 칸
SLOTS = {"collect:youtube.videos": 0, "collect:youtube.shorts": 1, "collect:youtube.posts": 2, "search:youtube": 3,
         "collect:x": 4, "collect:instagram": 5, "search:x": 6, "search:instagram": 7}


def page_key(profile: str, window: str) -> str:
    """창 이름 '프로필:창'"""
    return f"{profile}:{window}"


def key_profile(key: str) -> str:
    return key.split(":", 1)[0]


def key_platform(key: str) -> str:
    """창 → 매체"""
    return key.split(":", 1)[1].split(".", 1)[0]


def lane_of(platform: str, url: str) -> str:
    """페이지 → 수집 창(줄)"""
    if platform == "youtube":
        tab = url.rstrip("/").rsplit("/", 1)[-1]
        return "youtube." + (tab if tab in YT_TABS else "videos")
    return platform


def key_acct(key: str) -> str:
    """창 → 로그인 계정 이름"""
    p = key_platform(key)
    return SEARCH_ACCTS.get(p, p) if key_profile(key) == PROFILE_SEARCH else p


def acct_key(acct: str) -> str:
    """계정 → 창"""
    return page_key(PROFILE_SEARCH if acct.endswith("-search") else PROFILE_COLLECT, acct_platform(acct))


def acct_platform(acct: str) -> str:
    """계정 → 매체"""
    return acct.split("-", 1)[0]


def acct_ko(acct: str) -> str:
    return PLATFORM_KO.get(acct_platform(acct), acct) + (" 검색용" if acct.endswith("-search") else "")


def search_acct(platform: str) -> str:
    """검색용 계정"""
    return SEARCH_ACCTS.get(platform, platform)

SOURCES = {"youtube-video", "youtube-post", "x", "instagram"}
URL_OK = re.compile(r"^https://(www\.youtube\.com|x\.com|twitter\.com|www\.instagram\.com)/")
HANDLE_OK = re.compile(r"^[^\s/?#@]{1,60}$")
CHANNEL_OK = re.compile(r"^UC[\w-]{22}$")
LEGACY_OK = re.compile(r"^https://www\.youtube\.com/(c|user)/[^/?#]+$")
# 로그인 화면으로 이동 = 로그인 풀림
LOGIN_WALL = re.compile(r"^https://(?:(?:x|twitter)\.com/(?:i/flow/login|login)|www\.instagram\.com/(?:accounts/login|challenge))")
IG_CODE = re.compile(r"^[\w-]{5,40}$")
IG_SCRIPT_JSON = re.compile(r'<script type="application/json"[^>]*>(.*?)</script>', re.S)
# 응답에서 읽은 인스타 날짜를 페이지 스크립트에 전달
IG_DATES_JS = "(d) => { window.__snsIgDates = Object.assign(window.__snsIgDates || {}, d); return true; }"
ALIVE_JS = "() => window.__snsInjected === true"

WIN_W, WIN_H = 1000, 800          # 수집 창 크기
CHROME_ARGS = [
    f"--window-size={WIN_W},{WIN_H}",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-blink-features=AutomationControlled",
    # 가려져도 화면 계속 그리기
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--disable-features=CalculateNativeWinOcclusion",
]
# 페이지가 늘 보이는 상태로
VISIBLE_JS = """
Object.defineProperty(document, 'visibilityState', { get: () => 'visible' });
Object.defineProperty(document, 'hidden', { get: () => false });
"""
# 확장 API 대신 쓰는 가짜 chrome 객체 → window.__snsBridge
SHIM = r"""
(cfg) => {
  if (window.__snsInjected) return "again";
  window.__snsInjected = true;
  let once = ["search", "login", "post"].includes(cfg.mode); // 검색·로그인 확인·게시물 읽기는 한 번만
  // 메시지마다 이 방문의 번호(_v)를 붙입니다. 같은 창을 다음 방문에 다시 쓸 때, 이전 페이지가 늦게 보낸 메시지를 가려내려고.
  const send = (m) => { try { window.__snsBridge(JSON.stringify(Object.assign({}, m, { _v: cfg.visit }))); } catch (e) {} };
  const chrome = {
    runtime: {
      lastError: undefined,
      getURL: (p) => p,
      sendMessage(msg, cb) {
        if (msg && msg.type === "hello") {
          let res = { auto: false };
          if (once) { res = { auto: true, mode: cfg.mode, since: cfg.since, q: cfg.q || "" }; once = false; cfg.mode = ""; }
          else if (cfg.mode) res = { auto: true, mode: cfg.mode, since: cfg.since, known: cfg.known || [], stopKnown: !!cfg.stopKnown };
          setTimeout(() => cb && cb(res), 0);
          return;
        }
        send(msg);
        if (cb) setTimeout(() => cb(undefined), 0);
      },
    },
    storage: {
      local: { get(k, cb) { setTimeout(() => cb && cb({ settings: {}, tracked: [] }), 0); } },
      onChanged: { addListener() {} },
    },
  };
  (function (chrome) {
__CODE__
  })(chrome);
  return "ok";
}
"""


# ---------- 도구 ----------
def now_ms() -> int:
    return int(time.time() * 1000)


def _s(v, n: int) -> str:
    return v[:n] if isinstance(v, str) else ""


def _parse_iso(s: str):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def earlier(a: str, b: str) -> str:
    """두 날짜 중 이른 쪽 (상대 시각 추정은 늦게 나오기 쉬움)"""
    ta, tb = _parse_iso(a or ""), _parse_iso(b or "")
    if ta is None:
        return b
    if tb is None:
        return a
    return a if ta <= tb else b


def sanitize(raw):
    """수집 글 검사"""
    if not isinstance(raw, dict):
        return None
    iid, url = _s(raw.get("id"), 120), _s(raw.get("url"), 500)
    if not iid or raw.get("source") not in SOURCES or not URL_OK.match(url):
        return None
    thumb = _s(raw.get("thumb"), 1000)
    return {
        "id": iid, "source": raw["source"], "url": url,
        "title": _s(raw.get("title"), 300), "author": _s(raw.get("author"), 100),
        "thumb": thumb if thumb.startswith("https://") else "",
        "published_at": _s(raw.get("publishedAt"), 40), "published_text": _s(raw.get("publishedText"), 40),
        "detail": post_detail_json(raw.get("detail")) if raw["source"] == "youtube-post" else "",
    }


def kill_profile_chrome(profile: str) -> int:
    """그 프로필의 크롬만 강제 종료 (멈춤 감시용)"""
    if sys.platform != "win32":
        return 0
    import subprocess
    d = str((PROFILES / profile).resolve())
    # 이 프로필로 띄운 크롬 본체
    ps = ("Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -and "
          "$_.CommandLine.Contains('--user-data-dir=') -and $_.CommandLine.Contains($env:SNS_PROFILE_DIR) -and "
          "-not $_.CommandLine.Contains('--type=') } | ForEach-Object { $_.ProcessId }")
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True, text=True,
                             timeout=30, env={**__import__("os").environ, "SNS_PROFILE_DIR": d},
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
    except Exception as e:
        log.warning("크롬 프로세스를 찾지 못했습니다: %s", e)
        return 0
    n = 0
    for pid in {x.strip() for x in out.split() if x.strip().isdigit()}:
        try:
            subprocess.run(["taskkill", "/PID", pid, "/T", "/F"], capture_output=True, timeout=20,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            n += 1
        except Exception as e:
            log.warning("크롬(%s)을 끄지 못했습니다: %s", pid, e)
    return n


def is_closed_error(e: Exception) -> bool:
    m = str(e).lower()
    return "has been closed" in m or "target closed" in m or "browser has disconnected" in m


def iso_from_s(t: int) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


MERGE_KEYS = ("url", "title", "author", "thumb", "published_text")


def save_items(raw_items, via: str, ig_dates=None) -> int:
    """글 저장 → 새로 넣은 개수. 기존 글은 보충 + seen_at 갱신"""
    now = now_ms()
    its, ids = [], set()
    for raw in (raw_items or [])[:200]:
        it = sanitize(raw)
        if not it or it["id"] in ids:
            continue
        ids.add(it["id"])
        if ig_dates and it["source"] == "instagram" and not it["published_at"]:
            d = ig_dates.get(it["id"][3:])
            if d:
                it["published_at"] = iso_from_s(d["t"])
        its.append(it)
    if not its:
        return 0
    with get_db() as db:
        olds = {r["id"]: r for r in db.execute(f"SELECT * FROM items WHERE id IN ({','.join('?' * len(its))})", [it["id"] for it in its])}
        # detail은 목록에 안 쓰므로 updated_at 그대로
        ins, upd = [], []
        for it in its:
            old = olds.get(it["id"])
            if old is None:
                ins.append((it["id"], it["source"], it["url"], it["title"], it["author"], it["thumb"],
                            it["published_at"], it["published_text"], now, now, now, it["detail"]))
                continue
            m = {k: (it[k] or old[k]) for k in MERGE_KEYS}
            m["published_at"] = earlier(old["published_at"], it["published_at"]) if old["published_at"] and it["published_at"] else (it["published_at"] or old["published_at"])
            changed = any(m[k] != old[k] for k in (*MERGE_KEYS, "published_at"))
            upd.append((m["url"], m["title"], m["author"], m["thumb"], m["published_text"], m["published_at"],
                        now, now if changed else old["updated_at"], it["detail"] or old["detail"], it["id"]))
        if ins:
            db.executemany(
                """INSERT OR IGNORE INTO items(id, source, url, title, author, thumb, published_at, published_text, collected_at, seen_at, updated_at, detail)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", ins)
        if upd:
            db.executemany(
                "UPDATE items SET url=?, title=?, author=?, thumb=?, published_text=?, published_at=?, seen_at=?, updated_at=?, detail=? WHERE id=?", upd)
        if via:
            linked = [it["id"] for it in its if db.execute("INSERT OR IGNORE INTO item_via(item_id, via) VALUES (?, ?)", (it["id"], via)).rowcount]
            # 다른 계정이 새로 이어지면 목록 버전 올림
            relinked = [i for i in linked if i in olds]
            if relinked:
                db.executemany("UPDATE items SET updated_at = ? WHERE id = ?", [(now, i) for i in relinked])
    thumbs.want(its)   # 인스타 썸네일 보관
    return len(ins)


# ---------- 인스타그램 게시 날짜 ----------
# 인스타가 받아 온 응답을 읽기만 함 (추가 요청 없음)
def _json_docs(body: str):
    s = body.lstrip()
    if s.startswith("for (;;);"):
        s = s[9:]
    if s[:1] in ("{", "["):
        try:
            yield json.loads(s)
            return
        except ValueError:
            pass
        for line in s.splitlines():   # 줄마다 JSON
            line = line.strip()
            if line[:1] in ("{", "[") and "taken_at" in line:
                try:
                    yield json.loads(line)
                except ValueError:
                    pass
        return
    for m in IG_SCRIPT_JSON.finditer(s):   # HTML 안의 JSON
        txt = m.group(1)
        if "taken_at" in txt:
            try:
                yield json.loads(txt)
            except ValueError:
                pass


def ig_dates_from(body: str) -> list:
    """응답 → [(코드, 시각(초), 고정 여부)]"""
    if "taken_at" not in body:
        return []
    out = []
    for doc in _json_docs(body):
        stack, steps = [doc], 0
        while stack and steps < 500000:
            o = stack.pop()
            steps += 1
            if isinstance(o, dict):
                code = o.get("code") or o.get("shortcode")
                t = o.get("taken_at") or o.get("taken_at_timestamp")
                if isinstance(code, str) and IG_CODE.match(code) and isinstance(t, int) and 1_000_000_000 < t < 10_000_000_000:
                    out.append((code, t, bool(o.get("timeline_pinned_user_ids"))))
                stack.extend(v for v in o.values() if isinstance(v, (dict, list)))
            elif isinstance(o, list):
                stack.extend(v for v in o if isinstance(v, (dict, list)))
    return out


def count_new(vias, since_ms: int) -> int:
    """since_ms 뒤 처음 모은 글 수"""
    vias = list(vias) or [""]
    with get_db() as db:
        return db.execute(
            f"""SELECT COUNT(DISTINCT i.id) FROM item_via v JOIN items i ON i.id = v.item_id
                WHERE v.via IN ({','.join('?' * len(vias))}) AND i.collected_at >= ?""", (*vias, since_ms)).fetchone()[0]


def link_vias(src_via: str, extra_vias):
    """src_via 글을 다른 계정 ID에도 연결"""
    with get_db() as db:
        for v in extra_vias:
            db.execute("INSERT OR IGNORE INTO item_via(item_id, via) SELECT item_id, ? FROM item_via WHERE via = ?", (v, src_via))


def remember_channel(url: str, vias, cid: str, handle: str = "") -> str:
    """채널 ID·@핸들을 추적 계정에 기록하고 기록을 /channel/ 주소로 옮김 → 새 주소"""
    if not CHANNEL_OK.match(cid or ""):
        return ""
    handle = handle if HANDLE_OK.match(handle or "") else ""
    vias = set(vias)
    hit = False
    with get_db() as db:
        for row in db.execute("SELECT user_id, tracked FROM user_state").fetchall():
            try:
                lst = json.loads(row["tracked"])
            except ValueError:
                continue
            changed = False
            for t in lst:
                if not (isinstance(t, dict) and t.get("platform") == "youtube" and t.get("id") in vias):
                    continue
                if not t.get("channelId"):
                    t["channelId"] = cid
                    changed = True
                if t["channelId"] != cid:
                    continue
                hit = True
                if handle and t.get("handle") != handle:
                    log.info("유튜브 핸들 갱신: %s @%s → @%s", t["id"], t.get("handle") or "(없음)", handle)
                    t["handle"] = handle
                    changed = True
            if changed:
                db.execute("UPDATE user_state SET tracked = ? WHERE user_id = ?", (json.dumps(lst, ensure_ascii=False), row["user_id"]))
        if not hit or "/channel/" in url:
            return ""
        new_url = "https://www.youtube.com/channel/" + cid + "/" + url.rstrip("/").rsplit("/", 1)[-1]
        db.execute("INSERT OR IGNORE INTO coverage(url, data, at) SELECT ?, data, at FROM coverage WHERE url = ?", (new_url, url))
        db.execute("""INSERT OR IGNORE INTO page_log(url, at, mode, why, found, added, error, ok_at)
                      SELECT ?, at, mode, why, found, added, error, ok_at FROM page_log WHERE url = ?""", (new_url, url))
    log.info("채널 ID 기억: %s → %s", url, new_url)
    return new_url


# ---------- 이미 모은 글에서 멈추기 ----------
# 최신부터 보다가 이미 모은 글이 나오면 멈춤. 처음부터 다시 모으는 경우:
#   새 계정
#   '글 모두 삭제' 이후
#   지난 수집이 중간에 끊김
#   기간을 늘림
# coverage: {since, full_at} 또는 {gap}
# 끝까지 모았다고 보는 이유
COVER_DONE = ("기간 밖 글 도달", "목록 끝", "더 안 나옴(끝", "날짜 없음")


def known_ids(via: str, limit: int = 400) -> list:
    with get_db() as db:
        rows = db.execute("""SELECT i.id FROM item_via v JOIN items i ON i.id = v.item_id WHERE v.via = ?
                             ORDER BY i.collected_at DESC LIMIT ?""", (via, limit)).fetchall()
    return [r["id"] for r in rows]


def cov_get(url: str):
    with get_db() as db:
        row = db.execute("SELECT data FROM coverage WHERE url = ?", (url,)).fetchone()
    try:
        return json.loads(row["data"]) if row else None
    except ValueError:
        return None


def cov_set(url: str, data: dict):
    with get_db() as db:
        db.execute("INSERT OR REPLACE INTO coverage(url, data, at) VALUES (?, ?, ?)", (url, json.dumps(data), now_ms()))


def cover_plan(url: str, via: str, since_ms: int, cleared_ms: int):
    """(멈춰도 되는지, 이미 모은 ID, 기억)"""
    cov = cov_get(url)
    if cov is None:
        ok = not cleared_ms    # 기억 없음: 지운 적 없으면 이어서
    else:
        whole = not cov.get("gap") and cov.get("full_at", 0) > cleared_ms
        ok = whole and cov.get("since", now_ms()) <= since_ms + 3600000
        # 로딩이 막혔던 페이지는 하루 한 번만 끝까지
        if (not ok and whole and cov.get("stalled_at") and cov.get("want", now_ms()) <= since_ms + 3600000
                and now_ms() - cov["stalled_at"] < STALL_RETRY_MS):
            ok = True
    known = known_ids(via) if ok else []
    return ok and bool(known), known, cov


def cover_update(url: str, res: dict, stop_known: bool, cov, since_ms: int, started_ms: int):
    d = res.get("done") or {}
    why = str(d.get("why") or "")
    if why.startswith(COVER_DONE):
        new = {"since": 0 if why.startswith("목록 끝") else since_ms, "full_at": started_ms}
        if why.startswith("더 안 나옴(끝"):
            # 실제로 닿은 곳까지만 빠짐없음
            oldest = int(d.get("oldest") or 0)
            if oldest > since_ms + 3600000:
                new = {"since": oldest, "full_at": started_ms, "stalled_at": now_ms(), "want": since_ms}
    elif (stop_known and why.startswith("이미 모은 글 도달")) or (res.get("added", 0) == 0 and d):
        # 빈틈 없음: at만 갱신
        if cov is not None:
            with get_db() as db:
                db.execute("UPDATE coverage SET at = ? WHERE url = ?", (now_ms(), url))
        return
    else:
        new = {"gap": True}   # 중간에 끊김
    cov_set(url, new)


def log_page(url: str, mode: str, res, err: str = ""):
    """페이지 수집 결과 기록 (page_log)"""
    try:
        if isinstance(res, dict) and res.get("cancelled"):
            return
        d = (res.get("done") or {}) if isinstance(res, dict) else {}
        if not err and isinstance(res, dict) and not d:
            err = "응답 없음(시간 초과)"
        now = now_ms()
        with get_db() as db:
            prev = db.execute("SELECT ok_at FROM page_log WHERE url = ?", (url,)).fetchone()
            db.execute("""INSERT OR REPLACE INTO page_log(url, at, mode, why, found, added, error, ok_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                       (url, now, mode, _s(d.get("why"), 120), int(d.get("found") or 0),
                        int(res.get("added") or 0) if isinstance(res, dict) else 0, _s(err, 200),
                        (prev["ok_at"] if prev else 0) if err else now))
    except Exception:
        log.exception("수집 결과 기록 오류: %s", url)


def prune_items():
    """정기 정리 (추적 안 하는 계정 글·프로필 사진, 글 수 한도, 오래된 기록)"""
    with get_db() as db:
        db.execute("BEGIN IMMEDIATE")   # 읽은 추적 목록과 지우는 사이에 계정 추가가 끼지 않게
        ids, pics = set(), set(i.lower() for i in NOTICE_IDS)   # pics: 남길 프로필 사진 ID (api_call.keep_avatars와 같은 키)
        for (raw,) in db.execute("SELECT tracked FROM user_state"):
            try:
                for t in json.loads(raw):
                    if isinstance(t, dict) and isinstance(t.get("id"), str):
                        ids.add(t["id"])
                        pics.add(t["id"].lower())
                        if isinstance(t.get("channelId"), str):
                            pics.add("youtube:" + t["channelId"].lower())
            except (ValueError, TypeError):
                pass
        # 아무도 추적 안 하는 계정의 프로필 사진
        gone = [r[0] for r in db.execute("SELECT id FROM avatars") if r[0].lower() not in pics]
        if gone:
            db.executemany("DELETE FROM avatars WHERE id = ?", [(x,) for x in gone])
            log.info("아무도 추적하지 않는 계정의 프로필 사진 %d개를 지웠습니다.", len(gone))
        # 아무도 추적 안 하는 계정의 글: 10일 뒤 삭제
        db.execute("CREATE TEMP TABLE IF NOT EXISTS keep_via(id TEXT PRIMARY KEY)")
        db.execute("DELETE FROM keep_via")
        db.executemany("INSERT OR IGNORE INTO keep_via(id) VALUES (?)", [(i,) for i in ids])
        ids |= NOTICE_IDS   # 공지 글 유지
        db.executemany("INSERT OR IGNORE INTO keep_via(id) VALUES (?)", [(i,) for i in NOTICE_IDS])
        n = db.execute("""DELETE FROM items WHERE MAX(collected_at, seen_at) < ?
                          AND id NOT IN (SELECT item_id FROM item_via WHERE via IN (SELECT id FROM keep_via))""",
                       (now_ms() - UNTRACKED_KEEP_MS,)).rowcount
        if n:
            log.info("아무도 추적하지 않는 계정의 글 %d개를 지웠습니다.", n)
        # 글 수 한도 (공지 제외)
        nmarks = ",".join("?" * len(NOTICE_IDS))
        db.execute(f"""DELETE FROM items WHERE id IN
                      (SELECT id FROM items WHERE id NOT IN (SELECT item_id FROM item_via WHERE via IN ({nmarks}))
                       ORDER BY MAX(collected_at, seen_at) DESC LIMIT -1 OFFSET ?)""", (*NOTICE_IDS, MAX_ITEMS))
        db.execute("DELETE FROM coverage WHERE at < ?", (now_ms() - COVER_KEEP_MS,))
        db.execute("DELETE FROM page_log WHERE at < ?", (now_ms() - COVER_KEEP_MS,))
        # 만료된 세션·횟수 제한
        db.execute("DELETE FROM sessions WHERE expires_at < ?", (now_ms(),))
        db.execute("DELETE FROM rate_limits WHERE reset_at < ?", (now_ms(),))


# ---------- 서버 전체 상태(테스트 계정 로그인 상태) ----------
def get_login_state() -> dict:
    with get_db() as db:
        row = db.execute("SELECT value FROM kv WHERE key = 'loginState'").fetchone()
    return json.loads(row["value"]) if row else {}


def set_login(platform: str, logged_in):
    with get_db() as db:
        row = db.execute("SELECT value FROM kv WHERE key = 'loginState'").fetchone()
        st = json.loads(row["value"]) if row else {}
        st[platform] = {"loggedIn": logged_in, "at": now_ms()}
        db.execute("INSERT OR REPLACE INTO kv(key, value) VALUES ('loginState', ?)", (json.dumps(st),))


def kv_get(key: str, default=None):
    with get_db() as db:
        row = db.execute("SELECT value FROM kv WHERE key = ?", (key,)).fetchone()
    return json.loads(row["value"]) if row else default


def kv_set(key: str, value):
    with get_db() as db:
        db.execute("INSERT OR REPLACE INTO kv(key, value) VALUES (?, ?)", (key, json.dumps(value)))


# ---------- 사용자 상태 ----------
# 사용자 계정 + 공지 계정
MAX_ACCTS = MAX_TRACKED + len(NOTICE_ACCTS)


def read_user(uid: str) -> dict:
    with get_db() as db:
        row = db.execute("SELECT * FROM user_state WHERE user_id = ?", (uid,)).fetchone()
    if not row:
        return {"tracked": [], "settings": {}, "windowDays": 30, "status": {}, "cleared": 0}
    return {"tracked": json.loads(row["tracked"]), "settings": json.loads(row["settings"]),
            "windowDays": row["window_days"], "status": json.loads(row["status"]), "cleared": row["cleared_before"]}


def set_status(uid: str, **patch):
    # 수집 도중 탈퇴한 사용자면 건너뜀 (없는 아이디로 행을 만들면 FK 오류로 같은 묶음 수집이 끊김)
    with get_db() as db:
        db.execute("INSERT OR IGNORE INTO user_state(user_id) SELECT id FROM users WHERE id = ?", (uid,))
        row = db.execute("SELECT status FROM user_state WHERE user_id = ?", (uid,)).fetchone()
        if not row:
            return
        st = json.loads(row["status"])
        st.update(patch)
        db.execute("UPDATE user_state SET status = ? WHERE user_id = ?", (json.dumps(st, ensure_ascii=False), uid))


def reset_running():
    """서버 재시작 시 수집 중 표시 정리"""
    with get_db() as db:
        for row in db.execute("SELECT user_id, status FROM user_state").fetchall():
            st = json.loads(row["status"])
            if st.get("running"):
                st.update(running=False, message="서버가 다시 시작되어 수집이 중단되었습니다.")
                db.execute("UPDATE user_state SET status = ? WHERE user_id = ?", (json.dumps(st, ensure_ascii=False), row["user_id"]))


# ---------- 방문할 주소 ----------
def page_urls(t: dict) -> list:
    """방문할 주소 (유튜브는 영상·쇼츠·게시물, ytOff 제외)"""
    p = t.get("platform")
    if t.get("kind") == "feed":
        return []  # 내 피드 미지원
    handle, cid = t.get("handle") or "", t.get("channelId") or ""
    legacy = t.get("resolveUrl") if LEGACY_OK.match(t.get("resolveUrl") or "") else ""
    if not HANDLE_OK.match(handle) and not CHANNEL_OK.match(cid) and not legacy:
        return []
    h = quote(handle, safe="")
    if p == "youtube":
        # 채널 ID > @핸들 > 옛 주소
        base = ("https://www.youtube.com/channel/" + cid) if CHANNEL_OK.match(cid) else ("https://www.youtube.com/@" + h) if handle else legacy
        off = t.get("ytOff") if isinstance(t.get("ytOff"), list) else []
        tabs = [("video", "/videos"), ("short", "/shorts"), ("post", "/posts")]
        return [base + path for k, path in tabs if k not in off] if base else []
    if p == "x":
        return ["https://x.com/" + h]
    if p == "instagram":
        return ["https://www.instagram.com/" + h + "/"]
    return []


def search_url(platform: str, q: str) -> str:
    e = quote(q, safe="")
    return {"youtube": f"https://www.youtube.com/results?search_query={e}&sp=EgIQAg%3D%3D",
            "x": f"https://x.com/search?q={e}&f=user",
            "instagram": "https://www.instagram.com/"}.get(platform, "")


def clean_results(results) -> list:
    out = []
    for r in (results or [])[:8] if isinstance(results, list) else []:
        if not isinstance(r, dict):
            continue
        avatar = _s(r.get("avatar"), 2000)
        c = {
            "handle": r["handle"] if HANDLE_OK.match(r.get("handle") or "") else "",
            "channelId": r["channelId"] if CHANNEL_OK.match(r.get("channelId") or "") else "",
            "name": _s(r.get("name"), 80), "desc": _s(r.get("desc"), 100),
            "followers": _s(r.get("followers"), 40),
            "avatar": avatar if avatar.startswith("https://") else "",
        }
        if c["handle"] or c["channelId"]:
            out.append(c)
    return out


def clean_post(p):
    """유튜브 게시물 내용 검사"""
    if not isinstance(p, dict):
        return None
    https = lambda u: isinstance(u, str) and u.startswith("https://")
    v = p.get("video") if isinstance(p.get("video"), dict) else None
    return {
        "author": _s(p.get("author"), 80), "time": _s(p.get("time"), 40), "text": _s(p.get("text"), 5000),
        "avatar": p["avatar"] if https(p.get("avatar")) else "",
        "images": [u for u in (p.get("images") or []) if https(u)][:6],
        "video": {"id": v["id"], "title": _s(v.get("title"), 120)} if v and re.match(r"^[\w-]{11}$", str(v.get("id") or "")) else None,
    }


def post_detail_json(p) -> str:
    """items.detail에 저장할 JSON"""
    c = clean_post(p)
    if not c or not (c["text"] or c["images"] or c["video"]):
        return ""
    return json.dumps({k: c[k] for k in ("text", "avatar", "images", "video")}, ensure_ascii=False, separators=(",", ":"))


def saved_post(post_id: str):
    """저장해 둔 게시물 내용"""
    with get_db() as db:
        r = db.execute("SELECT author, detail FROM items WHERE id = ?", ("ytpost:" + post_id,)).fetchone()
    if not r or not r["detail"]:
        return None
    try:
        d = json.loads(r["detail"])
    except ValueError:
        return None
    return {**d, "author": r["author"], "time": ""}


def save_post(post_id: str, post) -> None:
    """게시물 내용 저장"""
    d = post_detail_json(post)
    if d:
        with get_db() as db:
            db.execute("UPDATE items SET detail = ? WHERE id = ?", (d, "ytpost:" + post_id))


class SearchCancelled(Exception):
    """사용자가 검색을 취소함"""


# ---------- 작업 스레드 ----------
class Collector:
    def __init__(self):
        self.q = queue.PriorityQueue()   # (우선순위, 순번, 작업)  0 급함 / 1 수집 / 2 자동
        self.seq = itertools.count()
        self.pw = None
        self.ctxs = {}                   # 프로필 → 크롬
        self.pages = {}                  # 창 이름 → 창
        self.last_used = 0.0
        self.curs = {}                   # 페이지 → 수집 상태
        self.busy = set()                # 쓰는 중인 창
        self.depth = 0                   # 방문 중첩 깊이
        self.lock = threading.Lock()
        self.queued_users = set()
        self.pending = {}                # 사용자 → 모을 계정
        self.cancel_users = set()
        self.searches = {}
        self.cancelled_searches = OrderedDict()   # 취소한 검색 → 시각
        self.grid = None                 # 8분할 배치
        self.last_open = {}            # 매체 → 마지막으로 페이지 연 시각
        self.recent = {}                 # 주소 → (시각, mode, 기간)
        self.login_busy = False
        self.bundles = {}
        self.thread = None
        self.watch = None
        self.beat = time.time()          # 마지막 진전 시각
        self.in_job = 0
        self.cur_profile = ""
        self.between = 0.0               # 페이지 사이 이동 시작 시각
        self.op, self.op_at = "", 0.0    # 마지막 크롬 호출 (감시 로그용)
        self.next_auto = 0.0
        self.visit_seq = itertools.count(1)
        self.ig_dates = OrderedDict()    # 인스타 코드 → 게시 시각
        self.ig_pending = []             # 아직 안 읽은 인스타 응답

    # ----- 웹 요청 쪽에서 부르는 함수 -----
    def start(self):
        """작업 스레드·감시 스레드 시작"""
        if self.thread and self.thread.is_alive():
            return
        reset_running()
        last = (kv_get("lastAuto", 0) or 0) / 1000
        self.next_auto = max(last + AUTO_EVERY_MS / 1000, time.time() + AUTO_FIRST_DELAY)
        # 로그인 안 됨/모름이면 켜자마자 재확인
        st = get_login_state()
        recheck = []
        for a in ("x", "instagram", *SEARCH_ACCTS.values()):
            s = st.get(a) or {}
            if not self._profile_ready(a):
                if s.get("loggedIn") is not False:
                    set_login(a, False)
            elif s.get("loggedIn") is not True or self._setup_time(a) * 1000 > (s.get("at") or 0):
                recheck.append(a)
        if recheck:
            self.request_login_check(recheck)
        self.thread = threading.Thread(target=self._loop, name="collector", daemon=True)
        self.thread.start()
        if not self.watch:
            self.watch = threading.Thread(target=self._watchdog, name="collector-watch", daemon=True)
            self.watch.start()

    def request_collect(self, uid: str, mode: str, only: str = "") -> bool:
        """수집 요청 (수집 중이면 모았다가 이어서). only: 계정 하나만"""
        with self.lock:
            prev = self.pending.get(uid)
            self.pending[uid] = ALL if (not only or prev == ALL) else (prev or set()) | {only}
            self.cancel_users.discard(uid)
            queued = uid in self.queued_users
            self.queued_users.add(uid)
        if not queued:
            set_status(uid, running=True, closed=False, paused=False, message="수집 대기 중…")
            self.q.put((1, next(self.seq), {"kind": "collect", "uid": uid, "mode": mode}))
        return True

    def cancel(self, uid: str):
        with self.lock:
            if uid in self.queued_users:
                self.cancel_users.add(uid)
                self.pending.pop(uid, None)

    def active_urls(self) -> set:
        """지금 수집 중인 페이지 주소"""
        try:
            return {c.get("url") for c in list(self.curs.values()) if c.get("url") and c.get("done") is None}
        except Exception:
            return set()

    def queue_info(self) -> dict:
        """큐 상태"""
        with self.lock:
            users = sorted(self.queued_users)
        return {"queued": self.q.qsize(), "users": users, "busy": sorted(self.busy), "nextAuto": int(self.next_auto * 1000),
                "thread": bool(self.thread and self.thread.is_alive())}

    def request_login_check(self, platforms):
        if self.login_busy:
            return
        self.login_busy = True
        self.q.put((0, next(self.seq), {"kind": "login", "platforms": [p for p in platforms if p in LOGIN_ACCTS] or list(PLATFORMS)}))

    @staticmethod
    def _profile_ready(acct: str) -> bool:
        """login_setup으로 로그인 창을 연 적이 있는지"""
        return acct_platform(acct) == "youtube" or Collector._setup_time(acct) > 0

    @staticmethod
    def _setup_time(acct: str) -> float:
        """login_setup 마지막 시각(초)"""
        try:
            done = json.loads((PROFILES / key_profile(acct_key(acct)) / SETUP_MARK).read_text(encoding="utf-8"))
            return float(done.get(acct_platform(acct)) or 0) if isinstance(done, dict) else 0.0
        except Exception:
            return 0.0

    def run_blocking(self, job: dict, timeout: float, key=None):
        """결과가 필요한 작업: 큐 맨 앞에 넣고 대기. key로 취소 가능"""
        job["event"] = threading.Event()
        if key:
            with self.lock:
                self._prune_cancelled()
                if key in self.cancelled_searches:
                    raise SearchCancelled()   # 취소가 먼저 옴
                self.searches.setdefault(key, []).append(job)
        try:
            self.q.put((0, next(self.seq), job))
            if not job["event"].wait(timeout):
                job["abandoned"] = True  # 시작 전이면 건너뛰고, 진행 중이면 멈춤
                raise TimeoutError("서버 수집기가 바빠서 시간 안에 끝내지 못했습니다. 잠시 뒤 다시 시도하세요.")
        finally:
            if key:
                with self.lock:
                    jobs = self.searches.get(key)
                    if jobs and job in jobs:
                        jobs.remove(job)
                        if not jobs:
                            self.searches.pop(key, None)
        if job.get("cancelled"):
            raise SearchCancelled()
        if job.get("error"):
            raise RuntimeError(job["error"])
        return job.get("result")

    def cancel_search(self, uid: str, sid: str):
        """검색 취소"""
        key = (uid, sid)
        with self.lock:
            self._prune_cancelled()
            self.cancelled_searches.pop(key, None)
            self.cancelled_searches[key] = time.time()
            # 기록 상한
            mine = [k for k in self.cancelled_searches if k[0] == uid]
            for k in mine[:-SEARCH_CANCEL_PER_USER]:
                del self.cancelled_searches[k]
            while len(self.cancelled_searches) > SEARCH_CANCEL_MAX:
                self.cancelled_searches.popitem(last=False)
            jobs = list(self.searches.get(key, ()))
        for job in jobs:
            job["cancelled"] = True
            job["abandoned"] = True
            job["event"].set()
        return len(jobs)

    def is_search_cancelled(self, key) -> bool:
        with self.lock:
            return bool(key) and key in self.cancelled_searches

    def _prune_cancelled(self):
        """오래된 취소 기록 정리 (lock 안에서)"""
        old = time.time() - SEARCH_CANCEL_KEEP
        while self.cancelled_searches and next(iter(self.cancelled_searches.values())) < old:
            self.cancelled_searches.popitem(last=False)

    # ----- 작업 스레드 -----
    @staticmethod
    def _ensure_proactor():
        """윈도우는 Proactor 이벤트 루프 필요"""
        if sys.platform != "win32":
            return
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", DeprecationWarning)
                if not isinstance(asyncio.get_event_loop_policy(), asyncio.WindowsProactorEventLoopPolicy):
                    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
        except AttributeError:
            pass

    def _loop(self):
        """작업 루프 (자동 수집 예약 포함)"""
        self._ensure_proactor()
        while True:
            if time.time() >= self.next_auto:
                self.next_auto = time.time() + AUTO_EVERY_MS / 1000
                self.q.put((2, next(self.seq), {"kind": "auto"}))
            try:
                _, _, job = self.q.get(timeout=5)
            except queue.Empty:
                continue
            self._exec(job)

    # ----- 멈춤 감시 -----
    # 시간 제한 없는 크롬 호출에서 창이 멈추면 스레드 전체가 멈춤 → 그 프로필 크롬 강제 종료
    def _tick(self):
        self.beat = time.time()

    def _doing(self, what: str):
        """시간 제한 없는 크롬 호출 기록 (감시 로그용)"""
        self.op, self.op_at = what, time.time()

    @contextlib.contextmanager
    def _slow(self):
        """오래 걸리는 정상 작업 동안 페이지 사이 감시 쉬기"""
        saved, self.between = self.between, 0.0
        try:
            yield
        finally:
            self._tick()
            if saved:
                self.between = time.time()

    def _watchdog(self):
        """멈춤 감시 스레드"""
        kills = 0
        my_beat = None
        since = 0.0
        while True:
            time.sleep(WATCH_EVERY)
            try:
                now, nxt = time.time(), self.between > 0
                if self.in_job <= 0 or now - self.beat < (NEXT_STALL_S if nxt else STALL_S):
                    if self.in_job <= 0 or self.beat != my_beat:
                        kills, my_beat = 0, None
                    continue
                if kills == 0:
                    since = self.beat
                # 처음엔 쓰던 프로필만, 계속 멈추면 둘 다
                if kills:
                    targets = [PROFILE_COLLECT, PROFILE_SEARCH]
                elif nxt:
                    targets = [PROFILE_COLLECT]
                else:
                    targets = [self.cur_profile] if self.cur_profile else [PROFILE_COLLECT, PROFILE_SEARCH]
                log.warning("수집기가 %d초 동안 %s 크롬(%s)을 다시 띄웁니다(창이 응답하지 않음).", int(now - since),
                            "한 페이지 수집을 끝낸 뒤 다음 페이지로 넘어가지 못해" if nxt else "진전이 없어", ", ".join(targets))
                if self.op:
                    log.warning("  마지막으로 시작한 크롬 호출: %s (%d초 전%s)", self.op, int(now - self.op_at),
                                "" if self.op_at >= since else ", 멈추기 전에 시작한 것이라 다른 곳에서 멈췄을 수 있음")
                for prof in targets:
                    n = kill_profile_chrome(prof)
                    log.warning("  %s 프로필 크롬 %s", prof, f"{n}개 종료" if n else "을 찾지 못함")
                kills += 1
                self.beat = my_beat = time.time()
            except Exception:
                log.exception("멈춤 감시 오류")

    def _exec(self, job):
        """작업 하나 실행"""
        if job.get("abandoned"):
            return  # 이미 시간 초과
        self.last_used = time.time()
        self.in_job += 1
        self._tick()
        saved, self.between = self.between, 0.0
        try:
            kind = job["kind"]
            if kind == "collect":
                self._collect(job)
            elif kind == "auto":
                self._auto()
            elif kind == "search":
                self._search_batch(job)
            elif kind == "post":
                job["result"] = self._post(job["url"])
            elif kind == "login":
                self._check_login(job["platforms"])
        except ValueError as e:
            log.info("%s: %s", job.get("kind"), e)  # 예상된 안내
            job["error"] = str(e)
        except Exception as e:
            log.exception("수집 작업 오류: %s", job.get("kind"))
            job["error"] = self._friendly(e)
        finally:
            self.in_job -= 1
            self._tick()
            if saved:
                self.between = time.time()
            self.last_used = time.time()
            if job["kind"] == "login":
                self.login_busy = False
            if job.get("event"):
                job["event"].set()

    def _conflicts(self, job) -> bool:
        """쓸 창이 사용 중인지 (사용 중이면 미룸)"""
        k = job.get("kind")
        if k == "search":
            return page_key(PROFILE_SEARCH, job.get("platform") or "") in self.busy
        if k == "post":
            return page_key(PROFILE_COLLECT, YT_READ) in self.busy
        return False

    def _run_urgent(self, upto: int = 0) -> int:
        """급한 일 먼저 처리. upto=1이면 사용자 수집까지"""
        held, done = [], 0
        while True:
            try:
                item = self.q.get_nowait()
            except queue.Empty:
                break
            if item[0] <= upto and not self._conflicts(item[2]):
                self._exec(item[2])
                done += 1
            else:
                held.append(item)
        for item in held:
            self.q.put(item)
        return done

    def _has_urgent(self) -> bool:
        with self.q.mutex:
            return bool(self.q.queue) and self.q.queue[0][0] == 0

    def _serve_side_jobs(self):
        """수집 도중 들어온 급한 일 처리"""
        if self._has_urgent():
            self._run_urgent(0)

    @staticmethod
    def _friendly(e: Exception) -> str:
        if isinstance(e, ValueError):
            return str(e)
        m = str(e)
        if "ProcessSingleton" in m or "user data directory is already in use" in m.lower():
            return "테스트 계정 크롬 프로필이 다른 창에서 쓰이고 있습니다. login_setup으로 연 크롬 창을 닫아 주세요."
        if "Executable doesn't exist" in m or "chrome" in m.lower() and "not found" in m.lower():
            return "크롬을 찾지 못했습니다. 서버 PC에 크롬을 설치하세요."
        return "수집기 오류: " + m.splitlines()[0][:200]

    # ----- 크롬 -----
    def _bundle(self, platform: str) -> str:
        if platform not in self.bundles:
            code = (SCRIPTS / "common.js").read_text(encoding="utf-8") + "\n" + (SCRIPTS / f"{platform}.js").read_text(encoding="utf-8")
            self.bundles[platform] = SHIM.replace("__CODE__", code)
        return self.bundles[platform]

    def _launch(self, profile: str):
        """크롬 띄우기"""
        d = PROFILES / profile
        d.mkdir(parents=True, exist_ok=True)
        if not self.ctxs:
            # 떠 있는 크롬이 없을 때만 화면 재측정
            self.grid = winpos.grid()
        if self.grid:
            # 8분할 칸에 맞춤
            x, y, w, h = self.grid["cells"][min(SLOTS.values()) if profile == PROFILE_COLLECT else SLOTS[page_key(profile, "youtube")]]
            args = [a for a in CHROME_ARGS if not a.startswith("--window-size=")] + [
                f"--force-device-scale-factor={self.grid['scale']}", f"--window-size={w},{h}", f"--window-position={x},{y}"]
        else:
            args = CHROME_ARGS + winpos.corner_args(WIN_W, WIN_H)
        kw = dict(user_data_dir=str(d), headless=False, no_viewport=True, args=args,
                  ignore_default_args=["--enable-automation"])
        snap = winpos.snapshot()
        self._doing(f"{profile} 프로필 크롬 띄우기")
        try:
            ctx = self.pw.chromium.launch_persistent_context(channel="chrome", **kw)
        except Exception as e:
            if "already in use" in str(e).lower() or "ProcessSingleton" in str(e):
                raise
            log.warning("설치된 크롬으로 띄우지 못해 Playwright 기본 브라우저로 시도합니다: %s", str(e).splitlines()[0])
            ctx = self.pw.chromium.launch_persistent_context(**kw)
        winpos.tuck(snap, move=not self.grid)   # 맨 뒤로
        return ctx

    def _context(self, profile: str):
        self.cur_profile = profile
        if not self.pw:
            from playwright.sync_api import sync_playwright
            self.pw = sync_playwright().start()
        ctx = self.ctxs.get(profile)
        if ctx is None:
            with self._slow():
                ctx = self._launch(profile)
            ctx.expose_binding("__snsBridge", lambda source, raw: self._on_msg(source.get("page"), raw))
            ctx.add_init_script(VISIBLE_JS)
            ctx.on("close", lambda *_: self._forget_profile(profile, ctx))
            if profile == PROFILE_COLLECT:
                ctx.on("requestfinished", self._ig_on_finished)   # 인스타 게시 날짜 (수집 창만)
            self.ctxs[profile] = ctx
        return ctx

    def _forget_profile(self, profile: str, ctx=None):
        """프로필 크롬이 닫힘 → 기록 삭제"""
        if ctx is None or self.ctxs.get(profile) is ctx:
            self.ctxs.pop(profile, None)
        for k in [k for k in self.pages if key_profile(k) == profile]:
            self.pages.pop(k, None)

    @staticmethod
    def _ctx_alive(ctx) -> bool:
        """크롬이 살아 있는지"""
        try:
            ctx.cookies("https://www.youtube.com")
            return True
        except Exception:
            return False

    def _new_window(self, ctx):
        """새 창 (탭이 아니라 창)"""
        snap = winpos.snapshot()
        base = next((pg for pg in ctx.pages if not pg.is_closed()), None)
        if base is not None:
            try:
                self._doing("새 창 열기(크롬 창 조작)")
                cdp = ctx.new_cdp_session(base)
                try:
                    with ctx.expect_page(timeout=10000) as info:
                        cdp.send("Target.createTarget", {"url": "about:blank", "newWindow": True, "background": True})
                    winpos.tuck(snap, move=not self.grid)
                    return info.value
                finally:
                    try:
                        cdp.detach()
                    except Exception:
                        pass
            except Exception as e:
                log.info("새 창을 열지 못해 새 탭으로 엽니다: %s", str(e).splitlines()[0][:120])
        self._doing("새 탭 열기")
        page = ctx.new_page()
        winpos.tuck(snap, move=not self.grid)
        return page

    def _place(self, key: str, page):
        """창을 8분할 칸에 놓기"""
        slot = SLOTS.get(key)
        if not self.grid or slot is None or slot >= len(self.grid["cells"]):
            return
        x, y, w, h = self.grid["cells"][slot]
        try:
            self._doing(f"{key} 창을 칸에 놓기(크롬 창 조작)")
            cdp = page.context.new_cdp_session(page)
            try:
                wid = cdp.send("Browser.getWindowForTarget")["windowId"]
                cdp.send("Browser.setWindowBounds", {"windowId": wid, "bounds": {"windowState": "normal"}})   # 최대화 풀어야 옮겨짐
                cdp.send("Browser.setWindowBounds", {"windowId": wid, "bounds": {"left": x, "top": y, "width": w, "height": h}})
            finally:
                try:
                    cdp.detach()
                except Exception:
                    pass
        except Exception as e:
            log.debug("%s 창을 칸에 놓지 못했습니다: %s", key, str(e).splitlines()[0][:120] if str(e) else e)

    # ----- 인스타 게시 날짜(응답 읽기) -----
    def _ig_on_finished(self, req):
        """다 받은 인스타 응답만 기억"""
        try:
            if len(self.ig_pending) < 300 and "instagram.com/" in req.url and req.resource_type in ("xhr", "fetch", "document"):
                self.ig_pending.append(req)
        except Exception:
            pass

    def _ig_pump(self):
        """기억한 인스타 응답에서 게시 날짜 읽기 (+ 진전 표시)"""
        self._tick()
        if not self.ig_pending:
            return
        pend, self.ig_pending = self.ig_pending, []
        new = {}
        for req in pend:
            try:
                self._doing("인스타 응답 내용 읽기")
                r = req.response()
                if r is None or r.status != 200:
                    continue
                body = r.text()   # 이미 받은 내용 읽기만
            except Exception:
                continue
            if len(body) > 8_000_000:
                continue
            for code, t, pin in ig_dates_from(body):
                v = {"t": t, "pin": pin or bool((self.ig_dates.get(code) or {}).get("pin"))}
                if self.ig_dates.get(code) != v:
                    new[code] = v
                self.ig_dates[code] = v
                self.ig_dates.move_to_end(code)
        while len(self.ig_dates) > IG_DATES_MAX:
            self.ig_dates.popitem(last=False)
        if not new:
            return
        for page, cur in list(self.curs.items()):
            if (cur.get("acct") or cur["platform"]) == "instagram":   # 수집 창만
                try:
                    if not page.is_closed():
                        self._doing("인스타 창에 게시 날짜 전달(페이지 스크립트)")
                        page.evaluate(IG_DATES_JS, new)
                except Exception:
                    pass
        now = now_ms()
        with get_db() as db:
            db.executemany("UPDATE items SET published_at = ?, updated_at = ? WHERE id = ? AND published_at = ''",
                           [(iso_from_s(v["t"]), now, "ig:" + c) for c, v in new.items()])

    # ----- 페이지 상태 -----
    def _gone(self, h) -> str:
        """스크립트가 사라졌는지 확인 → 이유 (없으면 빈칸)"""
        now = time.time()
        if now - h.get("checked", now) < ALIVE_EVERY:
            h.setdefault("checked", now)
            return ""
        h["checked"] = now
        page = h["page"]
        try:
            self._doing(f"{h.get('acct') or h['platform']} 창 살아 있는지 확인(페이지 스크립트)")
            alive = page.evaluate(ALIVE_JS)
        except Exception:
            h["miss"] = h.get("miss", 0) + 1   # 페이지 바뀌는 순간엔 실패할 수 있음
            if h["miss"] < 3:
                return ""
            alive = False
        else:
            h["miss"] = 0
        if alive:
            return ""
        acct, url = h.get("acct") or h["platform"], page.url
        if acct_platform(acct) in ("x", "instagram") and LOGIN_WALL.match(url):
            set_login(acct, False)
            return f"서버의 {acct_ko(acct)} 테스트 계정 로그인이 풀려 로그인 화면으로 이동했습니다(관리자가 login_setup.bat {acct} 로 다시 로그인 필요)"
        return "페이지가 다른 주소로 이동해 수집이 끊겼습니다: " + url[:120]

    def _load(self, page, url: str):
        """페이지 열기"""
        with self._slow():
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            try:
                page.wait_for_load_state("load", timeout=10000)
            except Exception:
                pass

    @staticmethod
    def _halt(page):
        """스크립트 멈추기 (빈 페이지로)"""
        try:
            if not page.is_closed():
                page.goto("about:blank", timeout=5000)
        except Exception:
            pass

    def _page(self, key: str, retry: bool = True):
        """매체의 기본 창 (없으면 남는 창이나 새 창)"""
        ctx = self._context(key_profile(key))
        try:
            page = self.pages.get(key)
            if page is None or page.is_closed():
                used = set(self.pages.values()) | set(self.curs)
                page = next((pg for pg in ctx.pages if not pg.is_closed() and pg not in used), None) or self._new_window(ctx)
                self.pages[key] = page
                self._place(key, page)
            return page
        except Exception as e:
            # 누가 크롬을 닫았으면 새로
            if retry and is_closed_error(e):
                log.info("%s 크롬 창이 닫혀 있어 다시 엽니다.", key)
                self._drop(key)
                return self._page(key, retry=False)
            raise

    def _side_page(self, key: str):
        """잠깐 쓸 새 창"""
        return self._new_window(self._context(key_profile(key)))

    def _drop(self, key: str):
        """기본 창 버리기 (크롬이 꺼졌으면 프로필도)"""
        page = self.pages.pop(key, None)
        if page is not None:
            try:
                self._doing(f"{key} 창 닫기")
                page.close()
            except Exception:
                pass
        profile = key_profile(key)
        ctx = self.ctxs.get(profile)
        if ctx is not None:
            self._doing(f"{profile} 프로필 크롬이 살아 있는지 확인")
        if ctx is not None and not self._ctx_alive(ctx):
            self._forget_profile(profile, ctx)
            try:
                self._doing(f"{profile} 프로필 크롬 닫기")
                ctx.close()
            except Exception:
                pass


    def _on_msg(self, page, raw: str):
        """수집 스크립트 메시지"""
        cur = self.curs.get(page)
        if not cur:
            return
        try:
            m = json.loads(raw)
        except Exception:
            return
        if m.get("_v") != cur["visit"]:
            return  # 이전 방문 메시지 무시
        t = m.get("type")
        if t == "items" and cur.get("save") and isinstance(m.get("items"), list):
            cur["added"] += save_items(m["items"], cur["via"], self.ig_dates if cur["platform"] == "instagram" else None)
        elif t == "autoDone":
            cur["done"] = m
        elif t == "login" and isinstance(m.get("loggedIn"), bool):
            set_login(cur.get("acct") or cur["platform"], m["loggedIn"])
            cur["login"] = m["loggedIn"]

    def _visit(self, platform, url, cfg, via="", limit=30, save=False, cancel=None, until_login=False, retry=True, key=None):
        """페이지 열고 스크립트가 끝날 때까지 대기 (닫히면 한 번 재시도)"""
        key = key or page_key(PROFILE_COLLECT, platform)
        side = key in self.busy
        try:
            return self._visit_once(platform, url, cfg, via, limit, save, cancel, until_login, side, key)
        except Exception as e:
            if side or not (retry and is_closed_error(e)):
                raise
            log.info("%s 크롬 창이 도중에 닫혀 다시 시도합니다.", key)
            self._drop(key)
            return self._visit_once(platform, url, cfg, via, limit, save, cancel, until_login, False, key)

    def _visit_once(self, platform, url, cfg, via, limit, save, cancel, until_login, side=False, key=None):
        key = key or page_key(PROFILE_COLLECT, platform)
        page = self._side_page(key) if side else self._page(key)
        visit = next(self.visit_seq)
        cfg = {**cfg, "visit": visit}
        cur = {"platform": platform, "acct": key_acct(key), "via": via, "save": save, "done": None, "added": 0, "login": None, "visit": visit}
        self.curs[page] = cur
        if not side:
            self.busy.add(key)
        self.depth += 1
        h = {"page": page, "platform": platform, "acct": key_acct(key)}
        try:
            self.last_open[platform] = time.time()
            self._load(page, url)
            self._doing(f"{key} 창에 수집 스크립트 넣기")
            page.evaluate(self._bundle(platform), cfg)
            end = time.time() + limit
            while cur["done"] is None and time.time() < end:
                if cancel and cancel():
                    return {"cancelled": True, **cur}
                if until_login and cur["login"] is not None:
                    break
                if self.depth == 1:
                    self._serve_side_jobs()   # 도중에도 검색 등 처리
                    if cur["done"] is not None:
                        break
                self._ig_pump()
                gone = self._gone(h)
                if gone:
                    raise ValueError(gone)
                page.wait_for_timeout(250)
            return dict(cur)
        finally:
            self.depth -= 1
            self.curs.pop(page, None)
            if not side and cur["done"] is None and not (until_login and cur["login"] is not None):
                self._halt(page)
            if side:
                try:
                    self._doing(f"{key} 임시 창 닫기")
                    page.close()
                except Exception:
                    pass
            else:
                self.busy.discard(key)

    # ----- 여러 줄 동시 수집 -----
    # 줄(수집 창)마다 동시에, 줄 안에서는 한 페이지씩
    @staticmethod
    def _gap(lane: str) -> float:
        platform = lane.split(".", 1)[0]
        return random.uniform(1.5, 3.0) if platform == "instagram" else random.uniform(1.0, 2.0) if platform == "x" else random.uniform(0.4, 0.8)

    def _remember_channel(self, url, vias, res):
        """채널 ID 기록"""
        try:
            d = (res or {}).get("done") or {}
            new_url = remember_channel(url, vias, str(d.get("channelId") or ""), str(d.get("channelHandle") or ""))
            if new_url and url in self.recent:
                self.recent.setdefault(new_url, self.recent[url])
        except Exception:
            log.exception("채널 ID 기억 오류: %s", url)

    def _begin(self, platform, url, cfg, via, save):
        """페이지 열고 스크립트 넣기만 (대기는 _run_lanes)"""
        key = page_key(PROFILE_COLLECT, lane_of(platform, url))
        for attempt in (0, 1):
            page = self._page(key)
            visit = next(self.visit_seq)
            cur = {"platform": platform, "acct": platform, "via": via, "save": save, "done": None, "added": 0, "login": None, "visit": visit, "url": url}
            self.curs[page] = cur
            self.busy.add(key)
            try:
                self.last_open[platform] = time.time()
                self._load(page, url)
                h = {"page": page, "cur": cur, "platform": platform, "pk": key, "checked": time.time()}
                if url.endswith("/shorts") and "/shorts" not in (page.url or ""):
                    # 쇼츠 탭 없는 채널
                    cur["done"] = {"type": "autoDone", "found": 0, "sent": 0, "why": "목록 끝(쇼츠 탭 없음)"}
                    return h
                self._doing(f"{key} 창에 수집 스크립트 넣기")
                page.evaluate(self._bundle(platform), {**cfg, "visit": visit})
                return h
            except Exception as e:
                self.curs.pop(page, None)
                self.busy.discard(key)
                if attempt == 0 and is_closed_error(e):
                    log.info("%s 크롬 창이 닫혀 있어 다시 엽니다.", key)
                    self._drop(key)
                    continue
                raise

    def _ready_at(self, t) -> float:
        """다시 열어도 되는 시각(초)"""
        last = self.recent.get(t["url"])
        return (last[0] + USER_MIN_GAP_MS.get(t["p"], 0)) / 1000 if last else 0.0

    def _end(self, h):
        self.curs.pop(h["page"], None)
        self.busy.discard(h.get("pk") or page_key(PROFILE_COLLECT, h["platform"]))

    def _has_job(self, upto: int) -> bool:
        with self.q.mutex:
            return bool(self.q.queue) and self.q.queue[0][0] <= upto

    def _run_lanes(self, tasks, limit, on_done, feed=None, on_drop=None, progress=None, yield_to_users=False):
        """수집 줄 동시 진행. 끝난 페이지마다 on_done(task, 결과, 시작 시각)"""
        lanes, active, next_at = {}, {}, {}

        def add(ts):
            for t in ts or []:
                lane = lane_of(t["p"], t["url"])
                lanes.setdefault(lane, []).append(t)
                next_at.setdefault(lane, 0.0)

        def give_up(platform, err):
            """이 매체 남은 페이지 포기"""
            for lane in [ln for ln in lanes if ln.split(".", 1)[0] == platform]:
                for rest in lanes.pop(lane, []):
                    on_done(rest, err, now_ms())

        def dropped(t) -> bool:
            if "owners" not in t:
                return False
            keep = []
            for o in t["owners"]:
                if o["ctx"]["uid"] in self.cancel_users:
                    if on_drop:
                        on_drop(t, o)
                else:
                    keep.append(o)
            t["owners"] = keep
            return not keep

        add(tasks)
        self.depth += 1
        try:
            while True:
                if feed:
                    add(feed())
                if not lanes and not active:
                    break
                # 멈추기 누른 사용자 빼기
                for p in list(lanes):
                    lanes[p] = [t for t in lanes[p] if not dropped(t)]
                    if not lanes[p]:
                        del lanes[p]
                for p, (t, h, t0, _) in list(active.items()):
                    if dropped(t):
                        self._end(h)
                        self._halt(h["page"])
                        del active[p]
                        on_done(t, {"cancelled": True, **h["cur"]}, t0)
                        next_at[p] = time.time() + self._gap(p)
                hold = yield_to_users and self._has_job(1)
                if hold and not active:
                    if not self._run_urgent(upto=1):   # 사용자 요청 먼저
                        time.sleep(0.1)
                    continue
                now = time.time()
                for p in list(lanes):
                    if hold or p in active or now < next_at[p]:
                        continue
                    # 최소 간격 지난 페이지부터
                    k = next((k for k, x in enumerate(lanes[p]) if self._ready_at(x) <= now), None)
                    if k is None:
                        continue
                    t = lanes[p].pop(k)
                    t["started"] = True
                    if not lanes[p]:
                        del lanes[p]
                    try:
                        h = self._begin(t["p"], t["url"], t["cfg"], t["via"], True)
                        active[p] = (t, h, now_ms(), time.time() + limit)
                        self.between = 0.0
                    except Exception as e:
                        log.exception("페이지 수집 오류: %s", t["url"])
                        on_done(t, e, now_ms())
                        next_at[p] = time.time() + self._gap(p)
                        msg = self._friendly(e)
                        if "프로필" in msg or "크롬을 찾지" in msg:   # 더 해도 소용없음
                            give_up(t["p"], e)
                self._ig_pump()
                for p, (t, h, t0, deadline) in list(active.items()):
                    cur, closed = h["cur"], h["page"].is_closed()
                    gone = "" if closed or cur["done"] is not None else self._gone(h)
                    if cur["done"] is not None or closed or gone or time.time() >= deadline:
                        if closed and cur["done"] is None:
                            res = RuntimeError("크롬 창이 도중에 닫혔습니다(target closed)")
                        elif gone:
                            res = ValueError(gone)
                        else:
                            res = dict(cur)
                        self._end(h)
                        if cur["done"] is None and not closed:
                            self._halt(h["page"])
                        del active[p]
                        self.between = time.time()
                        on_done(t, res, t0)
                        next_at[p] = time.time() + self._gap(p)
                        if gone and "로그인이 풀려" in gone:   # 로그인 풀린 매체는 중단
                            give_up(t["p"], ValueError(gone))
                if progress:
                    now = time.time()
                    progress([a[0] for a in active.values()], [x for ts in lanes.values() for x in ts if self._ready_at(x) > now])
                self._serve_side_jobs()
                pump = next((a[1]["page"] for a in active.values() if not a[1]["page"].is_closed()), None)
                if pump is not None:
                    try:
                        pump.wait_for_timeout(250)
                    except Exception:
                        time.sleep(0.05)
                else:
                    time.sleep(0.25)
        finally:
            self.depth -= 1
            self.between = 0.0
            for t, h, t0, _ in active.values():
                self._end(h)
                self._halt(h["page"])
                on_done(t, RuntimeError("수집이 중단되었습니다"), t0)

    # ----- 로그인 상태 -----
    def _ensure_login(self, platforms):
        """오래된 로그인 상태 재확인"""
        st, now, todo = get_login_state(), now_ms(), []
        for p in platforms:
            if p == "youtube":
                continue
            s = st.get(p) or {}
            age = now - (s.get("at") or 0)
            if age < (LOGIN_OK_MS if s.get("loggedIn") is True else LOGIN_BAD_MS):
                continue
            todo.append(p)
        if todo:
            self._check_login(todo)

    # ----- 작업 종류별 -----
    def _collect(self, job):
        """사용자 수집. 여러 사용자 요청을 한 묶음으로, 같은 페이지는 한 번만"""
        batch = {}       # uid → 진행 상황
        by_url = {}      # 주소 → 진행 중 페이지
        extra = []       # 도중에 추가된 페이지

        def finish(ctx):
            """사용자 수집 끝 (이어서 할 요청이 있으면 준비)"""
            if ctx.get("final"):
                return
            msg = self._collect_message(ctx)
            with self.lock:
                stopped = ctx["uid"] in self.cancel_users
                more = ctx["uid"] in self.pending and not stopped
                if not more:
                    self.pending.pop(ctx["uid"], None)
                    self.queued_users.discard(ctx["uid"])
                    self.cancel_users.discard(ctx["uid"])
            if more:
                set_status(ctx["uid"], running=True, paused=False, closed=False, lastRun=now_ms(), message=msg + " · 이어서 추가된 계정을 모읍니다…")
                batch.pop(ctx["uid"], None)
                extra.extend(prepare(ctx["uid"], ctx["mode"]))
            else:
                ctx["final"] = True
                set_status(ctx["uid"], running=False, paused=False, closed=False, lastRun=now_ms(), message=msg)

        def prepare(uid, mode) -> list:
            """사용자 수집 준비 → 페이지 목록"""
            with self.lock:
                want = self.pending.pop(uid, None)
                stopped = uid in self.cancel_users
            ctx = {"uid": uid, "mode": mode, "deep": mode == "deep", "started": now_ms(), "visited": 0, "detail": {}, "errors": [],
                   "left": 0, "total": 0, "done": 0, "skipped": set(), "tracked": [], "targets": [], "all": [], "urls": set()}
            batch[uid] = ctx
            if stopped or want is None:
                ctx["errors"].append("수집을 멈췄습니다")
                finish(ctx)
                return []
            new = extend(ctx, want)
            if ctx["left"] == 0:
                finish(ctx)
            return new

        def extend(ctx, want) -> list:
            """모을 페이지 추가"""
            uid, mode = ctx["uid"], ctx["mode"]
            new = []
            try:
                st = read_user(uid)
                ctx["all"] = [t["id"] for t in st["tracked"]]
                tracked = st["tracked"][:MAX_ACCTS]
                if want != ALL:
                    tracked = [t for t in tracked if t.get("id") in want]
                ctx["tracked"] += tracked
                settings = st["settings"]
                if not ctx["total"]:
                    set_status(uid, running=True, closed=False, paused=False, message="수집 준비 중…")
                first = len(ctx["targets"])
                # 숨긴 계정 제외
                hidden = [t for t in tracked if t.get("hidden") is True]
                ctx["hidden"] = ctx.get("hidden", 0) + len(hidden)
                tracked = [t for t in tracked if t.get("hidden") is not True]
                self._ensure_login({t.get("platform") for t in tracked if settings.get(t.get("platform")) is not False})
                logins = get_login_state()
                for t in tracked:
                    p = t.get("platform")
                    if p not in PLATFORMS or settings.get(p) is False:
                        continue
                    # X·인스타는 로그인 필요
                    if p != "youtube" and (logins.get(p) or {}).get("loggedIn") is False:
                        ctx["skipped"].add(p)
                        continue
                    who = ("@" + t["handle"]) if t.get("handle") else t.get("channelId", "")
                    days = t["days"] if t.get("days") in (7, 14, 30, 60) else st["windowDays"]
                    for url in page_urls(t):
                        if url not in ctx["urls"]:
                            ctx["urls"].add(url)
                            ctx["targets"].append((who, url, p, t["id"], days))
                for i, (who, url, p, via, days) in list(enumerate(ctx["targets"]))[first:]:
                    kind = " 영상" if url.endswith("/videos") else " 쇼츠" if url.endswith("/shorts") else " 게시물" if url.endswith("/posts") else ""
                    owner = {"ctx": ctx, "i": i, "via": via, "label": who + kind, "days": days}
                    last = self.recent.get(url)
                    # 사용자 수집은 건너뛰지 않음 (최소 간격만)
                    if last and not ctx["deep"] and now_ms() - last[0] < RECENT_ANY_MS:
                        ctx["detail"][i] = f"{owner['label']}: 방금 모아서 건너뜀"
                        continue
                    ctx["left"] += 1
                    ctx["total"] += 1
                    same = by_url.get(url)
                    since_ms = now_ms() - days * DAY_MS
                    if same and same["days"] >= days and same["cfg"]["mode"] == mode:
                        # 같은 페이지는 같이 씀 (처음부터 모아야 하면 계획 변경)
                        if not same["stop"] or cover_plan(url, via, since_ms, st["cleared"])[0]:
                            same["owners"].append(owner)
                            continue
                        if not same.get("started"):
                            same["stop"] = False
                            same["cfg"].update(stopKnown=False, known=[])
                            same["owners"].append(owner)
                            continue
                    stop_known, known, cov = cover_plan(url, via, since_ms, st["cleared"])
                    task = {"p": p, "url": url, "via": via, "days": days, "since": since_ms, "stop": stop_known, "cov": cov, "owners": [owner],
                            "cfg": {"mode": mode, "since": since_ms, "known": known, "stopKnown": stop_known}}
                    by_url[url] = task
                    new.append(task)
            except Exception as e:
                log.exception("수집 준비 오류: %s", uid)
                ctx["errors"].append(self._friendly(e))
            return new

        def account(o, res):
            ctx, i, label = o["ctx"], o["i"], o["label"]
            ctx["left"] -= 1
            ctx["done"] += 1
            if isinstance(res, Exception):
                ctx["errors"].append(self._friendly(res))
                ctx["detail"][i] = f"{label}: 오류"
            elif res.get("cancelled"):
                if "수집을 멈췄습니다" not in ctx["errors"]:
                    ctx["errors"].append("수집을 멈췄습니다")
            else:
                ctx["visited"] += 1
                d = res.get("done")
                if d:
                    why = f" [{d.get('why')}]" if d.get("why") else ""
                    ctx["detail"][i] = f"{label}: 화면 {d.get('found', 0)}개 중 {o['days']}일 이내 {d.get('sent', 0)}개{why}"
                else:
                    ctx["detail"][i] = f"{label}: 응답 없음(시간 초과)"
            if ctx["left"] <= 0:
                finish(ctx)

        def on_done(t, res, t0):
            if by_url.get(t["url"]) is t:
                del by_url[t["url"]]
            log_page(t["url"], t["cfg"]["mode"], res, self._friendly(res) if isinstance(res, Exception) else "")
            if not isinstance(res, Exception):
                cover_update(t["url"], res, t["stop"], t["cov"], t["since"], t0)
                if not res.get("cancelled"):
                    self.recent[t["url"]] = (now_ms(), t["cfg"]["mode"], t["days"])
                    others = sorted({o["via"] for o in t["owners"]} - {t["via"]})
                    if others:   # 다른 계정 ID에도 연결
                        link_vias(t["via"], others)
                    if t["p"] == "youtube":
                        self._remember_channel(t["url"], {t["via"], *others}, res)
            for o in t["owners"]:
                account(o, res)

        def on_drop(t, o):
            account(o, {"cancelled": True})

        def feed():
            out, extra[:] = list(extra), []
            # 도중에 추가한 계정
            for ctx in list(batch.values()):
                if ctx.get("final") or ctx["left"] <= 0:
                    continue
                with self.lock:
                    want = self.pending.pop(ctx["uid"], None) if ctx["uid"] not in self.cancel_users else None
                if want is not None:
                    out.extend(extend(ctx, want))
            # 다른 사용자 요청도 합침
            held = []
            while True:
                try:
                    item = self.q.get_nowait()
                except queue.Empty:
                    break
                if item[0] == 1 and item[2].get("kind") == "collect":
                    out.extend(prepare(item[2]["uid"], item[2]["mode"]))
                else:
                    held.append(item)
            for item in held:
                self.q.put(item)
            return out

        def progress(active, waiting=()):
            now = time.time()
            for ctx in list(batch.values()):
                if ctx.get("final") or ctx["left"] <= 0:
                    continue
                names = ", ".join(o["label"] for t in active for o in t.get("owners", []) if o["ctx"] is ctx)
                mine = [(o["label"], t) for t in waiting for o in t.get("owners", []) if o["ctx"] is ctx]
                wait = ""
                if mine:
                    # 남은 대기 시간 (5초 단위)
                    secs = max(5, int(-(-(min(self._ready_at(t) for _, t in mine) - now) // 5) * 5))
                    who = mine[0][0] + (f" 외 {len(mine) - 1}곳" if len(mine) > 1 else "")
                    wait = f"{who}은(는) 방금 모은 페이지라 약 {secs}초 뒤 확인 "
                if names:
                    msg = f"확인 중: {names} " + (f"· {wait}" if wait else "")
                else:
                    msg = wait or "다음 페이지 준비 중 "
                msg += f"({ctx['done']}/{ctx['total']})"
                if ctx.get("last_msg") != msg:
                    ctx["last_msg"] = msg
                    set_status(ctx["uid"], running=True, message=msg)

        try:
            first = prepare(job["uid"], job["mode"])
            limit = DEEP_WAIT if job["mode"] == "deep" else SHALLOW_WAIT
            self._run_lanes(first, limit, on_done, feed=feed, on_drop=on_drop, progress=progress)
        except Exception as e:
            log.exception("수집 오류")
            for ctx in list(batch.values()):
                if not ctx.get("final"):
                    ctx["errors"].append(self._friendly(e))
                    ctx["left"] = 0
                    finish(ctx)
        finally:
            # 남은 사용자 정리
            for ctx in list(batch.values()):
                if not ctx.get("final"):
                    ctx["left"] = 0
                    with self.lock:
                        self.pending.pop(ctx["uid"], None)
                    finish(ctx)
            prune_items()
            self._prune_recent()

    def _prune_recent(self):
        """오래된 최근 수집 기록 정리"""
        old = now_ms() - RECENT_ANY_MS
        for url in [u for u, v in self.recent.items() if v[0] < old]:
            del self.recent[url]

    def _collect_message(self, ctx) -> str:
        """수집 결과 문구"""
        added = count_new(ctx["all"], ctx["started"])
        detail = [ctx["detail"][k] for k in sorted(ctx["detail"])]
        parts = [f"페이지 {ctx['visited']}곳 확인 · 새 글 {added}건"]
        if detail:
            parts.append(" / ".join(detail))
        if ctx["skipped"]:
            parts.append("서버 테스트 계정이 로그인되어 있지 않아 건너뜀: " + ", ".join(PLATFORM_KO[p] for p in sorted(ctx["skipped"])) + " (관리자 확인 필요)")
        if ctx.get("hidden"):
            parts.append(f"숨긴 계정 {ctx['hidden']}개는 수집하지 않음")
        errors = ctx["errors"]
        if errors:
            other = [e for e in errors if e != "수집을 멈췄습니다"]
            if other:
                parts.append(f"오류 {len(other)}건: {other[0]}")
            if "수집을 멈췄습니다" in errors:
                parts.append("수집을 멈췄습니다")
        if errors == ["수집을 멈췄습니다"] and not ctx["targets"]:
            return "수집을 멈췄습니다."
        if not ctx["tracked"] and not errors:
            return "확인할 계정이 없습니다. 추적 계정을 추가하세요."
        if not ctx["targets"] and not ctx["skipped"] and not errors:
            if ctx.get("hidden") and ctx["hidden"] >= len(ctx["tracked"]):
                return "수집할 계정이 없습니다. 숨긴 그룹은 수집하지 않습니다(추적 계정 관리에서 다시 보이게 할 수 있습니다)."
            return "수집할 계정이 없습니다. 매체 아이콘에서 수집이 꺼져 있는지 확인하세요."
        return " · ".join(parts)

    def _auto(self):
        """자동 수집: 모든 사용자 계정 (겹치면 한 번)"""
        with get_db() as db:
            rows = db.execute("SELECT user_id, tracked, settings, window_days, cleared_before FROM user_state").fetchall()
        wanted = set()
        for row in rows:
            settings = json.loads(row["settings"])
            wanted |= {t.get("platform") for t in json.loads(row["tracked"])[:MAX_ACCTS] if settings.get(t.get("platform")) is not False and t.get("hidden") is not True}
        self._ensure_login(wanted & set(PLATFORMS))
        logins = get_login_state()
        pages = {}   # 주소 → 페이지 정보
        no_login = set()   # 로그인 안 돼 뺀 페이지
        for row in rows:
            settings = json.loads(row["settings"])
            for t in json.loads(row["tracked"])[:MAX_ACCTS]:
                p = t.get("platform")
                if p not in PLATFORMS or settings.get(p) is False or t.get("kind") == "feed":
                    continue
                if t.get("hidden") is True:
                    continue   # 숨긴 계정 제외
                if p != "youtube" and (logins.get(p) or {}).get("loggedIn") is False:
                    no_login.update(page_urls(t))
                    continue
                days = t["days"] if t.get("days") in (7, 14, 30, 60) else row["window_days"]
                for url in page_urls(t):
                    e = pages.setdefault(url, {"p": p, "vias": set(), "days": 0, "users": set(), "cleared": 0})
                    e["cleared"] = max(e["cleared"], row["cleared_before"])
                    e["days"] = max(e["days"], days)
                    e["vias"].add(t["id"])
                    e["users"].add(row["user_id"])
        if not pages:
            kv_set("lastAuto", now_ms())
            return
        log.info("자동 수집 시작: 페이지 %d곳", len(pages))
        started, visited = now_ms(), 0
        tasks, skipped = [], []
        for url, e in pages.items():
            last = self.recent.get(url)
            if last and now_ms() - last[0] < RECENT_ANY_MS:
                skipped.append({"url": url, "ago": int((now_ms() - last[0]) / 60000), "mode": last[1]})   # 방금 모은 페이지
                continue
            vias = sorted(e["vias"])
            since_ms = now_ms() - e["days"] * DAY_MS
            stop_known, known, cov = cover_plan(url, vias[0], since_ms, e["cleared"])
            tasks.append({"p": e["p"], "url": url, "via": vias[0], "vias": vias, "days": e["days"], "since": since_ms, "stop": stop_known, "cov": cov,
                          "cfg": {"mode": "shallow", "since": since_ms, "known": known, "stopKnown": stop_known}})
        done = {"n": 0}
        ended, failed = set(), []

        def on_done(t, res, t0):
            ended.add(t["url"])
            log_page(t["url"], "shallow", res, self._friendly(res) if isinstance(res, Exception) else "")
            if isinstance(res, Exception):
                failed.append({"url": t["url"], "error": self._friendly(res)[:120]})
                return
            cover_update(t["url"], res, t["stop"], t["cov"], t["since"], t0)
            if len(t["vias"]) > 1:
                link_vias(t["vias"][0], t["vias"][1:])
            self.recent[t["url"]] = (now_ms(), "shallow", t["days"])
            if t["p"] == "youtube":
                self._remember_channel(t["url"], t["vias"], res)
            done["n"] += 1

        try:
            self._run_lanes(tasks, SHALLOW_WAIT, on_done, yield_to_users=True)
        finally:
            # 결과 기록 (관리 탭 '지난 자동 수집')
            unfinished = [t["url"] for t in tasks if t["url"] not in ended]
            kv_set("autoDiag", {"at": now_ms(), "started": started, "pages": len(pages), "tasks": len(tasks), "visited": done["n"],
                                "skipped": skipped[:80], "failed": failed[:80], "unfinished": unfinished[:80], "noLogin": sorted(no_login)[:80],
                                "targets": sorted(pages)[:400]})
            log.info("자동 수집 끝: 대상 %d곳 · 방문 %d곳 · 방금 모아 건너뜀 %d곳 · 오류 %d곳 · 로그인 안 돼 뺌 %d곳",
                     len(pages), done["n"], len(skipped), len(failed), len(no_login))
            if unfinished:
                log.warning("자동 수집에서 끝나지 않은 페이지 %d곳: %s", len(unfinished), ", ".join(unfinished[:20]))
        visited = done["n"]
        prune_items()
        self._prune_recent()
        kv_set("lastAuto", now_ms())
        # 사용자에게 결과 알림 (직접 수집 중이면 제외)
        users = set().union(*(e["users"] for e in pages.values()))
        for uid in users:
            st = read_user(uid)
            if st["status"].get("running"):
                continue
            added = count_new([t["id"] for t in st["tracked"]], started)
            set_status(uid, lastRun=now_ms(), message=f"서버 자동 수집({AUTO_LABEL}) · 페이지 {visited}곳 확인 · 새 글 {added}건")
        log.info("자동 수집 끝: 페이지 %d곳 확인", visited)

    # ----- 계정 검색(매체별 동시 진행) -----
    # 다른 매체 검색은 동시에, 같은 매체는 하나씩
    @staticmethod
    def _search_stopped(job) -> bool:
        """취소됐거나 버려진 검색"""
        return bool(job.get("cancelled") or job.get("abandoned"))

    @staticmethod
    def _search_finish(job, result=None, error=None):
        if job.get("finished"):
            return
        job["finished"] = True
        if error:
            job["error"] = error
        else:
            job["result"] = result
        if job.get("event"):
            job["event"].set()

    def _take_searches(self, exclude) -> list:
        """다른 매체 검색을 매체마다 하나씩 꺼냄"""
        with self.q.mutex:
            cands = sorted((it for it in self.q.queue if it[0] == 0 and it[2].get("kind") == "search"), key=lambda it: it[:2])
            # 검색 창이 사용 중인 매체는 제외
            busy = {key_platform(k) for k in self.busy if key_profile(k) == PROFILE_SEARCH}
            taken, plats = [], set(exclude) | busy
            for it in cands:
                if it[2].get("platform") not in plats:
                    plats.add(it[2].get("platform"))
                    taken.append(it)
            if taken:
                drop = {id(it) for it in taken}
                self.q.queue[:] = [it for it in self.q.queue if id(it) not in drop]
                heapq.heapify(self.q.queue)
        return [it[2] for it in taken]

    def _search_begin(self, job) -> dict:
        """검색 페이지 열고 스크립트 넣기만"""
        p = job["platform"]
        url = search_url(p, job["q"])
        if not url:
            raise ValueError("매체가 올바르지 않습니다.")
        acct, key = search_acct(p), page_key(PROFILE_SEARCH, p)
        if not self._profile_ready(acct):
            raise ValueError(f"서버에 {acct_ko(acct)} 테스트 계정이 아직 준비되지 않아 검색할 수 없습니다. "
                             f"관리자가 서버 PC에서 login_setup.bat {acct} 로 검색용 계정에 로그인해야 합니다.")
        if p != "youtube" and (get_login_state().get(acct) or {}).get("loggedIn") is False:
            raise ValueError(f"서버의 {acct_ko(acct)} 테스트 계정이 로그인되어 있지 않아 검색할 수 없습니다. "
                             f"관리자가 서버 PC에서 login_setup.bat {acct} 로 로그인해야 합니다.")
        # 창이 사용 중이면 임시 창
        side = key in self.busy
        for attempt in (0, 1):
            page = self._side_page(key) if side else self._page(key)
            visit = next(self.visit_seq)
            cur = {"platform": p, "acct": acct, "via": "", "save": False, "done": None, "added": 0, "login": None, "visit": visit}
            h = {"page": page, "cur": cur, "platform": p, "acct": acct, "pk": key, "side": side, "job": job, "checked": time.time()}
            self.curs[page] = cur
            if not side:
                self.busy.add(key)
            try:
                self.last_open[p] = time.time()   # 실패한 열기도 간격에 포함
                self._load(page, url)
                self._doing(f"{key} 창에 검색 스크립트 넣기")
                page.evaluate(self._bundle(p), {"mode": "search", "q": job["q"], "since": 0, "visit": visit})
                h["deadline"] = time.time() + SEARCH_WAIT
                return h
            except Exception as e:
                self._search_end(h, halt=False)
                if not side and attempt == 0 and is_closed_error(e):
                    log.info("%s 크롬 창이 닫혀 있어 다시 엽니다.", key)
                    self._drop(key)
                    continue
                raise

    def _search_end(self, h, halt=True):
        page = h["page"]
        self.curs.pop(page, None)
        if h["side"]:
            try:
                self._doing(f"{h['pk']} 임시 검색 창 닫기")
                page.close()
            except Exception:
                pass
            return
        if halt and h["cur"]["done"] is None:
            self._halt(page)
        self.busy.discard(h["pk"])

    def _search_ready_at(self, platform: str) -> float:
        """검색 페이지를 다시 열어도 되는 시각 (수집·검색 계정 합산)"""
        return self.last_open.get(platform, 0.0) + SEARCH_MIN_GAP.get(platform, 0.0)

    def _search_batch(self, first):
        """검색 묶음 처리"""
        active = {}
        waiting = []                    # 최소 간격 대기 중
        started = time.time()
        take = lambda ex: self._take_searches(ex) if time.time() - started < SEARCH_BATCH_TAKE else []   # noqa: E731
        busy_plats = lambda: set(active) | {j["platform"] for j in pending} | {j["platform"] for j in waiting}   # noqa: E731
        pending = [first]
        pending += take({first["platform"]})
        taken = list(pending)           # 맡은 모든 검색
        self.depth += 1
        try:
            while True:
                while pending:
                    job = pending.pop(0)
                    if self._search_stopped(job):
                        self._search_finish(job, error="검색을 취소했습니다.")
                    elif time.time() < self._search_ready_at(job["platform"]):
                        waiting.append(job)
                    else:
                        try:
                            active[job["platform"]] = self._search_begin(job)
                        except Exception as e:
                            log.info("search %s: %s", job["platform"], (str(e).splitlines() or [""])[0][:200])
                            self._search_finish(job, error=str(e) if isinstance(e, ValueError) else self._friendly(e))
                    # 그사이 들어온 다른 매체 검색도 시작
                    more = take(busy_plats())
                    taken += more
                    pending += more
                if not active and not waiting:
                    break
                self._ig_pump()
                for p, h in list(active.items()):
                    job, cur, page = h["job"], h["cur"], h["page"]
                    stop, closed = self._search_stopped(job), page.is_closed()
                    gone = "" if stop or closed or cur["done"] is not None else self._gone(h)
                    if not (stop or closed or gone or cur["done"] is not None or time.time() >= h["deadline"]):
                        continue
                    del active[p]
                    self._search_end(h)
                    if stop:
                        log.info("search %s: 검색을 취소했습니다.", p)
                        self._search_finish(job, error="검색을 취소했습니다.")
                    elif closed and cur["done"] is None:
                        self._search_finish(job, error=self._friendly(RuntimeError("크롬 창이 도중에 닫혔습니다(target closed)")))
                    elif gone:
                        self._search_finish(job, error=gone)
                    else:
                        self._search_finish(job, result=clean_results((cur["done"] or {}).get("results")))
                for job in list(waiting):
                    if self._search_stopped(job) or time.time() >= self._search_ready_at(job["platform"]):
                        waiting.remove(job)
                        pending.append(job)
                more = take(busy_plats())
                taken += more
                pending += more
                if pending:
                    continue
                if not active and not waiting:
                    break
                pump = next((h["page"] for h in active.values() if not h["page"].is_closed()), None)
                try:
                    if pump is None:
                        raise RuntimeError("no page")
                    pump.wait_for_timeout(250)
                except Exception:
                    time.sleep(0.05)
        finally:
            self.depth -= 1
            for h in active.values():
                self._search_end(h)
            for job in taken:   # 오류로 빠져도 대기 요청 풀어 줌
                self._search_finish(job, error="검색 중 오류가 발생했습니다. 잠시 뒤 다시 시도하세요.")

    def _post(self, url: str):
        """유튜브 게시물 내용 읽기"""
        # 게시물 읽기 전용 창
        res = self._visit("youtube", url, {"mode": "post", "since": 0}, limit=POST_WAIT, key=page_key(PROFILE_COLLECT, YT_READ))
        post = clean_post((res.get("done") or {}).get("post"))
        if not post:
            raise ValueError("게시물 내용을 읽지 못했습니다.")
        return post

    def _check_login(self, accts):
        """테스트 계정 로그인 확인"""
        for a in accts:
            p = acct_platform(a)
            if not self._profile_ready(a):
                set_login(a, False)   # login_setup 안 함
                continue
            if acct_key(a) in self.busy:
                # 창 사용 중이면 건너뜀
                log.info("로그인 확인 건너뜀(창 사용 중): %s", a)
                continue
            try:
                res = self._visit(p, LOGIN_URLS[p], {"mode": "login", "since": 0}, limit=LOGIN_WAIT, until_login=True, key=acct_key(a))
                if res.get("login") is None:
                    set_login(a, None)  # 알 수 없음
            except Exception:
                log.exception("로그인 확인 오류: %s", a)


collector = Collector()
