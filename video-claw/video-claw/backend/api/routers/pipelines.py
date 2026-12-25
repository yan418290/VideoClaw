import asyncio
import base64
import copy
import os
import re
from html import escape
from urllib.parse import quote
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import HTMLResponse, Response, StreamingResponse

from api.schemas.pipelines import (
    ActionTransferPipelineRequest,
    DigitalHumanPipelineRequest,
    GenericPipelineRequest,
    ProductPromoPipelineRequest,
    ProductPromoPreviewRequest,
    ProductPromoReviseRequest,
    ProductPromoThumbnailRequest,
    ShortDramaArtifactPatchRequest,
    ShortDramaCancelRequest,
    ShortDramaParamsUpdateRequest,
    ShortDramaPipelineRequest,
    ShortDramaSessionCreateRequest,
    ShortDramaStepRunRequest,
    StandardPipelineRequest,
    TalkExplainerPipelineRequest,
    TalkExplainerPreviewRequest,
    TalkExplainerThumbnailRequest,
    VibeArtifactPatchRequest,
    VibeCancelRequest,
    VibeParamsUpdateRequest,
    VibeSessionCreateRequest,
    VibeStepRunRequest,
)
from config import BASE_DIR, settings
from core.agent_context import agent_scope
from core.cost_tracker import cost_scope, get_pricing
from models.config_model import get_models_by_type, model_type_capabilities
from pipelines import product_promo as product_promo_pipeline
from pipelines import talk_explainer as talk_explainer_pipeline
from pipelines import short_drama_workflow as sd_workflow
from pipelines import vibe_workflow as vibe_workflow
from pipelines.api_media import list_api_workflows
from pipelines.events import task_event_stream
from pipelines.queue import task_queue
from pipelines.runner import PIPELINE_REGISTRY, run_pipeline_task
from pipelines.storage import create_task, delete_task, list_tasks, load_task, mark_cancelled
from pipelines.utils import TEMPLATE_FIELD_DEFAULTS, template_custom_fields, template_media_spec

router = APIRouter(tags=["Pipelines"])


def _pricing_fields(model_id: str) -> dict:
    pricing = get_pricing(model_id)
    return {
        "price_per_1k_input_token": pricing["price_per_1k_input_token"],
        "price_per_1k_output_token": pricing["price_per_1k_output_token"],
        "price_per_image": pricing["price_per_image"],
        "price_per_second": pricing["price_per_second"],
        "price_per_video": pricing["price_per_video"],
        "pricing_note": pricing["pricing_note"],
        "currency": pricing["currency"],
    }

TEMPLATE_DIR = os.path.join(str(BASE_DIR), "templates")
DEMO_IMAGE_PATH = os.path.join(TEMPLATE_DIR, "demo", "default_image.png")
TEMPLATE_SIZES = {
    "1080x1920": {"ratio": "9:16", "width": 1080, "height": 1920},
    "1080x1080": {"ratio": "1:1", "width": 1080, "height": 1080},
    "1920x1080": {"ratio": "16:9", "width": 1920, "height": 1080},
}
PLACEHOLDER_IMAGE_FALLBACK = (
    "data:image/svg+xml;utf8,"
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1024 1024'>"
    "<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>"
    "<stop stop-color='%2388b7ff'/><stop offset='1' stop-color='%23f8d58a'/>"
    "</linearGradient></defs>"
    "<rect width='1024' height='1024' fill='url(%23g)'/>"
    "<circle cx='760' cy='220' r='110' fill='%23ffffff' fill-opacity='.45'/>"
    "<path d='M90 820 360 520l170 170 130-150 270 280Z' fill='%23ffffff' fill-opacity='.55'/>"
    "</svg>"
)


def _demo_image_data_uri() -> str:
    if os.path.exists(DEMO_IMAGE_PATH):
        with open(DEMO_IMAGE_PATH, "rb") as f:
            encoded = base64.b64encode(f.read()).decode("ascii")
        return f"data:image/png;base64,{encoded}"
    return PLACEHOLDER_IMAGE_FALLBACK


def _template_label(filename: str) -> str:
    name = os.path.splitext(filename)[0]
    for prefix in ("image_", "static_", "video_", "asset_"):
        if name.startswith(prefix):
            name = name[len(prefix):]
            break
    return name.replace("_", " ").title()


def _template_path(size: str, filename: str) -> str:
    if size not in TEMPLATE_SIZES or "/" in filename or "\\" in filename or not filename.endswith(".html"):
        raise HTTPException(404, "Template not found")
    path = os.path.abspath(os.path.join(TEMPLATE_DIR, size, filename))
    root = os.path.abspath(os.path.join(TEMPLATE_DIR, size))
    if not path.startswith(root + os.sep) or not os.path.exists(path):
        raise HTTPException(404, "Template not found")
    return path


def _render_preview_html(raw: str) -> str:
    demo_image = _demo_image_data_uri()
    replacements = {
        **TEMPLATE_FIELD_DEFAULTS,
        "image": demo_image,
        "media": f'<img class="template-media" style="width:100%;height:100%;object-fit:cover;display:block;" src="{demo_image}" alt="">',
    }

    def repl(match: re.Match) -> str:
        token = match.group(1).strip()
        key = token.split(":", 1)[0].split("=", 1)[0].strip()
        if key in replacements:
            if key == "media":
                return replacements[key]
            return replacements[key]
        if "=" in token:
            return escape(token.split("=", 1)[1].strip())
        return ""

    return re.sub(r"\{\{\s*([^{}]+?)\s*\}\}", repl, raw)


def _start_task(pipeline: str, params: dict):
    if pipeline not in PIPELINE_REGISTRY:
        raise HTTPException(404, f"Pipeline not found: {pipeline}")
    metadata = create_task(pipeline=pipeline, input_params=params)
    task_id = metadata["task_id"]
    task_queue.start(task_id, lambda: run_pipeline_task(task_id, pipeline, params), None, "video")
    return {
        "task_id": metadata["task_id"],
        "pipeline": pipeline,
        "status": metadata["status"],
        "metadata_url": f"/api/tasks/{metadata['task_id']}",
        "output_dir": metadata["output_dir"],
    }


@router.get("/api/pipelines")
async def get_pipelines():
    return {
        "pipelines": [
            {
                "id": "standard",
                "aliases": ["quick_create"],
                "name": "Artistic Short Video",
                "description": "Split narration by periods, generate one image per segment, and assemble either an image-concat short video or dynamic image-to-video clips.",
            },
            {
                "id": "action_transfer",
                "name": "Action Transfer",
                "description": "Use an image, a reference video, and a prompt to call an API video-edit/action-transfer model.",
            },
            {
                "id": "digital_human",
                "name": "Digital Human",
                "description": "Generate a talking-head/product-promotion video with API reference-to-video models.",
            },
            {
                "id": "short_drama",
                "name": "Short Drama Product Video",
                "description": "Generate a custom-duration short-drama product-promotion video with a hook, pressure, reversal and conversion ending; long durations are split into chained segments that are automatically concatenated.",
            },
            {
                "id": "product_promo",
                "name": "Product Promo Video",
                "description": "Turn product info and real material into a huashu-motion promo film: pick a visual template (keynote-ui / kinetic-type / whiteboard / vox-collage) and a track from the real music library, AI directs the rhythm sheet, then huashu-motion renders GSAP scenes with score, sound effects, cover and storyboard.",
            },
            {
                "id": "talk_explainer",
                "name": "Talk Explainer Video",
                "description": "Turn a topic or script into a narrated explainer video with an AI-written voice-over, per-shot TTS, burned-in subtitles, optional BGM, cover and storyboard script.",
            },
        ]
    }


@router.get("/api/pipelines/api-workflows")
async def get_api_workflows(
    media_type: Optional[str] = Query(None, pattern="^(image|video)$"),
    ability: Optional[str] = Query(None),
    verified_only: bool = False,
):
    required = [ability] if ability else None
    return {
        "workflows": list_api_workflows(
            media_type=media_type,
            required_adapter_abilities=required,
            verified_only=verified_only,
        )
    }


@router.get("/api/models")
async def get_api_models(
    media_type: Optional[str] = Query(None, pattern="^(image|video)$"),
    model_type: Optional[str] = Query(None, pattern="^(llm|vlm|t2i|i2i|video)$"),
    ability: Optional[str] = Query(None),
    verified_only: bool = False,
):
    if model_type:
        models = []
        for model in get_models_by_type(model_type):
            capabilities = model_type_capabilities(model_type, model)
            pricing = get_pricing(model["id"])
            models.append({
                "id": model["id"],
                "label": model.get("name") or model["id"],
                "provider": model.get("provider"),
                "family": model.get("family"),
                "model_type": model_type,
                "type": model.get("type", []),
                "concurrency": model.get("concurrency"),
                "price_per_1k_input_token": pricing["price_per_1k_input_token"],
                "price_per_1k_output_token": pricing["price_per_1k_output_token"],
                "price_per_image": pricing["price_per_image"],
                "price_per_second": pricing["price_per_second"],
                "price_per_video": pricing["price_per_video"],
                "pricing_note": pricing["pricing_note"],
                "currency": pricing["currency"],
                "ability_type": capabilities.get("ability_type"),
                "ability_types": capabilities.get("ability_types", []),
                "adapter_ability_types": capabilities.get("adapter_ability_types", []),
                "input_modalities": capabilities.get("input_modalities", []),
                "adapter_input_modalities": capabilities.get("adapter_input_modalities", []),
                "api_contract_verified": capabilities.get("api_contract_verified", False),
                "capabilities": capabilities,
            })
        return {
            "models": models
        }

    required = [ability] if ability else None
    workflows = list_api_workflows(
        media_type=media_type,
        required_adapter_abilities=required,
        verified_only=verified_only,
    )
    return {
        "models": [
            {
                "id": workflow["model"],
                "label": workflow.get("display_name") or workflow["model"],
                "provider": workflow.get("provider"),
                "family": workflow.get("family"),
                "media_type": workflow.get("media_type"),
                "ability_type": workflow.get("ability_type"),
                "ability_types": workflow.get("ability_types", []),
                "adapter_ability_types": workflow.get("adapter_ability_types", []),
                "input_modalities": workflow.get("input_modalities", []),
                "adapter_input_modalities": workflow.get("adapter_input_modalities", []),
                "api_contract_verified": workflow.get("api_contract_verified", False),
                "capabilities": workflow.get("capabilities", {}),
                **_pricing_fields(workflow["model"]),
            }
            for workflow in workflows
        ]
    }


@router.get("/api/pipelines/standard/templates")
async def get_standard_templates():
    templates = []
    for size, meta in TEMPLATE_SIZES.items():
        folder = os.path.join(TEMPLATE_DIR, size)
        if not os.path.isdir(folder):
            continue
        for filename in sorted(os.listdir(folder)):
            if not filename.endswith(".html"):
                continue
            template_id = f"{size}/{filename}"
            try:
                media = template_media_spec(template_id)
            except Exception:
                continue
            encoded_filename = quote(filename)
            templates.append({
                "id": template_id,
                "name": os.path.splitext(filename)[0],
                "label": _template_label(filename),
                "size": size,
                "ratio": meta["ratio"],
                "width": meta["width"],
                "height": meta["height"],
                **media,
                "fields": template_custom_fields(template_id),
                "preview_url": f"/api/pipelines/standard/templates/{size}/{encoded_filename}/preview",
            })
    return {"templates": templates}


@router.get("/api/pipelines/standard/templates/{size}/{filename}/preview", response_class=HTMLResponse)
async def preview_standard_template(size: str, filename: str):
    path = _template_path(size, filename)
    with open(path, "r", encoding="utf-8") as f:
        return HTMLResponse(_render_preview_html(f.read()))


@router.post("/api/pipelines/standard/tasks")
async def start_standard_pipeline(req: StandardPipelineRequest):
    return _start_task("standard", req.model_dump(exclude_none=True))


@router.post("/api/pipelines/action_transfer/tasks")
async def start_action_transfer_pipeline(req: ActionTransferPipelineRequest):
    return _start_task("action_transfer", req.model_dump(exclude_none=True))


@router.post("/api/pipelines/digital_human/tasks")
async def start_digital_human_pipeline(req: DigitalHumanPipelineRequest):
    return _start_task("digital_human", req.model_dump(exclude_none=True))


@router.post("/api/pipelines/short_drama/tasks")
async def start_short_drama_pipeline(req: ShortDramaPipelineRequest):
    return _start_task("short_drama", req.model_dump(exclude_none=True))


@router.post("/api/pipelines/product_promo/tasks")
async def start_product_promo_pipeline(req: ProductPromoPipelineRequest):
    return _start_task("product_promo", req.model_dump(exclude_none=True))


@router.get("/api/pipelines/product_promo/options")
async def product_promo_options():
    """huashu-motion 可用视觉模板与真实曲库。"""
    return await asyncio.to_thread(product_promo_pipeline.skill_options)


@router.post("/api/pipelines/product_promo/preview")
async def preview_product_promo_film(req: ProductPromoPreviewRequest):
    try:
        url = await asyncio.to_thread(product_promo_pipeline.preview_film, req.model_dump())
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"影片预览生成失败：{exc}") from exc
    return {"url": url}


@router.post("/api/pipelines/product_promo/revise")
def revise_product_promo_storyboard(req: ProductPromoReviseRequest):
    with agent_scope("product_promo"), cost_scope("product_promo:revise") as scope:
        try:
            storyboard = product_promo_pipeline.revise_storyboard(req.model_dump(exclude_none=True))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"分镜修改失败：{exc}") from exc
        cost = scope.summary() if scope else None
    return {"storyboard": storyboard, "cost": cost}


@router.post("/api/pipelines/product_promo/thumbnails")
async def product_promo_thumbnails(req: ProductPromoThumbnailRequest):
    images = await asyncio.to_thread(product_promo_pipeline.image_thumbnails, req.paths)
    return {"images": images}


@router.post("/api/pipelines/talk_explainer/tasks")
async def start_talk_explainer_pipeline(req: TalkExplainerPipelineRequest):
    return _start_task("talk_explainer", req.model_dump(exclude_none=True))


@router.post("/api/pipelines/{pipeline}/rerun")
async def rerun_pipeline(pipeline: str, task_id: str):
    """用历史任务的原参数重新发起一次生成（产品3：一键重跑）。"""
    record = load_task(task_id)
    if not record:
        raise HTTPException(status_code=404, detail="任务不存在")
    target = pipeline if pipeline in PIPELINE_REGISTRY else str(record.get("pipeline") or "")
    if not target or target not in PIPELINE_REGISTRY:
        raise HTTPException(status_code=400, detail=f"不支持重跑的 pipeline：{target}")
    params = copy.deepcopy(record.get("input_params") or {})
    return _start_task(target, params)


@router.get("/api/pipelines/{task_id}/export")
async def export_task_artifacts(task_id: str):
    """把任务的全部产物文件打包成 zip 下载（产品4：批量导出）。"""
    import io
    import zipfile

    record = load_task(task_id)
    if not record:
        raise HTTPException(status_code=404, detail="任务不存在")
    code_root = os.path.abspath(settings.CODE_DIR)
    buf = io.BytesIO()
    exported = 0
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        used_names: set[str] = set()
        for artifact_item in record.get("artifacts") or []:
            raw = str((artifact_item or {}).get("path") or "").strip()
            if not raw:
                continue
            file_path = raw if os.path.isabs(raw) else os.path.join(settings.CODE_DIR, raw)
            file_path = os.path.abspath(file_path)
            # 只允许打包 CODE_DIR 内的文件，防止任意路径读取
            if os.path.commonpath([file_path, code_root]) != code_root:
                continue
            if not os.path.isfile(file_path):
                continue
            arcname = os.path.basename(file_path)
            if arcname in used_names:
                stem, ext = os.path.splitext(arcname)
                arcname = f"{stem}_{exported + 1}{ext}"
            used_names.add(arcname)
            zf.write(file_path, arcname)
            exported += 1
    if not exported:
        raise HTTPException(status_code=404, detail="该任务没有可导出的产物文件")
    safe_task = re.sub(r"[^0-9A-Za-z_.\-]", "_", str(record.get("pipeline") or "pipeline"))
    filename = f"{safe_task}_{task_id[:8]}.zip"
    fallback = filename.encode("ascii", "ignore").decode("ascii")
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{fallback}"; filename*=UTF-8\'\'{quote(filename, safe="")}'},
    )


@router.post("/api/pipelines/talk_explainer/preview")
async def preview_talk_explainer_card(req: TalkExplainerPreviewRequest):
    try:
        html = await asyncio.to_thread(talk_explainer_pipeline.preview_card, req.model_dump())
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"镜头预览生成失败：{exc}") from exc
    return {"html": html}


@router.post("/api/pipelines/talk_explainer/thumbnails")
async def talk_explainer_thumbnails(req: TalkExplainerThumbnailRequest):
    images = await asyncio.to_thread(talk_explainer_pipeline.image_thumbnails, req.paths)
    return {"images": images}


def _sd_call(func, *args, **kwargs):
    try:
        with agent_scope("short_drama"):
            return func(*args, **kwargs)
    except sd_workflow.WorkflowError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


def _sd_payload(session: dict) -> dict:
    payload = copy.deepcopy(session)
    for step, entry in (payload.get("steps") or {}).items():
        entry["artifact"] = sd_workflow.artifact_preview(step, entry.get("artifact"))
    payload["step_labels"] = sd_workflow.STEP_LABELS
    payload["running"] = sd_workflow.is_running(session["session_id"])
    return payload


@router.get("/api/pipelines/short_drama/sessions")
async def list_short_drama_sessions(limit: int = Query(20, ge=1, le=100)):
    sessions = _sd_call(sd_workflow.list_sessions, limit)
    return {"sessions": [_sd_payload(item) for item in sessions]}


@router.post("/api/pipelines/short_drama/sessions")
async def create_short_drama_session(req: ShortDramaSessionCreateRequest):
    params = req.model_dump(exclude_none=True)
    auto_start = params.pop("auto_start", True)
    session = _sd_call(sd_workflow.create_session, params)
    if auto_start:
        session = _sd_call(sd_workflow.start_step, session["session_id"], "plan")
    return _sd_payload(session)


@router.get("/api/pipelines/short_drama/sessions/{session_id}")
async def get_short_drama_session(session_id: str):
    return _sd_payload(_sd_call(sd_workflow.load_session, session_id))


@router.patch("/api/pipelines/short_drama/sessions/{session_id}/params")
async def update_short_drama_session_params(session_id: str, req: ShortDramaParamsUpdateRequest):
    return _sd_payload(_sd_call(sd_workflow.update_session_params, session_id, req.params))


@router.delete("/api/pipelines/short_drama/sessions/{session_id}")
async def delete_short_drama_session(session_id: str):
    _sd_call(sd_workflow.delete_session, session_id)
    return {"deleted": True}


@router.post("/api/pipelines/short_drama/sessions/{session_id}/cancel")
async def cancel_short_drama_session(
    session_id: str,
    req: Optional[ShortDramaCancelRequest] = None,
):
    step = req.step if req else None
    try:
        session = await sd_workflow.cancel_step(session_id, step)
    except sd_workflow.WorkflowError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return _sd_payload(session)


@router.post("/api/pipelines/short_drama/sessions/{session_id}/steps/{step}/run")
async def run_short_drama_step(
    session_id: str,
    step: str,
    req: Optional[ShortDramaStepRunRequest] = None,
):
    options = req.model_dump(exclude_none=True) if req else {}
    return _sd_payload(_sd_call(sd_workflow.start_step, session_id, step, options))


@router.patch("/api/pipelines/short_drama/sessions/{session_id}/steps/{step}")
async def patch_short_drama_step(
    session_id: str,
    step: str,
    req: ShortDramaArtifactPatchRequest,
):
    return _sd_payload(
        _sd_call(sd_workflow.patch_step_artifact, session_id, step, req.artifact)
    )


def _vibe_call(func, *args, **kwargs):
    try:
        with agent_scope("vibe"):
            return func(*args, **kwargs)
    except vibe_workflow.WorkflowError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


def _vibe_payload(session: dict) -> dict:
    payload = copy.deepcopy(session)
    for step, entry in (payload.get("steps") or {}).items():
        entry["artifact"] = vibe_workflow.artifact_preview(step, entry.get("artifact"))
    payload["step_labels"] = vibe_workflow.STEP_LABELS
    payload["step_order"] = vibe_workflow.STEP_ORDER
    payload["running"] = vibe_workflow.is_running(session["session_id"])
    return payload


@router.get("/api/pipelines/vibe/styles")
async def list_vibe_styles():
    return vibe_workflow.get_styles()


@router.get("/api/pipelines/vibe/options")
async def list_vibe_options():
    return vibe_workflow.get_options()


@router.get("/api/pipelines/vibe/sessions")
async def list_vibe_sessions(limit: int = Query(20, ge=1, le=100)):
    sessions = _vibe_call(vibe_workflow.list_sessions, limit)
    return {"sessions": [_vibe_payload(item) for item in sessions]}


@router.post("/api/pipelines/vibe/sessions")
async def create_vibe_session(req: VibeSessionCreateRequest):
    params = req.model_dump(exclude_none=True)
    auto_start = params.pop("auto_start", True)
    session = _vibe_call(vibe_workflow.create_session, params)
    if auto_start:
        session = _vibe_call(vibe_workflow.start_step, session["session_id"], "topic")
    return _vibe_payload(session)


@router.get("/api/pipelines/vibe/sessions/{session_id}")
async def get_vibe_session(session_id: str):
    return _vibe_payload(_vibe_call(vibe_workflow.load_session, session_id))


@router.patch("/api/pipelines/vibe/sessions/{session_id}/params")
async def update_vibe_session_params(session_id: str, req: VibeParamsUpdateRequest):
    return _vibe_payload(_vibe_call(vibe_workflow.update_session_params, session_id, req.params))


@router.delete("/api/pipelines/vibe/sessions/{session_id}")
async def delete_vibe_session(session_id: str):
    _vibe_call(vibe_workflow.delete_session, session_id)
    return {"deleted": True}


@router.post("/api/pipelines/vibe/sessions/{session_id}/cancel")
async def cancel_vibe_session(session_id: str, req: Optional[VibeCancelRequest] = None):
    step = req.step if req else None
    try:
        session = await vibe_workflow.cancel_step(session_id, step)
    except vibe_workflow.WorkflowError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return _vibe_payload(session)


@router.post("/api/pipelines/vibe/sessions/{session_id}/steps/{step}/run")
async def run_vibe_step(
    session_id: str,
    step: str,
    req: Optional[VibeStepRunRequest] = None,
):
    options = req.model_dump(exclude_none=True) if req else {}
    return _vibe_payload(_vibe_call(vibe_workflow.start_step, session_id, step, options))


@router.patch("/api/pipelines/vibe/sessions/{session_id}/steps/{step}")
async def patch_vibe_step(
    session_id: str,
    step: str,
    req: VibeArtifactPatchRequest,
):
    return _vibe_payload(
        _vibe_call(vibe_workflow.patch_step_artifact, session_id, step, req.artifact)
    )


@router.post("/api/pipelines/{pipeline}/tasks")
async def start_generic_pipeline(pipeline: str, req: GenericPipelineRequest):
    normalized = "standard" if pipeline == "quick_create" else pipeline
    return _start_task(normalized, req.params)


@router.get("/api/queue/status")
async def get_queue_status():
    """全局任务队列快照：各类别并发上限、执行中数量与排队列表。

    排队条目尝试用流水线任务元数据补全 pipeline/标题，便于前端辨识；
    沙箱等非流水线任务只展示任务 ID。
    """
    snapshot = task_queue.snapshot()
    for category in snapshot["categories"].values():
        for item in category["waiting"]:
            meta = load_task(item["task_id"])
            if meta:
                item["pipeline"] = meta.get("pipeline")
                item["title"] = (meta.get("input") or {}).get("topic") or meta.get("pipeline")
    return snapshot


@router.get("/api/tasks")
async def get_tasks(limit: int = Query(100, ge=1, le=500), pipeline: Optional[str] = Query(None)):
    tasks = list_tasks(limit=limit, pipeline=pipeline)
    positions = task_queue.positions()
    for task in tasks:
        if task.get("status") == "pending" and task["task_id"] in positions:
            task["queue_position"] = positions[task["task_id"]]
    return {"tasks": tasks}


@router.get("/api/tasks/{task_id}")
async def get_task(task_id: str):
    metadata = load_task(task_id)
    if not metadata:
        raise HTTPException(404, "Task not found")
    if metadata.get("status") == "pending":
        position = task_queue.position(task_id)
        if position:
            metadata["queue_position"] = position
    return metadata


@router.post("/api/tasks/{task_id}/cancel")
async def cancel_task(task_id: str):
    metadata = load_task(task_id)
    if not metadata:
        raise HTTPException(404, "Task not found")
    status = metadata.get("status")
    if status in ("completed", "failed", "cancelled"):
        return metadata

    task_queue.cancel(task_id)
    if status == "pending":
        return mark_cancelled(task_id)

    # 执行中的任务由其协程在收到取消后自行标记；短暂等待以返回最终状态。
    for _ in range(40):
        await asyncio.sleep(0.05)
        fresh = load_task(task_id)
        if not fresh or fresh.get("status") in ("cancelled", "failed", "completed"):
            return fresh or metadata
    fresh = load_task(task_id) or metadata
    if fresh.get("status") == "running":
        return mark_cancelled(task_id)
    return fresh


@router.delete("/api/tasks/{task_id}")
async def remove_task(task_id: str):
    metadata = load_task(task_id)
    if not metadata:
        raise HTTPException(404, "Task not found")
    if metadata.get("status") in ("pending", "running"):
        task_queue.cancel(task_id)
        for _ in range(40):
            await asyncio.sleep(0.05)
            fresh = load_task(task_id)
            if not fresh or fresh.get("status") not in ("pending", "running"):
                break
    if not delete_task(task_id):
        raise HTTPException(404, "Task not found")
    return {"success": True}


@router.get("/api/tasks/{task_id}/events")
async def subscribe_task_events(task_id: str):
    metadata = load_task(task_id)
    if not metadata:
        raise HTTPException(404, "Task not found")
    initial_event = {
        "type": "snapshot",
        "task_id": task_id,
        "status": metadata.get("status"),
        "progress": metadata.get("progress", 0),
    }
    return StreamingResponse(
        task_event_stream(task_id, initial_event=initial_event),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
