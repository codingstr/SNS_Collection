"""SNS 모아보기 서버 진입점 (start.bat으로 실행)"""
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

import admin
import api_call
import auth
import community
import sync
import thumbs
from collector import collector
from db import init_db

PORT = 8080
BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR.parent / "sns-web"

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(message)s", datefmt="%H:%M:%S")


@asynccontextmanager
async def lifespan(_app):
    # 서버가 실제로 켜질 때 한 번만 시작
    init_db()
    collector.start()   # 수집 스레드
    thumbs.start()      # 인스타 썸네일 보관 스레드
    yield


app = FastAPI(title="SNS Collector", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1000)  # ngrok 데이터 절약


@app.middleware("http")
async def html_no_cache(request, call_next):
    """index.html은 매번 새로 확인하게 (예전 뼈대 + 새 JS 조합 방지)"""
    res = await call_next(request)
    path = request.url.path
    if not path.startswith("/api/") and (path.endswith("/") or path.endswith(".html")):
        res.headers["Cache-Control"] = "no-cache"
    return res


@app.get("/api/health")
def health():
    return {"ok": True}


app.include_router(auth.router)
app.include_router(api_call.router)
app.include_router(sync.router)
app.include_router(admin.router)
app.include_router(community.router)
app.include_router(thumbs.router)


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return RedirectResponse("/favicon.svg", status_code=301)


# "/" 전체를 잡으므로 API보다 아래에
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")


if __name__ == "__main__":
    import uvicorn

    if not WEB_DIR.is_dir():
        raise SystemExit(f"웹 화면 폴더를 찾을 수 없습니다: {WEB_DIR}")
    print(f"서버 시작: http://localhost:{PORT}  (끄려면 Ctrl+C)")
    uvicorn.run(app, host="127.0.0.1", port=PORT)
