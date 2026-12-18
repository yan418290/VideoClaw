"""图文创作 API（后端移植自 RedInk 主链路）。

路由前缀 /api/image-text，覆盖：
    风格列表 / 大纲（含页数治理）/ 逐页出图 SSE / 单页重试 / 失败批量重试 /
    重新生成 / 文案生成 / 图片静态服务（含缩略图）/ 历史记录增删改查与 zip 下载

SSE 事件约定（与 RedInk 对齐，每帧同时输出 `event:` 与 `data:` 行，
`data` 里额外冗余一个 `type` 字段，值与 event 名相同）：
    progress      单页开始    {type,index,status:"generating",current,total,phase}
    complete      单页成功    {type,index,status:"done",image_url,filename,phase,cached?}
    error         单页失败    {type,index,status:"error",message,error,retryable,phase}
    finish        整任务结束  {type,success,task_id,images[],total,completed,failed,failed_indices,record_id,cost}
    retry_start   批量重试开始 {type,total,message}
    retry_finish  批量重试结束 {type,success,total,completed,failed}
    fatal         路由级致命错 {type,error,task_id?}
"""
from __future__ import annotations

import base64
import io
import json
import logging
import os
import re
import time
import zipfile
from typing import Any, AsyncIterator, Dict, Iterator, List, Optional
from urllib.parse import quote as _url_quote

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from agents.image_text import history_store
from agents.image_text.config_bridge import build_image_config, build_text_config
from agents.image_text.content_service import get_content_service
from agents.image_text.history_store import HISTORY_DIR, RecordStatus, task_dir
from agents.image_text.image_service import get_image_service, request_cancel
from agents.image_text.outline_service import OutlineService
from agents.image_text.style_prompts import DEFAULT_STYLE_PROMPTS
from core.cost_tracker import cost_scope
from config import settings

router = APIRouter(prefix="/api/image-text", tags=["ImageText"])
logger = logging.getLogger(__name__)

_SAFE_SEGMENT = re.compile(r"[^0-9A-Za-z_.\-]|^\.\.?$")

_VALID_STATUS = (
    RecordStatus.DRAFT,
    RecordStatus.GENERATING,
    RecordStatus.PARTIAL,
    RecordStatus.COMPLETED,
    RecordStatus.ERROR,
)


def _sanitize_title(title: Any) -> str:
    """RedInk `_sanitize_filename`：只留字母数字（中文算 alnum）、空格、连字符、下划线。"""
    safe = "".join(c for c in str(title or "") if c.isalnum() or c in (" ", "-", "_")).strip()
    return safe or "images"


def _attachment(name: str) -> str:
    """带 RFC 5987 的 Content-Disposition。

    Starlette 的响应头按 latin-1 编码，中文标题直接写进 `filename="…"` 会抛
    UnicodeEncodeError（Flask 的 send_file 会自动处理，这里显式兼容）。
    """
    fallback = (name.encode("ascii", "ignore").decode("ascii").strip() or "image_text.zip").replace('"', "'")
    return f'attachment; filename="{fallback}"; filename*=UTF-8\'\'{_url_quote(name, safe="")}'


def _safe_segment(value: str, label: str) -> str:
    text = str(value or "").strip()
    if not text or _SAFE_SEGMENT.search(text) or len(text) > 160:
        raise HTTPException(status_code=400, detail=f"非法的{label}")
    return text


def _safe_filename(value: str) -> str:
    name = os.path.basename(str(value or "").replace("\\", "/"))
    if not name or _SAFE_SEGMENT.search(name):
        raise HTTPException(status_code=400, detail="非法的文件名")
    return name


def _sse(payload: Dict[str, Any]) -> str:
    """把 RedInk 形态的 {"event","data"} 编成一帧标准 SSE。

    同时输出 `event:` 行与 `data:` 行；`data` 内保留 `type` 字段，
    便于只读 data 的旧前端继续工作。
    """
    data = dict(payload.get("data") or {})
    event = str(payload.get("event") or data.get("type") or "message")
    data["type"] = event
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _fatal(message: str, task_id: str = "") -> str:
    return _sse({"event": "fatal", "data": {"error": message, "task_id": task_id}})


_SSE_END = object()


async def _bridge_sync_events(iterator: Iterator[Dict[str, Any]]) -> AsyncIterator[Dict[str, Any]]:
    """把 service 的同步 SSE 生成器桥接成异步生成器，逐帧推进而不阻塞事件循环。

    cost_scope 依赖 ContextVar，而 StreamingResponse 驱动同步生成器时是逐帧丢进
    线程池的：`with` 的进入与退出会落在两个不同的 Context 里（reset 报
    "was created in a different Context"），且线程池里的 AI 调用看不到作用域，
    费用被丢弃。改成异步生成器后作用域在事件循环的同一 Context 中进出，
    只有「推进一步」被放进线程池。
    """
    while True:
        payload = await run_in_threadpool(next, iterator, _SSE_END)
        if payload is _SSE_END:
            return
        yield payload


def _resolve_image_url(task_id: str, filename: str) -> str:
    return f"/api/image-text/images/{task_id}/{filename}"


def _enrich_complete(task_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """给单页 complete 事件补 filename / page_type，方便前端直接渲染。"""
    if payload.get("event") != "complete":
        return payload
    data = payload.setdefault("data", {})
    if not data.get("filename") and data.get("image_url"):
        data["filename"] = str(data["image_url"]).rstrip("/").rsplit("/", 1)[-1]
    return payload


def _merge_cost(previous: Any, current: Dict[str, Any]) -> Dict[str, Any]:
    """把本次作用域的费用并入记录已有费用。

    一条作品会跨多次请求（大纲 / 出图 / 文案 / 重绘），每个 cost_scope 只统计
    自己这一次，直接写回会把前面的花费覆盖掉，所以这里按 items 求并集重算总额。
    """
    prev_items = (previous or {}).get("items") if isinstance(previous, dict) else None
    items = list(prev_items or []) + list(current.get("items") or [])

    def _amount(item: Any) -> float:
        try:
            return float(item.get("amount_cny") or 0.0)
        except (AttributeError, TypeError, ValueError):
            return 0.0

    breakdown = {"llm_cny": 0.0, "image_cny": 0.0, "video_cny": 0.0}
    for item in items:
        key = f"{(item or {}).get('kind')}_cny"
        breakdown[key if key in breakdown else "llm_cny"] += _amount(item)
    return {
        "total_cny": round(sum(_amount(i) for i in items), 6),
        "currency": current.get("currency") or "CNY",
        "breakdown": {k: round(v, 6) for k, v in breakdown.items()},
        "items": items,
    }


def _persist_cost(record_id: str, scope: Any) -> Dict[str, Any]:
    """把 cost_scope 本次累计的费用并入历史记录（无内容时返回空 dict）。"""
    summary = scope.summary() if scope is not None else None
    if not summary or not summary.get("items"):
        return {}
    merged = summary
    try:
        previous = (history_store.get_record(record_id, sync_images=False) or {}).get("cost")
        merged = _merge_cost(previous, summary)
        history_store.update_record(record_id, extra={"cost": merged})
    except Exception as exc:  # 费用统计失败不能影响主流程
        logger.warning("写入图文费用统计失败: %s", exc)
    return merged


def _enrich_finish(
    payload: Dict[str, Any],
    record_id: str,
    started: float,
    scope: Any = None,
) -> Dict[str, Any]:
    """整任务终止事件（finish / retry_finish）补 record_id、耗时与费用统计。"""
    if payload.get("event") not in ("finish", "retry_finish"):
        return payload
    data = payload.setdefault("data", {})
    data.setdefault("record_id", record_id)
    data.setdefault("duration", round(time.time() - started, 2))
    cost = _persist_cost(record_id, scope)
    if cost:
        data["cost"] = cost
    return payload


# ── 请求模型（同时兼容前端 camelCase 与 RedInk snake_case）──────────────────────
def _parse_base64_images(images_base64: List[str]) -> List[bytes]:
    """解析 base64 图片列表（兼容 data URL 前缀），移植自 RedInk image_routes。"""
    images: List[bytes] = []
    for img_b64 in images_base64 or []:
        text = str(img_b64 or "").strip()
        if not text:
            continue
        if "," in text and text.lower().startswith("data:"):
            text = text.split(",", 1)[1]
        try:
            images.append(base64.b64decode(text))
        except Exception as exc:  # noqa: BLE001
            logger.warning("跳过无法解码的参考图: %s", exc)
    return images


class OutlineReq(BaseModel):
    topic: str = Field(default="", description="主题")
    page_count: Optional[int] = Field(default=None, ge=1, le=20, description="期望页数")
    pageCount: Optional[int] = Field(default=None, ge=1, le=20)
    style: str = "minimal"
    platform: str = "douyin"
    has_images: bool = False
    hasImages: Optional[bool] = None
    images: List[str] = Field(default_factory=list, description="参考图 base64 / data URL")
    save_history: bool = True
    saveHistory: Optional[bool] = None

    @property
    def resolved_page_count(self) -> int:
        """RedInk 语义：缺省或越界回落到 3 页。"""
        raw = self.page_count if self.page_count is not None else self.pageCount
        if raw is None:
            return 3
        try:
            value = int(raw)
        except (TypeError, ValueError):
            return 3
        return value if 1 <= value <= 15 else 3

    @property
    def resolved_images(self) -> List[bytes]:
        return _parse_base64_images(self.images)

    @property
    def resolved_save_history(self) -> bool:
        return self.save_history if self.saveHistory is None else bool(self.saveHistory)


class GeneratePage(BaseModel):
    index: int = 0
    type: str = ""
    content: Any = ""

    model_config = {"extra": "allow"}


class GenerateReq(BaseModel):
    topic: str = ""
    user_topic: str = ""
    userTopic: Optional[str] = None
    full_outline: str = ""
    fullOutline: Optional[str] = None
    style: str = "minimal"
    platform: str = "douyin"
    pages: List[GeneratePage] = Field(default_factory=list)
    images: List[str] = Field(default_factory=list, description="参考图 base64")
    task_id: Optional[str] = None
    taskId: Optional[str] = None
    record_id: Optional[str] = None
    recordId: Optional[str] = None

    @property
    def resolved_task_id(self) -> Optional[str]:
        return self.task_id or self.taskId

    @property
    def resolved_record_id(self) -> Optional[str]:
        return self.record_id or self.recordId

    @property
    def resolved_user_topic(self) -> str:
        return self.user_topic or self.userTopic or self.topic

    @property
    def resolved_full_outline(self) -> str:
        return self.full_outline or self.fullOutline or ""


class RetryReq(BaseModel):
    task_id: str = ""
    taskId: Optional[str] = None
    page: Optional[GeneratePage] = None
    index: Optional[int] = None
    use_reference: bool = True
    useReference: Optional[bool] = None
    full_outline: str = ""
    fullOutline: Optional[str] = None
    user_topic: str = ""
    userTopic: Optional[str] = None
    record_id: Optional[str] = None
    recordId: Optional[str] = None

    @property
    def resolved_task_id(self) -> str:
        return self.task_id or self.taskId or ""

    @property
    def resolved_use_reference(self) -> bool:
        return self.use_reference if self.useReference is None else bool(self.useReference)

    @property
    def resolved_full_outline(self) -> str:
        return self.full_outline or self.fullOutline or ""

    @property
    def resolved_user_topic(self) -> str:
        return self.user_topic or self.userTopic or ""

    @property
    def resolved_record_id(self) -> Optional[str]:
        return self.record_id or self.recordId


class RetryFailedReq(BaseModel):
    task_id: str = ""
    taskId: Optional[str] = None
    pages: List[GeneratePage] = Field(default_factory=list, description="要重试的页面（RedInk 由前端传入失败页）")
    record_id: Optional[str] = None
    recordId: Optional[str] = None

    @property
    def resolved_task_id(self) -> str:
        return self.task_id or self.taskId or ""

    @property
    def resolved_record_id(self) -> Optional[str]:
        return self.record_id or self.recordId


class RegenerateReq(BaseModel):
    task_id: str = ""
    taskId: Optional[str] = None
    page: Dict[str, Any] = Field(default_factory=dict)
    use_reference: bool = True
    useReference: Optional[bool] = None
    full_outline: str = ""
    fullOutline: Optional[str] = None
    platform: str = "douyin"
    user_topic: str = ""
    userTopic: Optional[str] = None
    record_id: Optional[str] = None
    recordId: Optional[str] = None

    @property
    def resolved_task_id(self) -> str:
        return self.task_id or self.taskId or ""

    @property
    def resolved_use_reference(self) -> bool:
        return self.use_reference if self.useReference is None else bool(self.useReference)

    @property
    def resolved_full_outline(self) -> str:
        return self.full_outline or self.fullOutline or ""

    @property
    def resolved_user_topic(self) -> str:
        return self.user_topic or self.userTopic or ""

    @property
    def resolved_record_id(self) -> Optional[str]:
        return self.record_id or self.recordId


class ContentReq(BaseModel):
    topic: str = ""
    outline: str = ""
    platform: str = "douyin"
    length: Optional[str] = Field(default=None, description="short / medium / long，留空用配置默认")
    record_id: Optional[str] = None
    recordId: Optional[str] = None
    save: bool = Field(default=True, description="是否写回历史记录")

    @property
    def resolved_record_id(self) -> Optional[str]:
        return self.record_id or self.recordId


class HistoryUpdateReq(BaseModel):
    title: Optional[str] = None
    outline: Optional[Dict[str, Any]] = None
    images: Optional[Dict[str, Any]] = None
    content: Optional[Dict[str, Any]] = None
    status: Optional[str] = None
    thumbnail: Optional[str] = None
    extra: Optional[Dict[str, Any]] = None


# ── 风格 ────────────────────────────────────────────────────────────────────
@router.get("/styles")
async def list_styles() -> Dict[str, Any]:
    return {
        "styles": [
            {"id": s["id"], "name": s["name"], "description": s.get("description", ""), "cover": s.get("cover")}
            for s in DEFAULT_STYLE_PROMPTS.values()
        ]
    }


# ── 模型配置（保留原接口，改由 config_bridge 提供）────────────────────────────
@router.get("/model")
async def get_model() -> Dict[str, Any]:
    text = build_text_config()
    image = build_image_config()
    return {
        "text_model": text.get("model", ""),
        "image_model": image.get("model", ""),
        "text_provider": text.get("type", ""),
        "image_provider": image.get("type", ""),
        "api_key_configured": bool(text.get("api_key")) and bool(image.get("api_key")),
    }


# ── 大纲（页数硬对齐治理 + 建 draft 记录）─────────────────────────────────────
@router.post("/outline")
async def create_outline(req: OutlineReq) -> JSONResponse:
    if not req.topic.strip():
        raise HTTPException(status_code=400, detail="请输入主题")

    reference_images = req.resolved_images
    with cost_scope("image_text:outline") as outline_scope:
        service = OutlineService()
        result = service.generate_outline(
            topic=req.topic.strip(),
            images=reference_images or None,
            page_count=req.resolved_page_count,
            style_id=req.style,
            platform=req.platform,
        )
    outline_cost = outline_scope.summary() if outline_scope else {}

    if not result.get("success"):
        raise HTTPException(status_code=502, detail=result.get("error") or "大纲生成失败")

    pages = result.get("pages") or []
    record_id = ""
    # RedInk 对齐：大纲成功即建 draft 历史记录，后续出图复用同一个 record_id
    if req.resolved_save_history:
        try:
            with cost_scope("image_text:history"):
                record_id = history_store.create_record(
                    topic=req.topic.strip(),
                    outline={"raw": result.get("outline") or "", "pages": pages},
                    content={},
                    extra={
                        "platform": req.platform,
                        "style": req.style,
                        "user_topic": req.topic.strip(),
                        "page_count": result.get("page_count") or len(pages),
                        "cost": outline_cost or None,
                    },
                )
        except Exception as exc:  # 建档失败不能影响大纲返回
            logger.warning("创建图文历史草稿记录失败: %s", exc)

    return JSONResponse(
        {
            "success": True,
            "outline": result.get("outline", ""),
            "pages": pages,
            "has_images": result.get("has_images", False),
            "requested_page_count": result.get("requested_page_count"),
            "page_count": result.get("page_count", len(pages)),
            "count_warning": result.get("count_warning"),
            "record_id": record_id,
        }
    )


# ── 逐页出图（SSE，增量落盘）───────────────────────────────────────────────────
@router.post("/generate")
async def generate_images(req: GenerateReq) -> StreamingResponse:
    if not req.pages:
        raise HTTPException(status_code=400, detail="缺少分页内容")

    task_id = _safe_segment(req.resolved_task_id or time.strftime("%Y%m%d_%H%M%S") + f"_{int(time.time() * 1000) % 1000}", "任务 ID")
    task_dir(task_id)

    record_id = (req.resolved_record_id or task_id).strip()
    pages = [p.model_dump() for p in req.pages]
    for page in pages:
        page.setdefault("content", "")
        if "content" in page and not isinstance(page["content"], str):
            page["content"] = json.dumps(page["content"], ensure_ascii=False)

    service = get_image_service()
    # 大纲阶段建过的 draft 记录在此复用；不存在则补建，保证任何入口都有历史
    if not history_store.record_exists(record_id):
        try:
            history_store.create_record(
                topic=req.topic.strip() or req.resolved_user_topic or "未命名作品",
                outline={"raw": req.resolved_full_outline, "pages": pages},
                task_id=task_id,
                record_id=record_id,
                extra={"platform": req.platform, "style": req.style, "user_topic": req.resolved_user_topic},
            )
        except Exception as exc:
            logger.warning("补建图文历史记录失败: %s", exc)

    reference_images = _parse_base64_images(req.images) or None
    started = time.time()

    async def stream():
        try:
            with cost_scope(f"image_text:{task_id}") as scope:
                events = service.generate_images(
                    pages=pages,
                    task_id=task_id,
                    user_images=reference_images,
                    style_id=req.style,
                    platform=req.platform,
                    full_outline=req.resolved_full_outline,
                    user_topic=req.resolved_user_topic,
                    record_id=record_id,
                )
                async for payload in _bridge_sync_events(events):
                    yield _sse(
                        _enrich_finish(_enrich_complete(task_id, payload), record_id, started, scope)
                    )
        except Exception as exc:  # 兜底：避免 SSE 流静默中断
            logger.error("图文出图失败: %s", exc)
            yield _fatal(str(exc), task_id)

    return StreamingResponse(stream(), media_type="text/event-stream", headers=_SSE_HEADERS)


# ── 单页重试（SSE：retry_start -> complete|error -> finish）───────────────────
@router.post("/retry")
async def retry_page(req: RetryReq) -> StreamingResponse:
    task_id = _safe_segment(req.resolved_task_id, "任务 ID")
    page = req.page.model_dump() if req.page else None
    if page is None:
        if req.index is None:
            raise HTTPException(status_code=400, detail="缺少 page 或 index")
        state = get_image_service().get_task_state(task_id) or {}
        cached = state.get("pages") or []
        hit = next((p for p in cached if int(p.get("index", -1)) == int(req.index)), None)
        if hit is None:
            record = history_store.find_record_by_task_id(task_id) or history_store.get_record(task_id)
            outline = (record or {}).get("outline") or {}
            hit = next(
                (p for p in (outline.get("pages") or []) if int(p.get("index", -1)) == int(req.index)),
                None,
            )
        if hit is None:
            raise HTTPException(status_code=404, detail=f"找不到第 {req.index} 页的大纲")
        page = hit
    page.setdefault("content", "")

    record_id = req.resolved_record_id or task_id
    service = get_image_service()

    async def stream():
        started = time.time()
        try:
            yield _sse({"event": "retry_start", "data": {"task_id": task_id, "index": page.get("index"), "total": 1}})
            # 与 /generate 同因：cost_scope 必须在事件循环的同一 Context 里进出，
            # 只把阻塞的服务调用放进线程池（线程池会复制当前 Context，费用不丢）。
            with cost_scope(f"image_text:{task_id}") as scope:
                result = await run_in_threadpool(
                    service.retry_single_image,
                    task_id=task_id,
                    page=page,
                    use_reference=req.resolved_use_reference,
                    full_outline=req.resolved_full_outline,
                    user_topic=req.resolved_user_topic,
                    record_id=record_id,
                )
                if result.get("success"):
                    # 服务层只回 image_url，filename 由 URL 反推
                    image_url = str(result.get("image_url") or "")
                    filename = str(result.get("filename") or "")
                    if not filename and image_url:
                        filename = image_url.rstrip("/").rsplit("/", 1)[-1]
                    yield _sse(
                        {
                            "event": "complete",
                            "data": {
                                "index": page.get("index"),
                                "status": "done",
                                "filename": filename,
                                "image_url": image_url or _resolve_image_url(task_id, filename),
                            },
                        }
                    )
                    yield _sse(
                        _enrich_finish(
                            {
                                "event": "finish",
                                "data": {
                                    "success": True,
                                    "task_id": task_id,
                                    "images": _history_filenames(record_id),
                                },
                            },
                            record_id,
                            started,
                            scope,
                        )
                    )
                else:
                    yield _sse(
                        {
                            "event": "error",
                            "data": {
                                "index": page.get("index"),
                                "status": "error",
                                "message": result.get("error") or result.get("message") or "重试失败",
                                "retryable": True,
                            },
                        }
                    )
                    yield _sse(
                        _enrich_finish(
                            {"event": "finish", "data": {"success": False, "task_id": task_id, "images": []}},
                            record_id,
                            started,
                            scope,
                        )
                    )
        except Exception as exc:
            logger.error("图文单页重试失败: %s", exc)
            yield _fatal(str(exc), task_id)

    return StreamingResponse(stream(), media_type="text/event-stream", headers=_SSE_HEADERS)


# ── 失败页批量重试（SSE：retry_start -> complete|error* -> retry_finish）───────
@router.post("/retry-failed")
async def retry_failed(req: RetryFailedReq) -> StreamingResponse:
    task_id = _safe_segment(req.resolved_task_id, "任务 ID")
    record_id = req.resolved_record_id or task_id
    service = get_image_service()

    # RedInk：待重试的失败页由前端（store.getFailedPages()）给出
    pages = [p.model_dump() for p in req.pages]
    if not pages:
        state = service.get_task_state(task_id) or {}
        cached = state.get("pages") or []
        if cached:
            generated = state.get("generated") or {}
            failed = state.get("failed") or {}
            pages = [
                p for p in cached
                if str(p.get("index")) in failed or not generated.get(p.get("index"))
            ]
    if not pages:
        record = history_store.get_record(record_id) or history_store.find_record_by_task_id(task_id) or {}
        outline = record.get("outline") or {}
        # 适配：history_store 里 images.generated 是按页索引对齐的列表（旧格式才是 dict），
        # 这里两种形态都要能判断某页是否已出图，否则 list 上调用 .get() 会 AttributeError。
        generated = (record.get("images") or {}).get("generated") or {}
        if isinstance(generated, dict):
            pages = [
                p for p in (outline.get("pages") or [])
                if not generated.get(str(p.get("index")))
            ]
        else:
            pages = [
                p for p in (outline.get("pages") or [])
                if not (
                    isinstance(p.get("index"), int)
                    and 0 <= p["index"] < len(generated)
                    and generated[p["index"]]
                )
            ]
    for page in pages:
        page.setdefault("content", "")

    if not pages:
        raise HTTPException(status_code=404, detail="找不到任务的页面信息，请刷新后重试")

    async def stream():
        started = time.time()
        try:
            with cost_scope(f"image_text:{task_id}") as scope:
                events = service.retry_failed_images(task_id, pages, record_id=record_id)
                async for payload in _bridge_sync_events(events):
                    yield _sse(
                        _enrich_finish(_enrich_complete(task_id, payload), record_id, started, scope)
                    )
        except Exception as exc:
            logger.error("图文失败页重试失败: %s", exc)
            yield _fatal(str(exc), task_id)

    return StreamingResponse(stream(), media_type="text/event-stream", headers=_SSE_HEADERS)


# ── 取消进行中的生成（生成器在逐页循环里轮询取消标记）──────────────────────────
@router.post("/cancel/{record_id}")
async def cancel_generation(record_id: str) -> JSONResponse:
    record_id = _safe_segment(record_id, "记录 ID")
    record = history_store.get_record(record_id, sync_images=False)
    if record is None:
        record = history_store.find_record_by_task_id(record_id) or {}
    task_id = str((record.get("images") or {}).get("task_id") or record.get("id") or record_id)
    request_cancel(task_id)
    return JSONResponse({
        "success": True,
        "task_id": task_id,
        "message": "已发出取消请求，正在生成的页面完成后即停止",
    })


# ── 重新生成单页（JSON，覆盖原图）──────────────────────────────────────────────
@router.post("/regenerate")
async def regenerate_page(req: RegenerateReq) -> JSONResponse:
    task_id = _safe_segment(req.resolved_task_id, "任务 ID")
    page = dict(req.page or {})
    record_id = req.resolved_record_id or task_id
    if not page:
        raise HTTPException(status_code=400, detail="缺少 page")
    page.setdefault("content", "")

    with cost_scope(f"image_text:{task_id}") as scope:
        result = get_image_service().regenerate_image(
            task_id=task_id,
            page=page,
            use_reference=req.resolved_use_reference,
            full_outline=req.resolved_full_outline,
            user_topic=req.resolved_user_topic,
            record_id=record_id,
        )

    if not result.get("success"):
        raise HTTPException(
            status_code=result.get("code") or 500,
            detail=result.get("error") or result.get("message") or "重新生成失败",
        )
    _persist_cost(record_id, scope)
    # 服务层只回 image_url，这里按同一手法补齐 filename，保证响应契约自洽
    image_url = str(result.get("image_url") or "")
    filename = str(result.get("filename") or "")
    if not filename and image_url:
        filename = image_url.rstrip("/").rsplit("/", 1)[-1]
    return JSONResponse(
        {
            "success": True,
            "index": result.get("index", page.get("index")),
            "filename": filename,
            "image_url": image_url or _resolve_image_url(task_id, filename),
            "task_id": task_id,
            "record_id": record_id,
        }
    )


# ── 文案生成（标题 / 正文 / 标签 + 合规与抗 AI 检测）────────────────────────────
@router.post("/content")
async def generate_content(req: ContentReq) -> JSONResponse:
    topic = (req.topic or "").strip()
    outline_text = (req.outline or "").strip()
    record_id = req.resolved_record_id
    record = None

    # 允许只传 record_id：从历史记录补齐 topic 与大纲原文
    if record_id:
        record = history_store.get_record(record_id)
        if record:
            topic = topic or str(record.get("title") or "")
            if not outline_text:
                outline_text = str((record.get("outline") or {}).get("raw") or "")

    if not topic:
        raise HTTPException(status_code=400, detail="请输入主题")
    if len(topic) > 200:
        raise HTTPException(status_code=400, detail="主题长度不能超过 200 字符")
    if len(outline_text) > 10000:
        raise HTTPException(status_code=400, detail="大纲长度不能超过 10000 字符")

    platform = (req.platform or "douyin").strip().lower()
    if platform not in ("douyin", "xiaohongshu"):
        raise HTTPException(status_code=400, detail="平台参数无效，仅支持 douyin 或 xiaohongshu")
    length = (req.length or "").strip().lower() or None
    if length not in (None, "short", "medium", "long"):
        raise HTTPException(status_code=400, detail="长度参数无效，仅支持 short / medium / long")

    try:
        with cost_scope(f"image_text:content:{record_id or topic[:12]}") as scope:
            result = get_content_service().generate_content(
                topic=topic,
                outline=outline_text,
                platform=platform,
                length=length,
            )
        content_cost = scope.summary() if scope else {}
    except Exception as exc:
        logger.error("文案生成异常: %s", exc)
        raise HTTPException(status_code=500, detail=f"文案生成异常: {exc}")

    if not result.get("success"):
        raise HTTPException(
            status_code=result.get("code") or 500,
            detail=result.get("error") or "文案生成失败",
        )

    content = {
        "titles": result.get("titles") or [],
        "copywriting": result.get("copywriting") or "",
        "tags": result.get("tags") or [],
        "compliance": result.get("compliance") or {},
        "anti_aigc": result.get("anti_aigc") or {},
    }

    if req.save and record_id and record:
        try:
            content_cost = _merge_cost(
                (history_store.get_record(record_id, sync_images=False) or {}).get("cost"),
                content_cost,
            )
            history_store.update_record(
                record_id,
                content=content,
                extra={"cost": content_cost},
            )
        except Exception as exc:
            logger.warning("写回历史文案失败: %s", exc)

    return JSONResponse(
        {
            "success": True,
            "topic": topic,
            "platform": platform,
            "length": length,
            "record_id": record_id or "",
            **content,
        }
    )


# ── 图片静态服务（含缩略图）────────────────────────────────────────────────────
@router.get("/images/{task_id}/{filename}")
async def get_image(task_id: str, filename: str, thumbnail: int = Query(default=0, ge=0, le=1)) -> Response:
    safe_task = _safe_segment(task_id, "任务 ID")
    safe_filename = _safe_filename(filename)
    base_dir = os.path.realpath(HISTORY_DIR)

    target = None
    if thumbnail:
        thumb_path = os.path.realpath(os.path.join(base_dir, safe_task, f"thumb_{safe_filename}"))
        if thumb_path.startswith(base_dir + os.sep) and os.path.isfile(thumb_path):
            target = thumb_path
    if target is None:
        plain_path = os.path.realpath(os.path.join(base_dir, safe_task, safe_filename))
        if not plain_path.startswith(base_dir + os.sep) or not os.path.isfile(plain_path):
            raise HTTPException(status_code=404, detail="图片不存在")
        target = plain_path

    try:
        with open(target, "rb") as f:
            data = f.read()
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"读取图片失败: {exc}")

    media_type = "image/png" if target.lower().endswith(".png") else "image/jpeg"
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": "inline", "Cache-Control": "public, max-age=3600"},
    )


# ── 历史记录 ────────────────────────────────────────────────────────────────
def _history_filenames(record_id: str) -> List[str]:
    record = history_store.get_record(record_id) or {}
    generated = ((record.get("images") or {}).get("generated")) or {}
    if isinstance(generated, dict):
        out: List[str] = []
        for key in sorted(generated, key=lambda k: int(k) if str(k).isdigit() else 0):
            value = generated.get(key)
            out.append(str(value) if value else "")
        return out
    return [str(item) if item else "" for item in generated]


def _record_to_list_item(record: Dict[str, Any]) -> Dict[str, Any]:
    """把 RedInk 富模型记录摊平成 VideoClaw 前端历史卡片需要的字段。"""
    outline = record.get("outline") or {}
    pages = outline.get("pages") or []
    images = record.get("images") or {}
    generated = images.get("generated") or {}
    if isinstance(generated, dict):
        image_list = [
            {"index": key, "filename": value, "page_type": (pages[int(key)].get("type") if str(key).isdigit() and int(key) < len(pages) else "")}
            for key, value in generated.items()
            if value
        ]
        image_list.sort(key=lambda item: int(item["index"]) if str(item["index"]).isdigit() else 0)
    else:
        image_list = [{"index": pos, "filename": value} for pos, value in enumerate(generated or []) if value]

    content = record.get("content") or {}
    return {
        **record,
        "task_id": images.get("task_id") or record.get("id"),
        "pages": pages,
        "images": image_list,
        "full_outline": outline.get("raw") or "",
        "page_count": record.get("page_count") or len(pages),
        "content": content,
        "titles": content.get("titles") or [],
        "copywriting": content.get("copywriting") or "",
        "tags": content.get("tags") or [],
    }


@router.get("/history")
async def list_history(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=0, ge=0, le=100),
    limit: int = Query(default=20, ge=1, le=100),
    status: Optional[str] = None,
) -> Dict[str, Any]:
    size = page_size or limit
    data = history_store.list_records(page=page, page_size=size, status=status)
    records = []
    for item in data.get("records", []):
        detail = history_store.get_record(item.get("id"), sync_images=False) or item
        records.append(_record_to_list_item(detail))
    return {**data, "records": records}


@router.get("/history/stats")
async def history_stats() -> Dict[str, Any]:
    return history_store.get_statistics()


@router.get("/history/search")
async def search_history(keyword: str = Query(default="")) -> Dict[str, Any]:
    if not keyword.strip():
        return {"records": [], "total": 0}
    records = [_record_to_list_item(r) for r in history_store.search_records(keyword.strip())]
    return {"records": records, "total": len(records)}


@router.get("/history/{record_id}")
async def get_history(record_id: str, sync: int = Query(default=0, ge=0, le=1)) -> Dict[str, Any]:
    rid = _safe_segment(record_id, "记录 ID")
    record = history_store.get_record(rid, sync_images=bool(sync))
    if not record:
        raise HTTPException(status_code=404, detail="历史记录不存在")
    return _record_to_list_item(record)


@router.put("/history/{record_id}")
async def update_history(record_id: str, req: HistoryUpdateReq) -> Dict[str, Any]:
    rid = _safe_segment(record_id, "记录 ID")
    if not history_store.record_exists(rid):
        raise HTTPException(status_code=404, detail="历史记录不存在")
    if req.status is not None and req.status not in _VALID_STATUS:
        raise HTTPException(status_code=400, detail=f"status 仅支持 {', '.join(_VALID_STATUS)}")
    if req.content is not None:
        titles = req.content.get("titles")
        if titles and (not isinstance(titles, list) or any(len(str(t)) > 80 for t in titles)):
            raise HTTPException(status_code=400, detail="标题最多 5 条，每条不超过 80 字符")
        copywriting = req.content.get("copywriting")
        if copywriting and len(str(copywriting)) > 20000:
            raise HTTPException(status_code=400, detail="正文长度不能超过 20000 字符")
        tags = req.content.get("tags")
        if tags and not isinstance(tags, list):
            raise HTTPException(status_code=400, detail="tags 必须是列表")

    ok = history_store.update_record(
        rid,
        title=req.title,
        outline=req.outline,
        images=req.images,
        content=req.content,
        status=req.status,
        thumbnail=req.thumbnail,
        extra=req.extra,
    )
    if not ok:
        raise HTTPException(status_code=500, detail="更新失败")
    return {"success": True, "record": _record_to_list_item(history_store.get_record(rid) or {})}


@router.delete("/history/{record_id}")
async def delete_history(record_id: str) -> Dict[str, Any]:
    rid = _safe_segment(record_id, "记录 ID")
    with cost_scope(f"image_text:history:{rid}"):
        ok = history_store.delete_record(rid)
    return {"success": ok}


@router.get("/history/{record_id}/download")
async def download_history(record_id: str) -> Response:
    """打包下载历史作品的全部图片（RedInk GET /history/<id>/download 等价）。"""
    rid = _safe_segment(record_id, "记录 ID")
    record = history_store.get_record(rid, sync_images=True)
    if not record:
        raise HTTPException(status_code=404, detail="历史记录不存在")

    task_id = str((record.get("images") or {}).get("task_id") or "").strip()
    if not task_id:
        raise HTTPException(status_code=404, detail="该记录没有关联的任务图片")
    directory = os.path.join(HISTORY_DIR, _safe_segment(task_id, "任务 ID"))
    if not os.path.isdir(directory):
        raise HTTPException(status_code=404, detail="任务目录不存在，图片可能已被清理")

    # RedInk 直接遍历任务目录：跳过缩略图，只收图片，序号文件名改写为 page_N.png
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in os.listdir(directory):
            if name.startswith("thumb_"):
                continue
            if not name.lower().endswith((".png", ".jpg", ".jpeg")):
                continue
            try:
                arcname = f"page_{int(name.split('.')[0]) + 1}.png"
            except ValueError:
                arcname = name
            zf.write(os.path.join(directory, name), arcname)
    buf.seek(0)

    filename = f"{_sanitize_title(record.get('title'))}.zip"
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": _attachment(filename)},
    )


_SSE_HEADERS = {
    # no-transform 是给 Next dev 的 compression 中间件看的：它只认 Cache-Control
    # 里的 no-transform（见 next/dist/compiled/compression 的 shouldTransform），
    # 不认 Content-Encoding: identity。缺了它，rewrite 会把 SSE 压成 gzip，
    # 每帧几百字节永远攒不满窗口，浏览器整段生成期间收不到任何事件。
    # RedInk 走 Vite proxy 不经过压缩，所以原生没有这个问题。
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}
