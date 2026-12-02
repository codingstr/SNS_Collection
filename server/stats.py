"""관리 탭 '대시보드'의 통계(관리자 전용, admin.py의 action "dashboard").

기록 두 가지(DB 버전 12):
  user_days   사용자가 그날 로그인 상태로 서버를 한 번이라도 불렀는지(하루 한 줄). auth.user_by_session이 touch()를 부릅니다.
  item_views  사용자가 글 보기 창으로 연 글(한 사람은 한 글을 한 번만 셈). 화면이 /api/sync의 "view"로 알립니다.
              본 글 기록(seen)과 따로 둡니다: '모두 읽음'은 조회가 아니고, 본 글 기록을 지워도 조회 수는 남아야 하기 때문입니다.
              글이 정리되면(prune_items) 그 글의 조회도 같이 지워집니다.

dashboard()가 돌려주는 값
  totals    사용자 수 · 오늘/7일 활성 사용자 · 추적 중인 SNS 계정 수 · 저장된 글 · 조회 수 · 처리할 신고
  daily     최근 30일 날짜별 활성 사용자 · 가입 · 조회
  follows   많이 추적되는 계정 10개(추적하는 사용자 수 ÷ 전체 사용자 = 팔로우 비율) + 매체별 추적 계정 수
  views     많이 조회된 글 10개
  collector 매체별 페이지 수집 상태(정상 · 오류 · 오래됨) + 최근 오류 5곳.
            지금 수집 대상인 페이지만 셉니다(누군가 숨기지 않았고 그 매체 수집을 켠 계정. 'SNS 계정 상태'의 '수집 안 함'은 뺌)
공지 계정(모든 사용자에게 자동으로 들어감)은 추적 계정 통계에서 뺍니다.
"""
import json
import threading
import time
from datetime import date, timedelta

from db import GHOST_ID
from notice import NOTICE_IDS

DAYS = 30
PLATS = ("youtube", "x", "instagram")

# 오늘 이미 적은 사용자(서버 메모리). 날마다 첫 요청에서만 DB에 씁니다.
_touched: set = set()
_touched_day = ""
_lock = threading.Lock()


def today() -> str:
    return time.strftime("%Y-%m-%d")   # 서버 PC 시간대(일별 집계도 같은 기준)


def touch(db, uid: str):
    """로그인한 사용자의 오늘 활동을 한 번 적습니다(같은 날 두 번째부터는 아무것도 하지 않음)."""
    global _touched_day
    d = today()
    with _lock:
        if d != _touched_day:
            _touched.clear()
            _touched_day = d
        if uid in _touched:
            return
        _touched.add(uid)
    db.execute("INSERT OR IGNORE INTO user_days(day, user_id) VALUES (?, ?)", (d, uid))


def add_view(db, uid: str, item_id: str) -> bool:
    """글 조회 하나(있는 글만). 이미 연 글이면 그대로."""
    return db.execute("""INSERT OR IGNORE INTO item_views(item_id, user_id, at)
                         SELECT id, ?, ? FROM items WHERE id = ?""", (uid, int(time.time() * 1000), item_id)).rowcount > 0


def _plat_of_url(url: str) -> str:
    if "youtube.com" in url:
        return "youtube"
    if "instagram.com" in url:
        return "instagram"
    if "x.com" in url or "twitter.com" in url:
        return "x"
    return ""


def dashboard(db, stale_ms: int, last_auto: int) -> dict:
    n = lambda q, *a: db.execute(q, a).fetchone()[0]  # noqa: E731
    now = int(time.time() * 1000)
    t = date.today()
    days = [(t - timedelta(days=DAYS - 1 - i)).isoformat() for i in range(DAYS)]
    first = days[0]
    users = n("SELECT COUNT(*) FROM users WHERE id != ?", GHOST_ID)

    # 날짜별: 활성 · 가입 · 조회(시각은 밀리초라 서버 시간대로 날짜를 냅니다)
    active = dict(db.execute("SELECT day, COUNT(*) FROM user_days WHERE day >= ? GROUP BY day", (first,)).fetchall())
    signups = dict(db.execute("""SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS d, COUNT(*) FROM users
                                 WHERE id != ? AND d >= ? GROUP BY d""", (GHOST_ID, first)).fetchall())
    views = dict(db.execute("""SELECT date(at / 1000, 'unixepoch', 'localtime') AS d, COUNT(*) FROM item_views
                               WHERE d >= ? GROUP BY d""", (first,)).fetchall())
    daily = [{"day": d, "active": active.get(d, 0), "signups": signups.get(d, 0), "views": views.get(d, 0)} for d in days]

    # 추적 계정: 계정마다 추적하는 사용자 수(한 사용자 안에서 같은 계정은 한 번)
    from collector.runner import page_urls
    trackers, info, live_urls = {}, {}, set()
    for raw, raw_set in db.execute("SELECT s.tracked, s.settings FROM user_state s JOIN users u ON u.id = s.user_id WHERE u.id != ?", (GHOST_ID,)):
        try:
            tracked = json.loads(raw or "[]")
            settings = json.loads(raw_set or "{}")
        except ValueError:
            continue
        mine = set()
        for a in tracked:
            tid = a.get("id") if isinstance(a, dict) else None
            if not isinstance(tid, str) or tid in NOTICE_IDS or tid in mine:
                continue
            if a.get("hidden") is not True and settings.get(a.get("platform")) is not False:
                live_urls.update(page_urls(a))
            mine.add(tid)
            trackers[tid] = trackers.get(tid, 0) + 1
            cur = info.setdefault(tid, {"platform": a.get("platform") or "", "handle": "", "channelId": ""})
            cur["handle"] = cur["handle"] or a.get("handle") or ""
            cur["channelId"] = cur["channelId"] or a.get("channelId") or ""
    by_plat = {p: 0 for p in PLATS}
    for tid in trackers:
        p = info[tid]["platform"]
        if p in by_plat:
            by_plat[p] += 1
    top = sorted(trackers.items(), key=lambda x: (-x[1], x[0]))[:10]
    follows = [{"id": tid, **info[tid], "users": k, "ratio": k / users if users else 0} for tid, k in top]

    # 많이 조회된 글
    top_views = [dict(r) for r in db.execute(
        """SELECT i.id, i.source, i.url, i.title, i.author, i.published_at AS published, COUNT(*) AS views, MAX(v.at) AS last
           FROM item_views v JOIN items i ON i.id = v.item_id GROUP BY v.item_id ORDER BY views DESC, last DESC LIMIT 10""")]

    # 수집기: 페이지마다 마지막 결과(page_log)를 매체별로
    coll = {p: {"pages": 0, "ok": 0, "error": 0, "stale": 0} for p in PLATS}
    errors = []
    for r in db.execute("SELECT url, at, error, ok_at FROM page_log"):
        p = _plat_of_url(r["url"])
        if p not in coll or r["url"] not in live_urls:
            continue
        c = coll[p]
        c["pages"] += 1
        if r["error"]:
            c["error"] += 1
            errors.append({"url": r["url"], "error": r["error"], "at": r["at"], "okAt": r["ok_at"]})
        elif now - (r["ok_at"] or 0) > stale_ms:
            c["stale"] += 1
        else:
            c["ok"] += 1
    for p, c in coll.items():   # 아직 한 번도 모으지 않은 페이지
        c["never"] = sum(1 for u in live_urls if _plat_of_url(u) == p) - c["pages"]
        c["pages"] += c["never"]
    errors.sort(key=lambda e: -e["at"])

    totals = {
        "users": users,
        "activeToday": active.get(days[-1], 0),
        "active7": n("SELECT COUNT(DISTINCT user_id) FROM user_days WHERE day >= ?", days[-7]),
        "accounts": len(trackers),
        "items": n("SELECT COUNT(*) FROM items"),
        "views": n("SELECT COUNT(*) FROM item_views"),
        "viewedItems": n("SELECT COUNT(DISTINCT item_id) FROM item_views"),
        "reports": n("SELECT COUNT(*) FROM (SELECT 1 FROM cm_reports GROUP BY post_id, comment_id)"),
    }
    return {"today": days[-1], "totals": totals, "daily": daily, "follows": follows, "byPlat": by_plat,
            "views": top_views, "collector": coll, "errors": errors[:5], "lastAuto": last_auto}
