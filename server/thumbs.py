"""인스타 썸네일 보관

인스타 CDN 주소는 며칠 뒤 만료되므로, 살아 있을 때 받아 줄여서 thumbs 표에 저장하고 /api/thumb/{id}로 보여 줌.
"""
import io
import logging
import queue
import re
import threading
import time
import urllib.request
from urllib.parse import urlsplit

from fastapi import APIRouter
from fastapi.responses import Response

from db import get_db

log = logging.getLogger("thumbs")
router = APIRouter()

THUMB_PATH = "/api/thumb/"
ID_OK = re.compile(r"^ig:[\w-]{5,60}$")
HOST_OK = re.compile(r"(^|\.)(cdninstagram\.com|fbcdn\.net)$")
OE = re.compile(r"[?&]oe=([0-9A-Fa-f]{6,10})(?:&|$)")
WIDTH = 520           # 카드 폭의 2배
MAX_HEIGHT = 1040
QUALITY = 75
MAX_BYTES = 12 << 20
GAP_S = 0.4           # 한 장 받고 쉬는 시간
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

_q: "queue.Queue[str]" = queue.Queue()
_pending: set = set()   # 큐에 들어 있는 글 ID
_failed: dict = {}      # 글 ID -> 실패한 주소 (새 주소가 오면 재시도)
_lock = threading.Lock()
_started = False


def expiry(url: str):
    """주소의 만료 시각(초), 없으면 None"""
    m = OE.search(url or "")
    return int(m.group(1), 16) if m else None


def expired(url: str, margin: int = 0) -> bool:
    """만료됐는지 (margin초 여유)"""
    e = expiry(url)
    return e is not None and e <= time.time() + margin


def shown(item_id: str, thumb: str, stored) -> str:
    """화면에 보낼 썸네일 주소 (보관본 > 원래 주소, 만료면 빈칸)"""
    if stored:
        return THUMB_PATH + item_id
    return "" if expired(thumb) else thumb


# 글 목록 SQL용: 보관한 그림이 있는지
STORED_COL = "EXISTS(SELECT 1 FROM thumbs t WHERE t.id = i.id) AS stored"


def _wanted(item_id: str, url: str) -> bool:
    """받을 대상인지 (인스타 CDN, 안 만료, 실패 안 한 주소)"""
    if not ID_OK.match(item_id or "") or not url.startswith("https://") or expired(url, 60):
        return False
    if not HOST_OK.search(urlsplit(url).hostname or ""):
        return False
    return _failed.get(item_id) != url


def want(items) -> None:
    """인스타 글 썸네일을 받기 큐에 넣음"""
    if not _started:
        return
    with _lock:
        for it in items:
            if it.get("source") == "instagram" and it["id"] not in _pending and _wanted(it["id"], it.get("thumb") or ""):
                _pending.add(it["id"])
                _q.put(it["id"])


def _shrink(data: bytes) -> bytes:
    """JPEG로 줄이기"""
    from PIL import Image, ImageOps
    with Image.open(io.BytesIO(data)) as im:
        im.draft("RGB", (WIDTH * 2, MAX_HEIGHT * 2))
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((WIDTH, MAX_HEIGHT), Image.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=QUALITY, optimize=True, progressive=True)
        return out.getvalue()


def _fetch(url: str) -> bytes:
    """원본 그림 받기"""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "image/avif,image/webp,image/*,*/*;q=0.8"})
    with urllib.request.urlopen(req, timeout=20) as r:
        if not (r.headers.get("Content-Type") or "").startswith("image/"):
            raise ValueError("그림이 아님: " + (r.headers.get("Content-Type") or "?"))
        data = r.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("너무 큼")
    return data


def _one(item_id: str) -> None:
    """한 장 받아서 저장"""
    with get_db() as db:
        r = db.execute("SELECT thumb, EXISTS(SELECT 1 FROM thumbs WHERE id = ?) AS stored FROM items WHERE id = ?", (item_id, item_id)).fetchone()
    if not r or r["stored"] or not _wanted(item_id, r["thumb"]):
        return
    url = r["thumb"]
    try:
        small = _shrink(_fetch(url))
    except Exception as e:
        _failed[item_id] = url
        log.info("썸네일 받기 실패 %s: %s", item_id, e)
        return
    now = int(time.time() * 1000)
    with get_db() as db:
        if not db.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone():
            return
        db.execute("INSERT OR REPLACE INTO thumbs(id, data, at) VALUES (?, ?, ?)", (item_id, small, now))
        db.execute("UPDATE items SET updated_at = ? WHERE id = ?", (now, item_id))   # 화면이 목록을 다시 받게
    _failed.pop(item_id, None)


def _work() -> None:
    """작업 스레드 루프"""
    while True:
        item_id = _q.get()
        try:
            _one(item_id)
        except Exception:
            log.exception("썸네일 처리 오류: %s", item_id)
        finally:
            with _lock:
                _pending.discard(item_id)
        time.sleep(GAP_S)


def start() -> None:
    """작업 스레드 시작 + 아직 안 받은 썸네일 큐에 넣기"""
    global _started
    if _started:
        return
    try:
        import PIL  # noqa: F401
    except ImportError:
        log.warning("Pillow가 없어 인스타그램 썸네일을 보관하지 않습니다. setup.bat을 다시 실행하세요.")
        return
    _started = True
    threading.Thread(target=_work, name="thumbs", daemon=True).start()
    with get_db() as db:
        rows = db.execute("""SELECT id, source, thumb FROM items WHERE source = 'instagram' AND thumb != ''
                             AND id NOT IN (SELECT id FROM thumbs) ORDER BY collected_at DESC""").fetchall()
    want([dict(r) for r in rows])
    if not _q.empty():
        log.info("인스타그램 썸네일 %d장을 받습니다.", _q.qsize())


@router.get("/api/thumb/{item_id}")
def thumb(item_id: str):
    """보관한 썸네일 (로그인 불필요)"""
    if not ID_OK.match(item_id):
        return Response(status_code=404)
    with get_db() as db:
        r = db.execute("SELECT data FROM thumbs WHERE id = ?", (item_id,)).fetchone()
    if not r:
        return Response(status_code=404)
    return Response(content=bytes(r["data"]), media_type="image/jpeg",
                    headers={"Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})
