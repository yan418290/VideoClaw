"""短剧带货「逐步创作」会话。

与一次性任务（pipelines/runner.py）不同，这里把短剧拆成若干可单独执行、
可编辑产物、可重新生成的步骤，会话状态持久化到 data/short_drama_sessions。
"""

import asyncio
import json
import logging
import os
import shutil
import threading
import uuid
from datetime import datetime
from typing import Any, Optional

from config import settings
from models.config_model import parse_api_model
from models.llm_client import LLM
from prompts.loader import load_prompt

from .api_media import (
    generate_image_api,
    generate_video_api,
    resolve_video_duration_capability,
)
from .short_drama import (
    AI_DRAMA_TYPE,
    DEFAULT_NEGATIVE_PROMPT,
    DEFAULT_VIDEO_RATIO,
    build_cover_prompt,
    build_production_plan,
    build_video_prompt,
    default_beats,
    extract_segment_beats,
    generate_hook_first_frame,
    generate_product_reference_image,
    merge_research,
    normalize_drama_type,
    parse_json_object_response,
    plan_segments,
    repair_proposal,
    research_product,
    resolve_drama_type,
    sanitize_proposal,
    segment_role,
    select_hook,
    validate_proposal,
)
from .workflow_common import cancel_running_step
from .utils import (
    concat_videos,
    copy_input_file,
    extract_last_frame,
    run_blocking,
    write_json,
    write_text,
)

logger = logging.getLogger(__name__)

SESSION_DATA_DIR = os.path.join(settings.CODE_DIR, "data", "short_drama_sessions")
SESSION_RESULT_DIR = os.path.join(settings.RESULT_DIR, "short_drama_session")

STEP_ORDER = ["plan", "research", "proposal", "assets", "video", "package"]
STEP_LABELS = {
    "plan": "分段规划",
    "research": "产品调研",
    "proposal": "创意方案",
    "assets": "视觉素材",
    "video": "分段成片",
    "package": "标题包装",
}
PREREQUISITES = {
    "plan": [],
    "research": ["plan"],
    "proposal": ["plan"],
    "assets": ["proposal"],
    "video": ["plan", "assets"],
    "package": ["proposal", "video"],
}

_session_lock = threading.RLock()
_running_steps: dict[str, str] = {}
_running_tasks: dict[str, asyncio.Task] = {}
_background_tasks: set[asyncio.Task] = set()


class WorkflowError(Exception):
    """可转换为 HTTP 400/409 的会话错误。"""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


def _now() -> str:
    return datetime.now().isoformat()


def _ensure_dirs() -> None:
    os.makedirs(SESSION_DATA_DIR, exist_ok=True)
    os.makedirs(SESSION_RESULT_DIR, exist_ok=True)


def _session_path(session_id: str) -> str:
    return os.path.join(SESSION_DATA_DIR, f"{session_id}.json")


def _output_dir(session_id: str) -> str:
    return os.path.join(SESSION_RESULT_DIR, session_id)


def save_session(session: dict) -> None:
    with _session_lock:
        _ensure_dirs()
        session["updated_at"] = _now()
        path = _session_path(session["session_id"])
        tmp_path = f"{path}.{uuid.uuid4().hex}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as handle:
            json.dump(session, handle, ensure_ascii=False, indent=2)
        os.replace(tmp_path, path)


def load_session(session_id: str) -> dict:
    with _session_lock:
        path = _session_path(session_id)
        if not os.path.exists(path):
            raise WorkflowError(f"会话不存在：{session_id}", 404)
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)


def list_sessions(limit: int = 20) -> list[dict]:
    _ensure_dirs()
    items: list[dict] = []
    for name in os.listdir(SESSION_DATA_DIR):
        if not name.endswith(".json"):
            continue
        try:
            items.append(load_session(name[: -len(".json")]))
        except Exception:
            continue
    items.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return items[: max(1, limit)]


def delete_session(session_id: str) -> None:
    with _session_lock:
        path = _session_path(session_id)
        if os.path.exists(path):
            os.remove(path)
    output_dir = _output_dir(session_id)
    if os.path.exists(output_dir):
        shutil.rmtree(output_dir, ignore_errors=True)


def is_running(session_id: str) -> bool:
    return bool(_running_steps.get(session_id))


def _new_step() -> dict:
    return {
        "status": "pending",
        "artifact": None,
        "warnings": [],
        "error": None,
        "updated_at": None,
    }


def create_session(params: dict) -> dict:
    params = dict(params or {})
    product_name = str(params.get("product_name") or "").strip()
    if not product_name:
        raise WorkflowError("请先填写产品/品牌/店铺名称")
    params["product_name"] = product_name

    session_id = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"
    session = {
        "session_id": session_id,
        "pipeline": "short_drama",
        "mode": "step",
        "params": params,
        "step_order": STEP_ORDER,
        "steps": {step: _new_step() for step in STEP_ORDER},
        "current_step": "plan",
        "output_dir": _output_dir(session_id),
        "created_at": _now(),
        "updated_at": _now(),
    }
    os.makedirs(session["output_dir"], exist_ok=True)
    write_json(os.path.join(session["output_dir"], "request.json"), params)
    save_session(session)
    return session


def _assert_prerequisites(session: dict, step: str) -> None:
    for required in PREREQUISITES[step]:
        if session["steps"][required]["status"] != "completed":
            raise WorkflowError(
                f"请先完成「{STEP_LABELS[required]}」再运行「{STEP_LABELS[step]}」",
                409,
            )


def _invalidate_downstream(session: dict, step: str) -> None:
    start = STEP_ORDER.index(step) + 1
    for later in STEP_ORDER[start:]:
        session["steps"][later] = _new_step()
    session["current_step"] = step


def _set_step(
    session: dict,
    step: str,
    status: str,
    *,
    artifact_data: Optional[Any] = None,
    warnings: Optional[list[str]] = None,
    error: Optional[str] = None,
    replace_artifact: bool = True,
) -> None:
    entry = session["steps"][step]
    entry["status"] = status
    entry["updated_at"] = _now()
    entry["error"] = error
    if replace_artifact:
        entry["artifact"] = artifact_data
    elif artifact_data is not None:
        entry["artifact"] = artifact_data
    if warnings is not None:
        entry["warnings"] = warnings


def start_step(session_id: str, step: str, options: Optional[dict] = None) -> dict:
    if step not in STEP_ORDER:
        raise WorkflowError(f"未知步骤：{step}")
    if _running_steps.get(session_id):
        raise WorkflowError("当前会话有步骤正在运行，请稍候", 409)
    session = load_session(session_id)
    _assert_prerequisites(session, step)

    _invalidate_downstream(session, step)
    _set_step(session, step, "running", artifact_data=session["steps"][step]["artifact"])
    session["current_step"] = step
    save_session(session)
    _running_steps[session_id] = step

    task = asyncio.create_task(_execute_step(session_id, step, options or {}))
    _running_tasks[session_id] = task
    _background_tasks.add(task)

    def _cleanup(done: asyncio.Task) -> None:
        _background_tasks.discard(done)
        if _running_tasks.get(session_id) is done:
            _running_tasks.pop(session_id, None)

    task.add_done_callback(_cleanup)
    return session


async def cancel_step(session_id: str, step: Optional[str] = None) -> dict:
    """取消当前会话正在运行的步骤。"""
    return await cancel_running_step(
        session_id,
        step,
        running_steps=_running_steps,
        running_tasks=_running_tasks,
        load_session=load_session,
        set_step=_set_step,
        save_session=save_session,
        step_labels=STEP_LABELS,
        workflow_error=WorkflowError,
    )


async def _execute_step(session_id: str, step: str, options: dict) -> None:
    try:
        artifact_data, warnings = await _dispatch_step(session_id, step, options)
        session = load_session(session_id)
        _set_step(session, step, "completed", artifact_data=artifact_data, warnings=warnings)
        next_index = STEP_ORDER.index(step) + 1
        if next_index < len(STEP_ORDER):
            session["current_step"] = STEP_ORDER[next_index]
        else:
            session["current_step"] = step
        save_session(session)
    except asyncio.CancelledError:
        logger.info("Short-drama workflow step cancelled: %s/%s", session_id, step)
        try:
            session = load_session(session_id)
            _set_step(
                session,
                step,
                "cancelled",
                error="已取消",
                artifact_data=session["steps"][step].get("artifact"),
            )
            save_session(session)
        except Exception:
            logger.exception("Failed to persist step cancellation: %s/%s", session_id, step)
        raise
    except Exception as exc:  # noqa: BLE001 - 需要把错误回传给前端
        logger.exception("Short-drama workflow step failed: %s/%s", session_id, step)
        try:
            session = load_session(session_id)
            _set_step(session, step, "error", error=str(exc), artifact_data=None)
            save_session(session)
        except Exception:
            logger.exception("Failed to persist step error: %s/%s", session_id, step)
    finally:
        _running_steps.pop(session_id, None)
        if _running_tasks.get(session_id) is asyncio.current_task():
            _running_tasks.pop(session_id, None)


async def _dispatch_step(session_id: str, step: str, options: dict):
    if step == "plan":
        return _step_plan(session_id)
    if step == "research":
        return await _step_research(session_id)
    if step == "proposal":
        return await _step_proposal(session_id, options)
    if step == "assets":
        return await _step_assets(session_id, options)
    if step == "video":
        return await _step_video(session_id, options)
    if step == "package":
        return _step_package(session_id)
    raise WorkflowError(f"未知步骤：{step}")


# ────────────────────────────── 公共解析 ──────────────────────────────


def _require_param(params: dict, key: str) -> str:
    value = str(params.get(key) or "").strip()
    if not value:
        raise WorkflowError(f"缺少参数：{key}")
    return value


def _product_image_path(params: dict) -> Optional[str]:
    value = params.get("product_image_path") or params.get("product_asset")
    return str(value) if value else None


def _build_plan(params: dict) -> dict:
    video_model = _require_param(params, "video_model")
    provider, model_id = parse_api_model(video_model, "video")
    capability = resolve_video_duration_capability(provider, model_id)

    requested_duration = max(1, int(params.get("duration") or 10))
    segment_on_overflow = bool(params.get("segment_on_overflow", True))
    plans = plan_segments(requested_duration, capability)
    if len(plans) > 1 and not segment_on_overflow:
        plans = plans[:1]
    for index, plan in enumerate(plans):
        plan["role"] = segment_role(index, len(plans))

    product_image = _product_image_path(params)
    material_note = (
        "用户已上传产品/店铺素材图片，请参考素材中的产品外观、颜色、招牌、包装等特征进行创作。"
        if product_image
        else "用户未上传素材，请根据产品名称设计其标准外观。"
    )
    requested_type = normalize_drama_type(params.get("drama_type"))
    return {
        "requested_duration": requested_duration,
        "effective_duration": sum(item["duration"] for item in plans),
        "video_ratio": params.get("video_ratio") or DEFAULT_VIDEO_RATIO,
        "drama_type_requested": requested_type,
        "drama_type": requested_type,
        "material_note": material_note,
        "has_product_image": bool(product_image),
        "segment_plan": plans,
        "duration_capability": capability,
    }


def _resolve_plan(session: dict) -> dict:
    plan = session["steps"]["plan"].get("artifact")
    if plan and plan.get("segment_plan"):
        return plan
    return _build_plan(session["params"])


def _segment_lengths(plan: dict) -> list[int]:
    return [int(item["duration"]) for item in plan.get("segment_plan") or []]


# ────────────────────────────── 步骤实现 ──────────────────────────────


def _step_plan(session_id: str):
    session = load_session(session_id)
    plan = _build_plan(session["params"])
    write_json(os.path.join(session["output_dir"], "plan.json"), plan)
    warnings: list[str] = []
    if plan["effective_duration"] != plan["requested_duration"]:
        warnings.append(
            f"目标时长 {plan['requested_duration']} 秒受模型单段上限/档位约束，"
            f"实际生成 {plan['effective_duration']} 秒"
        )
    return plan, warnings


async def _step_research(session_id: str):
    session = load_session(session_id)
    params = session["params"]
    enabled = params.get("enable_research")
    if enabled is None:
        enabled = True
    if not enabled:
        return {}, ["已关闭产品调研，创意方案将仅依据产品名称生成"]

    llm_model = _require_param(params, "llm_model")
    research = await research_product(
        LLM(),
        llm_model,
        params["product_name"],
        (params.get("extra_requirements") or "").strip(),
    )
    if research:
        write_json(os.path.join(session["output_dir"], "research.json"), research)
    return research or {}, []


async def _step_proposal(session_id: str, options: dict):
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    llm_model = _require_param(params, "llm_model")

    research = session["steps"]["research"].get("artifact") or {}
    if not isinstance(research, dict):
        research = {}

    requested_duration = int(plan.get("requested_duration") or params.get("duration") or 10)
    effective_duration = int(plan.get("effective_duration") or requested_duration)
    plans = plan.get("segment_plan") or []
    segment_lengths = _segment_lengths(plan)
    duration_note = str(effective_duration)
    if effective_duration != requested_duration:
        duration_note = (
            f"{effective_duration}（用户期望 {requested_duration} 秒，"
            f"受模型单段上限/档位约束后按 {effective_duration} 秒生成）"
        )

    prompt = (
        load_prompt("pipelines", "short_drama_proposal", "zh")
        .replace("__PRODUCT_NAME__", params["product_name"])
        .replace("__DRAMA_TYPE__", plan.get("drama_type") or AI_DRAMA_TYPE)
        .replace("__MATERIAL_NOTE__", plan.get("material_note") or "无")
        .replace("__EXTRA_REQUIREMENTS__", (params.get("extra_requirements") or "").strip() or "无")
        .replace("__DURATION__", duration_note)
        .replace("__VIDEO_RATIO__", plan.get("video_ratio") or DEFAULT_VIDEO_RATIO)
        .replace("__SEGMENT_PLAN__", json.dumps(plans, ensure_ascii=False))
        .replace("__RESEARCH__", json.dumps(research, ensure_ascii=False) if research else "无")
    )
    instruction = str(options.get("instruction") or "").strip()
    if instruction:
        prompt += f"\n\n# 本次重新生成的额外要求\n{instruction}"

    response = await run_blocking(LLM().query, prompt, model=llm_model)
    proposal = parse_json_object_response(response)
    if not isinstance(proposal, dict):
        raise ValueError("模型返回的创意方案不是 JSON 对象")

    merge_research(proposal, research)
    replacements = sanitize_proposal(proposal)
    fatal, warnings = validate_proposal(proposal, effective_duration, segment_lengths)
    if fatal:
        logger.warning("Short-drama proposal failed QA, repairing: %s", fatal)
        repaired = await repair_proposal(LLM(), llm_model, proposal, fatal)
        if isinstance(repaired, dict):
            proposal = repaired
            replacements += sanitize_proposal(proposal)
            fatal, warnings = validate_proposal(proposal, effective_duration, segment_lengths)
    if fatal:
        raise ValueError("创意方案未通过质检：" + "；".join(fatal))

    proposal["drama_type"] = resolve_drama_type(
        proposal.get("drama_type"), plan.get("drama_type") or AI_DRAMA_TYPE
    )
    proposal["_product_name"] = params["product_name"]
    if replacements:
        warnings = list(warnings) + [f"广告法风险词已自动改写：{item}" for item in replacements]

    write_json(os.path.join(session["output_dir"], "proposal.json"), proposal)
    return proposal, warnings


async def _step_assets(session_id: str, options: dict):
    session = load_session(session_id)
    params = session["params"]
    proposal = session["steps"]["proposal"].get("artifact")
    if not isinstance(proposal, dict) or not proposal:
        raise WorkflowError("创意方案为空，无法生成素材", 409)
    plan = _resolve_plan(session)

    image_model = _require_param(params, "image_model")
    video_ratio = plan.get("video_ratio") or DEFAULT_VIDEO_RATIO
    image_resolution = params.get("image_resolution") or "1080P"
    output_dir = session["output_dir"]
    os.makedirs(output_dir, exist_ok=True)

    previous = session["steps"]["assets"].get("artifact") or {}
    item = str(options.get("item") or "").strip()
    hook_text = select_hook(proposal)

    product_image = previous.get("product_image")
    uploaded = _product_image_path(params)
    if uploaded and not product_image:
        product_image = copy_input_file(uploaded, output_dir, "product")
    product_reference = previous.get("product_reference")
    hook_first_frame = previous.get("hook_first_frame")
    cover = previous.get("cover")

    async def make_reference() -> str:
        path = await generate_product_reference_image(
            proposal, output_dir, session_id, image_model, video_ratio, image_resolution
        )
        return path

    async def make_hook(base_image: Optional[str]) -> Optional[str]:
        if not hook_text:
            return None
        try:
            return await generate_hook_first_frame(
                proposal, output_dir, session_id, image_model, video_ratio, image_resolution, hook_text
            )
        except Exception as exc:  # 首帧失败回退到产品图
            logger.warning("Hook first-frame generation failed: %s", exc)
            return base_image

    async def make_cover() -> str:
        return await run_blocking(
            generate_image_api,
            prompt=build_cover_prompt(proposal, video_ratio, hook_text),
            model=image_model,
            output_dir=output_dir,
            task_id=session_id,
            video_ratio=video_ratio,
            resolution=image_resolution,
        )

    if item == "product_reference":
        if uploaded:
            raise WorkflowError("已使用上传的产品图，无需重新生成产品参考图")
        product_reference = await make_reference()
    elif item == "hook_first_frame":
        hook_first_frame = await make_hook(product_image or product_reference)
    elif item == "cover":
        cover = await make_cover()
    else:
        if not product_image and not product_reference:
            product_reference = await make_reference()
        base_image = product_image or product_reference
        hook_first_frame = await make_hook(base_image)
        cover = await make_cover()

    artifact_data = {
        "product_image": product_image,
        "product_reference": product_reference,
        "hook_first_frame": hook_first_frame,
        "cover": cover,
        "hook_text": hook_text,
        "image_model": image_model,
    }
    if hook_text:
        write_json(
            os.path.join(output_dir, "hook_variants.json"),
            {"hook_variants": proposal.get("hook_variants") or [hook_text]},
        )
    return artifact_data, []


async def _step_video(session_id: str, options: dict):
    session = load_session(session_id)
    params = session["params"]
    proposal = session["steps"]["proposal"].get("artifact")
    assets = session["steps"]["assets"].get("artifact") or {}
    plan = _resolve_plan(session)
    if not isinstance(proposal, dict) or not proposal:
        raise WorkflowError("创意方案为空，无法生成视频", 409)

    video_model = _require_param(params, "video_model")
    video_ratio = plan.get("video_ratio") or DEFAULT_VIDEO_RATIO
    video_resolution = params.get("video_resolution") or params.get("resolution")
    negative_prompt = params.get("negative_prompt") or DEFAULT_NEGATIVE_PROMPT
    output_dir = session["output_dir"]
    plans = plan.get("segment_plan") or []
    effective_duration = int(plan.get("effective_duration") or 0)
    segment_count = len(plans)
    multi_segment = segment_count > 1

    base_image = (
        assets.get("hook_first_frame")
        or assets.get("product_reference")
        or assets.get("product_image")
    )
    if not base_image:
        raise WorkflowError("缺少首帧图片，请先完成视觉素材", 409)

    previous = session["steps"]["video"].get("artifact") or {}
    prev_segments = previous.get("segments") or []
    segment_index = options.get("segment_index")
    regenerate_index = int(segment_index) if segment_index not in (None, "", 0, "0") else None

    warnings: list[str] = []

    async def render_segment(index: int, input_image: str) -> dict:
        seg_duration = int(plans[index]["duration"])
        seg_no = index + 1
        seg_prompt = build_video_prompt(
            proposal,
            video_ratio,
            seg_duration,
            effective_duration,
            index,
            segment_count,
            plans[index].get("role", ""),
            extract_segment_beats(proposal, index),
            video_model,
        )
        prompt_name = "video_prompt.txt" if not multi_segment else f"video_prompt_seg{seg_no}.txt"
        prompt_path = write_text(os.path.join(output_dir, prompt_name), seg_prompt)
        seg_path = os.path.join(
            output_dir, "final.mp4" if not multi_segment else f"segment_{seg_no}.mp4"
        )
        kwargs = dict(
            prompt=seg_prompt,
            model=video_model,
            output_path=seg_path,
            image_path=input_image,
            duration=seg_duration,
            video_ratio=video_ratio,
            video_resolution=video_resolution,
            negative_prompt=negative_prompt,
            watermark=params.get("watermark"),
            prompt_extend=params.get("prompt_extend"),
        )
        try:
            await run_blocking(generate_video_api, **kwargs)
        except Exception as exc:
            logger.warning("Short-drama segment %d retry: %s", seg_no, exc)
            await run_blocking(generate_video_api, **kwargs)
        return {
            "index": seg_no,
            "duration": seg_duration,
            "prompt_path": prompt_path,
            "input_image": input_image,
            "path": seg_path,
        }

    if regenerate_index is not None:
        if regenerate_index < 1 or regenerate_index > segment_count:
            raise WorkflowError(f"分段序号超出范围：{regenerate_index}")
        if len(prev_segments) != segment_count:
            raise WorkflowError("尚无完整分段结果，请先生成全部视频", 409)
        seg = await render_segment(regenerate_index - 1, prev_segments[regenerate_index - 1]["input_image"])
        segments = list(prev_segments)
        segments[regenerate_index - 1] = seg
        warnings.append(
            f"已重新生成第 {regenerate_index} 段；该段之后的衔接画面可能与新片段不一致，必要时请重生成后续段"
        )
    else:
        segments = []
        current_image = base_image
        for index in range(segment_count):
            seg = await render_segment(index, current_image)
            segments.append(seg)
            if index < segment_count - 1:
                tail_path = os.path.join(output_dir, f"segment_{index + 1}_last.jpg")
                try:
                    current_image = await run_blocking(extract_last_frame, seg["path"], tail_path)
                except Exception as exc:
                    logger.warning("Extract tail frame failed for segment %d: %s", index + 1, exc)

    segment_paths = [item["path"] for item in segments]
    if multi_segment:
        final_video_path = os.path.join(output_dir, "final.mp4")
        merged = await run_blocking(concat_videos, segment_paths, final_video_path)
        if not merged:
            warnings.append("ffmpeg 拼接失败，已回退为第一段成片")
            final_video_path = segment_paths[0]
    else:
        final_video_path = segment_paths[0]

    artifact_data = {
        "segments": segments,
        "final_video": final_video_path,
        "segment_count": segment_count,
        "effective_duration": effective_duration,
        "video_ratio": video_ratio,
    }
    return artifact_data, warnings


def _step_package(session_id: str):
    session = load_session(session_id)
    proposal = session["steps"]["proposal"].get("artifact") or {}
    video = session["steps"]["video"].get("artifact") or {}
    plan = _resolve_plan(session)
    output_dir = session["output_dir"]

    titles = [str(item).strip() for item in (proposal.get("titles") or []) if str(item).strip()][:3]
    tags = [str(item).strip() for item in (proposal.get("tags") or []) if str(item).strip()][:12]
    titles_tags = {
        "titles": titles,
        "tags": tags,
        "conversion_line": proposal.get("conversion_line"),
        "product_exposure": proposal.get("product_exposure"),
    }
    titles_tags_path = write_json(os.path.join(output_dir, "titles_tags.json"), titles_tags)
    production_plan = build_production_plan(
        proposal, plan.get("segment_plan") or [], int(plan.get("effective_duration") or 0)
    )
    production_plan_path = write_text(os.path.join(output_dir, "production_plan.md"), production_plan)

    review_path = write_json(os.path.join(output_dir, "review.json"), {
        "requested_duration": plan.get("requested_duration"),
        "effective_duration": plan.get("effective_duration"),
        "duration_capability": plan.get("duration_capability"),
        "segment_plan": plan.get("segment_plan"),
        "drama_type": proposal.get("drama_type"),
        "product_exposure": proposal.get("product_exposure"),
        "conversion_line": proposal.get("conversion_line"),
        "warnings": session["steps"]["proposal"].get("warnings") or [],
    })

    artifact_data = {
        "titles": titles,
        "tags": tags,
        "conversion_line": proposal.get("conversion_line"),
        "product_exposure": proposal.get("product_exposure"),
        "production_plan": production_plan,
        "final_video": video.get("final_video"),
        "files": {
            "titles_tags": titles_tags_path,
            "production_plan": production_plan_path,
            "review": review_path,
        },
    }
    return artifact_data, []


# ────────────────────────────── 产物编辑 ──────────────────────────────


def patch_step_artifact(session_id: str, step: str, artifact_data: Any) -> dict:
    if step not in STEP_ORDER:
        raise WorkflowError(f"未知步骤：{step}")
    if _running_steps.get(session_id):
        raise WorkflowError("步骤运行中，暂不能编辑产物", 409)
    session = load_session(session_id)
    entry = session["steps"][step]

    if step == "plan":
        if not isinstance(artifact_data, dict):
            raise WorkflowError("分段规划必须是 JSON 对象")
        segment_plan = artifact_data.get("segment_plan")
        if not isinstance(segment_plan, list) or not segment_plan:
            raise WorkflowError("segment_plan 不能为空")
        capability = artifact_data.get("duration_capability") or _build_plan(session["params"])[
            "duration_capability"
        ]
        allowed = set(capability.get("values") or [])
        durations: list[int] = []
        for index, item in enumerate(segment_plan):
            try:
                duration = int(item.get("duration"))
            except Exception:
                raise WorkflowError(f"第 {index + 1} 段的 duration 必须是整数")
            if allowed and duration not in allowed:
                raise WorkflowError(
                    f"第 {index + 1} 段时长 {duration} 秒不在模型支持范围 {sorted(allowed)} 内"
                )
            item["index"] = index + 1
            item["duration"] = duration
            item["role"] = item.get("role") or segment_role(index, len(segment_plan))
            durations.append(duration)
        artifact_data["effective_duration"] = sum(durations)
        artifact_data["duration_capability"] = capability

    if step == "proposal":
        if not isinstance(artifact_data, dict):
            raise WorkflowError("创意方案必须是 JSON 对象")
        plan = _resolve_plan(session)
        sanitize_proposal(artifact_data)
        fatal, warnings = validate_proposal(
            artifact_data, int(plan.get("effective_duration") or 0), _segment_lengths(plan)
        )
        if fatal:
            raise WorkflowError("创意方案未通过质检：" + "；".join(fatal))
        artifact_data["_product_name"] = session["params"]["product_name"]
        entry["warnings"] = warnings

    if step == "package":
        if not isinstance(artifact_data, dict):
            raise WorkflowError("包装结果必须是 JSON 对象")
        titles_tags_path = os.path.join(session["output_dir"], "titles_tags.json")
        write_json(titles_tags_path, {
            "titles": artifact_data.get("titles") or [],
            "tags": artifact_data.get("tags") or [],
            "conversion_line": artifact_data.get("conversion_line"),
            "product_exposure": artifact_data.get("product_exposure"),
        })
        if artifact_data.get("production_plan"):
            write_text(
                os.path.join(session["output_dir"], "production_plan.md"),
                str(artifact_data["production_plan"]),
            )
        artifact_data.setdefault("files", {})
        artifact_data["files"]["titles_tags"] = titles_tags_path
        artifact_data["files"]["production_plan"] = os.path.join(
            session["output_dir"], "production_plan.md"
        )

    entry["artifact"] = artifact_data
    entry["status"] = "completed"
    entry["updated_at"] = _now()
    entry["error"] = None
    save_session(session)
    return session


def update_session_params(session_id: str, params: dict) -> dict:
    if _running_steps.get(session_id):
        raise WorkflowError("步骤运行中，暂不能修改参数", 409)
    session = load_session(session_id)
    merged = dict(session.get("params") or {})
    merged.update(params or {})
    if not str(merged.get("product_name") or "").strip():
        raise WorkflowError("产品/品牌/店铺名称不能为空")
    session["params"] = merged
    for step in STEP_ORDER:
        session["steps"][step] = _new_step()
    session["current_step"] = "plan"
    save_session(session)
    return session


def artifact_preview(step: str, artifact_data: Any) -> Any:
    """给前端补充可直接用于 <img>/<video> 的字段；路径本身已包含 /code/。"""
    if not isinstance(artifact_data, dict):
        return artifact_data
    preview = dict(artifact_data)
    if step == "assets":
        preview["preview"] = {
            key: artifact_data.get(key)
            for key in ("product_image", "product_reference", "hook_first_frame", "cover")
            if artifact_data.get(key)
        }
    if step == "video":
        preview["preview"] = {
            "final_video": artifact_data.get("final_video"),
            "segments": [item.get("path") for item in artifact_data.get("segments") or []],
        }
    return preview
