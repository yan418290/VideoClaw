import asyncio
import os
import sys
import logging
from contextlib import asynccontextmanager

from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from config import settings
from api.logging_config import setup_concurrent_logging

setup_concurrent_logging()

logger = logging.getLogger(__name__)

from license import APP_VERSION, PRODUCT_CODE, SERVER_URL
from license.service import get_license_service
from license.routes import router as license_router

from api.routers import (
    files_router,
    health_router,
    sandbox_router,
    sessions_router,
    stages_router,
    workflow_router,
    pipelines_router,
    configuration_router,
    assets_router,
    cost_router,
    image_text_router,
    doubao_free_router,
)


def _restore_pipeline_tasks() -> None:
    """服务重启后恢复任务队列：排队中的任务重新入队，运行中的任务标记为中断。"""
    from pipelines.queue import task_queue
    from pipelines.runner import PIPELINE_REGISTRY, run_pipeline_task
    from pipelines.storage import list_tasks, mark_failed

    records = list_tasks(limit=500)
    pending = []
    for record in records:
        status = record.get("status")
        task_id = record.get("task_id")
        if not task_id:
            continue
        if status == "running":
            try:
                mark_failed(task_id, "服务重启，任务已中断")
            except Exception:
                logger.warning("Failed to mark interrupted task: %s", task_id, exc_info=True)
        elif status == "pending":
            pending.append(record)

    pending.sort(key=lambda item: item.get("created_at", ""))
    for record in pending:
        task_id = record["task_id"]
        pipeline = record.get("pipeline")
        if pipeline not in PIPELINE_REGISTRY:
            try:
                mark_failed(task_id, f"未知 pipeline：{pipeline}")
            except Exception:
                pass
            continue
        params = record.get("input") or {}
        task_queue.start(task_id, lambda tid=task_id, p=pipeline, pr=params: run_pipeline_task(tid, p, pr), None, "video")
        logger.info("Restored queued task: task_id=%s pipeline=%s", task_id, pipeline)
    if pending:
        logger.info("Restored %d queued task(s)", len(pending))


async def _autostart_doubao_free() -> None:
    """按配置在后台拉起豆包免费版逆向服务；失败只记日志，不阻塞主服务启动。"""
    try:
        from config import Config
        from doubao_free.manager import get_manager

        block = (Config.CONFIG or {}).get("doubao_free") or {}
        if not block.get("enabled") or not block.get("auto_start"):
            return
        state = await get_manager().start()
        if state.get("running"):
            logger.info("Doubao free service ready at %s", state.get("base_url"))
        else:
            logger.warning("Doubao free service not running: %s", state.get("last_error"))
    except asyncio.CancelledError:
        raise
    except Exception:
        logger.warning("Failed to auto-start doubao free service", exc_info=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting 黑虎AI创作台 API")
    logger.info("Code directory mounted at /code: %s", settings.CODE_DIR)
    # ── 软件授权（整体授权 · 严格在线）：启动即校验并开始心跳保活 ──
    _license_service = get_license_service()
    _license_service.configure(
        {"server_url": SERVER_URL, "product_code": PRODUCT_CODE, "heartbeat_interval": 300},
        software_version=APP_VERSION,
    )
    _license_service.verify_local()
    if _license_service.unlocked():
        _license_service.check_online()
    _license_service.start_heartbeat()
    _restore_pipeline_tasks()
    autostart = asyncio.create_task(_autostart_doubao_free())
    try:
        yield
    finally:
        autostart.cancel()
        try:
            from doubao_free.manager import shutdown as doubao_free_shutdown

            await doubao_free_shutdown()
        except Exception:
            logger.warning("Failed to stop doubao free service", exc_info=True)
    logger.info("黑虎AI创作台 API shutdown complete")


app = FastAPI(title="黑虎AI创作台", version="2.0.0", lifespan=lifespan)

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "[::1]"}


def _is_allowed_origin(origin):
    """仅放行本机来源，阻断恶意网页对 localhost 的 drive-by 攻击。"""
    if not origin:
        # 非浏览器客户端（curl / 服务端转发）通常不携带 Origin，放行
        return True
    try:
        hostname = urlparse(origin).hostname or ""
        return hostname in _LOCAL_HOSTS
    except ValueError:
        return False


app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
logger.info("CORS restricted to localhost origins")


@app.middleware("http")
async def enforce_local_origin(request: Request, call_next):
    if not _is_allowed_origin(request.headers.get("origin")):
        return JSONResponse(status_code=403, content={"detail": "跨域来源不被允许"})
    return await call_next(request)


# 授权门禁放行前缀：激活与基础健康检查必须始终可达
_LICENSE_PUBLIC_PREFIXES = ("/api/license", "/api/health")


@app.middleware("http")
async def enforce_license(request: Request, call_next):
    """整体授权门禁（严格在线）：心跳失败即锁定全部业务 API。

    激活入口 /api/license/* 与健康检查 /api/health 始终放行；未解锁时其余
    /api/* 一律 403，用户打开 /license 页完成激活后自动恢复。
    """
    path = request.url.path
    if path.startswith("/api/") and not any(
        path == p or path.startswith(p + "/") for p in _LICENSE_PUBLIC_PREFIXES
    ):
        service = get_license_service()
        if not service.unlocked():
            return JSONResponse(
                status_code=403,
                content={"detail": service.reason_message(), "license": service.public_state()},
            )
    return await call_next(request)


os.makedirs(settings.CODE_DIR, exist_ok=True)
# 只暴露产物子目录：完整挂载 CODE_DIR 会让 /code/data/tasks/*.json、
# /code/data/sessions/*.json 等内部状态文件被任意下载。
_result_dir = os.path.join(settings.CODE_DIR, "result")
_assets_dir = os.path.join(settings.CODE_DIR, "assets")
os.makedirs(_result_dir, exist_ok=True)
os.makedirs(_assets_dir, exist_ok=True)
app.mount("/code/result", StaticFiles(directory=_result_dir), name="code_result")
app.mount("/code/assets", StaticFiles(directory=_assets_dir), name="code_assets")

app.include_router(health_router)
app.include_router(license_router)
app.include_router(files_router)
app.include_router(workflow_router)
app.include_router(sessions_router)
app.include_router(stages_router)
app.include_router(sandbox_router)
app.include_router(pipelines_router)
app.include_router(configuration_router)
app.include_router(assets_router)
app.include_router(cost_router)
app.include_router(image_text_router)
app.include_router(doubao_free_router)
logger.info("API routers registered")


@app.get("/")
async def root():
    return {"service": "黑虎AI创作台", "version": "2.0.0", "health": "/api/health"}
