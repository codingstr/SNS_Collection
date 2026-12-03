"""관리 탭 대시보드 통계 (활동한 날 user_days, 글 조회 item_views, 탈퇴한 사용자 가입일 gone_users)"""
import json
import threading
import time
from datetime import date, timedelta

from db import GHOST_ID
from notice import NOTICE_IDS

DAYS = 30
PLATS = ("youtube", "x", "instagram")

# 오늘 이미 기록한 사용자 (메모리)
_touched: set = set()
_touched_day = ""
_lock = threading.Lock()


def today() -> str:
    """오늘 날짜 (서버 PC 시간대)"""
    return time.strftime("%Y-%m-%d")


def touch(db, uid: str):
    """오늘 활동 기록 (하루 한 번만)"""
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


def forget(uid: str):
    """탈퇴한 아이디를 오늘 기록에서 뺌 (같은 날 다시 가입하면 새로 기록)"""
    with _lock:
        _touched.discard(uid)


def add_view(db, uid: str, item_id: str) -> bool:
    """글 조회 기록 (한 사람당 한 번)"""
    return db.execute("""INSERT OR IGNORE INTO item_views(item_id, user_id, at)
                         SELECT id, ?, ? FROM items WHERE id = ?""", (uid, int(time.time() * 1000), item_id)).rowcount > 0


def _plat_of_url(url: str) -> str:
    """페이지 주소 → 매체"""
    if "youtube.com" in url:
        return "youtube"
    if "instagram.com" in url:
        return "instagram"
    if "x.com" in url or "twitter.com" in url:
        return "x"
    return ""


def dashboard(db, stale_ms: int, last_auto: int) -> dict:
    """대시보드 데이터 전체"""
    n = lambda q, *a: db.execute(q, a).fetchone()[0]  # noqa: E731
    now = int(time.time() * 1000)
    t = date.today()
    days = [(t - timedelta(days=DAYS - 1 - i)).isoformat() for i in range(DAYS)]
    first = days[0]
    users = n("SELECT COUNT(*) FROM users WHERE id != ?", GHOST_ID)

    # 날짜별 활성 · 가입 · 조회
    active = dict(db.execute("SELECT day, COUNT(*) FROM user_days WHERE day >= ? GROUP BY day", (first,)).fetchall())
    # 가입: 지금 사용자 + 탈퇴한 사용자(gone_users)의 가입일
    signups = dict(db.execute("""SELECT d, COUNT(*) FROM (
                                     SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS d FROM users WHERE id != ?
                                     UNION ALL SELECT date(created_at / 1000, 'unixepoch', 'localtime') FROM gone_users)
                                 WHERE d >= ? GROUP BY d""", (GHOST_ID, first)).fetchall())
    views = dict(db.execute("""SELECT date(at / 1000, 'unixepoch', 'localtime') AS d, COUNT(*) FROM item_views
                               WHERE d >= ? GROUP BY d""", (first,)).fetchall())
    daily = [{"day": d, "active": active.get(d, 0), "signups": signups.get(d, 0), "views": views.get(d, 0)} for d in days]

    # 많이 추적되는 계정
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

    # 수집 상태 (page_log)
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
    for p, c in coll.items():   # 아직 한 번도 안 모은 페이지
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
