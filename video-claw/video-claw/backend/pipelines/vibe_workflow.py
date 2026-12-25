"""知识创作智能体「逐步创作」会话。

把「一句话 → 成片 → 发布包」拆成 8 个可独立执行、可编辑产物的步骤：
选题 → 制作方案 → 口播稿 → 分镜 → 配音 → 画面资产 → 成片 → 发布包。

会话状态持久化到 data/vibe_sessions，产物写入 RESULT_DIR/vibe_session/<id>。
语言模型使用「知识创作智能体」独立的 API Key（agents.vibe），不复用全局配置。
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

from config import Config, settings
from core.cost_tracker import cost_scope
from models.llm_client import LLM

from .api_media import generate_image_api, generate_video_api
from .tts import generate_tts
from .workflow_common import cancel_running_step
from .utils import (
    concat_audios,
    concat_videos,
    create_static_image_clip,
    media_duration_seconds,
    replace_video_audio,
    run_blocking,
    write_json,
    write_text,
)

logger = logging.getLogger(__name__)

VIBE_DATA_DIR = os.path.join(os.path.dirname(__file__), "vibe_data")
SESSION_DATA_DIR = os.path.join(settings.CODE_DIR, "data", "vibe_sessions")
SESSION_RESULT_DIR = os.path.join(settings.RESULT_DIR, "vibe_session")

STEP_ORDER = ["topic", "plan", "script", "storyboard", "voice", "visuals", "video", "package"]
STEP_LABELS = {
    "topic": "选题定位",
    "plan": "制作方案",
    "script": "口播稿",
    "storyboard": "分镜脚本",
    "voice": "旁白配音",
    "visuals": "画面资产",
    "video": "成片合成",
    "package": "发布包",
}
PREREQUISITES = {
    "topic": [],
    "plan": ["topic"],
    "script": ["plan"],
    "storyboard": ["script"],
    "voice": ["script"],
    "visuals": ["storyboard"],
    "video": ["visuals"],
    "package": ["video"],
}

_step_lock = threading.RLock()
_running_steps: dict[str, str] = {}
_running_tasks: dict[str, asyncio.Task] = {}
_background_tasks: set[asyncio.Task] = set()


class WorkflowError(Exception):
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


# ────────────────────────────── 静态数据 ──────────────────────────────

_DATA_CACHE: dict[str, Any] = {}


def _load_json(name: str) -> dict:
    if name in _DATA_CACHE:
        return _DATA_CACHE[name]
    path = os.path.join(VIBE_DATA_DIR, name)
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    _DATA_CACHE[name] = data
    return data


def get_styles() -> dict:
    return _load_json("styles.json")


def get_options() -> dict:
    return _load_json("options.json")


def _option_item(kind: str, item_id: str) -> dict:
    for entry in get_options().get(kind) or []:
        if str(entry.get("id")) == str(item_id):
            return entry
    return {}


def _style_item(style_key: str) -> dict:
    for entry in get_styles().get("styles") or []:
        if str(entry.get("key")) == str(style_key):
            return entry
    return {}


# ────────────────────────────── 会话持久化 ──────────────────────────────


def save_session(session: dict) -> None:
    with _step_lock:
        _ensure_dirs()
        session["updated_at"] = _now()
        path = _session_path(session["session_id"])
        tmp_path = f"{path}.{uuid.uuid4().hex}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as handle:
            json.dump(session, handle, ensure_ascii=False, indent=2)
        os.replace(tmp_path, path)


def load_session(session_id: str) -> dict:
    with _step_lock:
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
        except Exception:  # noqa: BLE001
            continue
    items.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return items[: max(1, limit)]


def delete_session(session_id: str) -> None:
    with _step_lock:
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
        "cost": None,
        "updated_at": None,
    }


def create_session(params: dict) -> dict:
    params = dict(params or {})
    idea = str(params.get("idea") or params.get("prompt") or "").strip()
    if not idea:
        raise WorkflowError("请先输入一句话选题或创作要求")
    params["idea"] = idea
    params.setdefault("requirements", "")
    params.setdefault("template", "auto")
    params.setdefault("duration", "quick")
    params.setdefault("tier", "basic")
    params.setdefault("style_key", "auto")
    params.setdefault("style_mode", "library")
    params.setdefault("custom_style", {})
    params.setdefault("techniques", [])
    params.setdefault("ratio", "16:9")
    params.setdefault("narration_mode", "voice")
    params.setdefault("tts_provider", "mimo")
    params.setdefault("tts_voice", "mimo_default")
    params.setdefault("tts_speed", 1.0)
    params.setdefault("image_model", "")
    params.setdefault("video_model", "")
    _apply_auto_choice(params)

    session_id = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"
    session = {
        "session_id": session_id,
        "pipeline": "vibe",
        "mode": "step",
        "params": params,
        "step_order": STEP_ORDER,
        "steps": {step: _new_step() for step in STEP_ORDER},
        "current_step": "topic",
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
    cost: Optional[dict] = None,
) -> None:
    entry = session["steps"][step]
    entry["status"] = status
    entry["updated_at"] = _now()
    entry["error"] = error
    entry["artifact"] = artifact_data
    if warnings is not None:
        entry["warnings"] = warnings
    if cost is not None:
        entry["cost"] = cost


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
        scope = None
        with cost_scope(f"vibe:{step}") as scope:
            artifact_data, warnings = await _dispatch_step(session_id, step, options)
        cost = scope.to_dict() if scope is not None else None
        session = load_session(session_id)
        _set_step(session, step, "completed", artifact_data=artifact_data, warnings=warnings, cost=cost)
        next_index = STEP_ORDER.index(step) + 1
        session["current_step"] = STEP_ORDER[next_index] if next_index < len(STEP_ORDER) else step
        save_session(session)
    except asyncio.CancelledError:
        logger.info("Vibe workflow step cancelled: %s/%s", session_id, step)
        try:
            session = load_session(session_id)
            _set_step(session, step, "cancelled", error="已取消", artifact_data=session["steps"][step].get("artifact"))
            save_session(session)
        except Exception:  # noqa: BLE001
            logger.exception("Failed to persist step cancellation: %s/%s", session_id, step)
        raise
    except Exception as exc:  # noqa: BLE001
        logger.exception("Vibe workflow step failed: %s/%s", session_id, step)
        try:
            session = load_session(session_id)
            _set_step(session, step, "error", error=str(exc), artifact_data=None)
            save_session(session)
        except Exception:  # noqa: BLE001
            logger.exception("Failed to persist step error: %s/%s", session_id, step)
    finally:
        _running_steps.pop(session_id, None)
        if _running_tasks.get(session_id) is asyncio.current_task():
            _running_tasks.pop(session_id, None)


async def _dispatch_step(session_id: str, step: str, options: dict):
    if step == "topic":
        return await _step_topic(session_id, options)
    if step == "plan":
        return _step_plan(session_id)
    if step == "script":
        return await _step_script(session_id, options)
    if step == "storyboard":
        return await _step_storyboard(session_id, options)
    if step == "voice":
        return await _step_voice(session_id)
    if step == "visuals":
        return await _step_visuals(session_id, options)
    if step == "video":
        return await _step_video(session_id, options)
    if step == "package":
        return await _step_package(session_id, options)
    raise WorkflowError(f"未知步骤：{step}")


# ────────────────────────────── 语言模型 ──────────────────────────────


def _chat(prompt: str, system: str = "你是知识类短视频的内容导演，只输出严格 JSON。") -> str:
    """走全项目统一的模型路由（免费版 > 全局 API > 智能体单独配置）。"""
    model = Config.resolve_model((Config.VIBE_MODEL or "").strip() or "deepseek-v4-pro", "text")
    legacy_keys = any(
        getattr(Config, name, "")
        for name in (
            "GEMINI_API_KEY",
            "OPENAI_API_KEY",
            "DEEPSEEK_API_KEY",
            "DASHSCOPE_API_KEY",
            "ARK_API_KEY",
            "ZHIPU_API_KEY",
            "MINIMAX_API_KEY",
            "HUNYUAN_API_KEY",
            "STEPFUN_API_KEY",
        )
    )
    if not Config.get_model_route(model, "text") and not legacy_keys:
        raise RuntimeError(
            "尚未配置可用的文本模型 API Key，请前往「设置 → 全局 API 配置」或「Vibe知识大赏单独配置」填写后重试，也可启用免费版。"
        )
    content = (LLM().query(f"{system}\n\n{prompt}", model=model) or "").strip()
    if not content:
        raise RuntimeError("Vibe知识大赏 返回了空内容，请稍后重试。")
    return content


def _extract_json(text: str) -> dict:
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = raw.strip("`")
        if raw.lower().startswith("json"):
            raw = raw[4:]
    start = raw.find("{")
    end = raw.rfind("}")
    if start >= 0 and end > start:
        raw = raw[start : end + 1]
    try:
        data = json.loads(raw)
    except Exception as exc:  # noqa: BLE001
        raise WorkflowError(f"模型返回内容不是合法 JSON：{exc}")
    if not isinstance(data, dict):
        raise WorkflowError("模型返回内容不是 JSON 对象")
    return data


# ────────────────────────────── 公共参数 ──────────────────────────────


def _as_list(value: Any) -> list:
    return value if isinstance(value, list) else []


def _text(value: Any, fallback: str = "") -> str:
    text = str(value or "").strip()
    return text or fallback


def _duration_option(params: dict) -> dict:
    item = _option_item("durations", params.get("duration") or "quick")
    return item or (get_options().get("durations") or [{}])[0]


def _tier_option(params: dict) -> dict:
    item = _option_item("tiers", params.get("tier") or "basic")
    return item or (get_options().get("tiers") or [{}])[0]


def _is_auto(value: Any) -> bool:
    return str(value or "").strip().lower() in ("", "auto", "any", "不限")


def _auto_text(params: dict) -> str:
    parts = [str(params.get("idea") or ""), str(params.get("requirements") or "")]
    custom = params.get("custom_style") or {}
    if isinstance(custom, dict):
        parts.extend(str(value or "") for value in custom.values())
    return " ".join(parts).lower()


def _pick_style_key(params: dict) -> str:
    """「不限」时按用户填写的选题与要求匹配最合适的风格。"""
    styles = get_styles().get("styles") or []
    text = _auto_text(params)
    best_key, best_score = "", 0
    for style in styles:
        score = 0
        for keyword in style.get("keywords") or []:
            if keyword and str(keyword).lower() in text:
                score += 3
        for token in str(style.get("fit") or "").split("·"):
            token = token.strip().lower()
            if len(token) >= 2 and token in text:
                score += 2
        name = str(style.get("name") or "").strip().lower()
        if len(name) >= 2 and name in text:
            score += 4
        if score > best_score:
            best_key, best_score = str(style.get("key") or ""), score
    return best_key or (str(styles[0].get("key")) if styles else "gufeng")


def _pick_template_id(params: dict, style_key: str) -> str:
    """「不限」时优先在该风格适合的母版里，按用户填写的要求匹配最合适的结构。"""
    templates = get_options().get("templates") or []
    all_ids = [str(tpl.get("id")) for tpl in templates]
    style = _style_item(style_key)
    ordered = [str(tid) for tid in (style.get("templates") or []) if str(tid) in all_ids]
    if not ordered:
        ordered = all_ids
    text = _auto_text(params)
    best_id, best_score = "", 0
    for tid in ordered:
        tpl = _option_item("templates", tid)
        score = 0
        for token in str(tpl.get("fit") or "").split("、"):
            token = token.strip().lower()
            if len(token) >= 2 and token in text:
                score += 2
        name = str(tpl.get("name") or "").strip().lower()
        if name and name in text:
            score += 5
        if score > best_score:
            best_id, best_score = tid, score
    return best_id or (ordered[0] if ordered else "A")


def _apply_auto_choice(params: dict) -> None:
    if params.get("style_mode") == "library" and _is_auto(params.get("style_key")):
        params["style_key"] = _pick_style_key(params)
    if _is_auto(params.get("template")):
        style_key = params.get("style_key") if not _is_auto(params.get("style_key")) else _pick_style_key(params)
        params["template"] = _pick_template_id(params, str(style_key))


def _template_option(params: dict) -> dict:
    tid = str(params.get("template") or "auto")
    if _is_auto(tid):
        style_key = params.get("style_key") if not _is_auto(params.get("style_key")) else _pick_style_key(params)
        tid = _pick_template_id(params, str(style_key))
    item = _option_item("templates", tid)
    return item or (get_options().get("templates") or [{}])[0]


def _style_summary(params: dict) -> dict:
    key = params.get("style_key") or ""
    if _is_auto(key):
        key = _pick_style_key(params)
    style = _style_item(key)
    mode = params.get("style_mode") or "library"
    custom = params.get("custom_style") or {}
    if mode == "blank":
        name = "空白自填"
    elif mode == "remix" and style:
        name = f"{style.get('name')} · 品牌改版"
    else:
        name = style.get("name") or "自定义"
    return {
        "mode": mode,
        "key": style.get("key") if mode != "blank" else None,
        "name": name,
        "one": style.get("one") or "",
        "prompt": style.get("prompt") or "",
        "custom": custom if isinstance(custom, dict) else {},
    }


def _style_prompt_block(params: dict) -> str:
    summary = _style_summary(params)
    lines = [f"视觉风格：{summary['name']}"]
    if summary["one"]:
        lines.append(f"风格描述：{summary['one']}")
    if summary.get("prompt"):
        lines.append(f"风格要点：{summary['prompt'][:400]}")
    custom = summary.get("custom") or {}
    if custom:
        parts = [f"{key}={value}" for key, value in custom.items() if value]
        if parts:
            lines.append("品牌定制：" + "，".join(parts))
    techniques = [_option_item("techniques", item).get("name") for item in _as_list(params.get("techniques"))]
    techniques = [item for item in techniques if item]
    if techniques:
        lines.append("表现手法：" + "、".join(techniques))
    ratio = _option_item("ratios", params.get("ratio") or "16:9")
    lines.append(f"画幅：{ratio.get('name') or params.get('ratio') or '16:9'}")
    return "\n".join(lines)


def _shot_target(plan: dict) -> int:
    panels = str(plan.get("panels") or "")
    digits = [int(part) for part in panels.replace("–", "-").split("-") if part.strip().isdigit()]
    if digits:
        return max(4, digits[-1])
    return 8


def _first_int(value, default: int = 0) -> int:
    digits = "".join(ch if ch.isdigit() else " " for ch in str(value or ""))
    numbers = [int(part) for part in digits.split() if part]
    return numbers[0] if numbers else default


def _build_beats(params: dict) -> list[dict]:
    duration = _duration_option(params)
    template = _template_option(params)
    total = int(duration.get("seconds") or 60)
    beats = []
    for index, beat in enumerate(template.get("beats") or []):
        seconds = max(2, round(total * float(beat.get("percent") or 0) / 100))
        beats.append({
            "index": index + 1,
            "role": beat.get("role") or f"第 {index + 1} 段",
            "desc": beat.get("desc") or "",
            "seconds": seconds,
        })
    diff = total - sum(item["seconds"] for item in beats)
    if beats and diff:
        beats[-1]["seconds"] = max(2, beats[-1]["seconds"] + diff)
    return beats


def _build_plan(params: dict) -> dict:
    duration = _duration_option(params)
    tier = _tier_option(params)
    template = _template_option(params)
    beats = _build_beats(params)
    total = sum(item["seconds"] for item in beats) or int(duration.get("seconds") or 60)
    panels = _shot_target({"panels": duration.get("panels")})
    image_count = {
        "basic": max(1, min(len(beats), 4)),
        "enhanced_light": max(4, min(panels, 8)),
        "enhanced_std": panels,
        "enhanced_pro": panels,
    }.get(str(tier.get("id")), panels)
    video_count = panels if tier.get("id") == "enhanced_pro" else 0

    quote = {
        "llm_steps": 5,
        "images": image_count,
        "videos": video_count,
        "tts_chars": _first_int(duration.get("words"), 400) if params.get("narration_mode") != "silent" else 0,
        "note": "报价为调用量预估，实际费用以各模型账单为准。",
    }
    return {
        "idea": params.get("idea"),
        "requirements": params.get("requirements") or "",
        "template": template.get("id"),
        "template_name": template.get("name"),
        "duration_id": duration.get("id"),
        "duration_name": duration.get("name"),
        "duration_range": duration.get("range"),
        "duration_seconds": total,
        "panels": duration.get("panels"),
        "words": duration.get("words"),
        "depth": duration.get("depth"),
        "tier": tier.get("id"),
        "tier_name": tier.get("name"),
        "tier_desc": tier.get("desc"),
        "ratio": params.get("ratio") or "16:9",
        "narration_mode": params.get("narration_mode") or "voice",
        "style": _style_summary(params),
        "beats": beats,
        "quote": quote,
        "total_shots": panels,
    }


def _resolve_plan(session: dict) -> dict:
    plan = session["steps"]["plan"].get("artifact")
    if isinstance(plan, dict) and plan.get("beats"):
        return plan
    return _build_plan(session["params"])


def _shot_slots(plan: dict) -> list[dict]:
    total = int(plan.get("duration_seconds") or 60)
    target = max(4, int(plan.get("total_shots") or 8))
    beats = plan.get("beats") or []
    if not beats:
        beats = [{"index": 1, "role": "主线", "seconds": total, "desc": ""}]

    # 先按节拍时长比例分配镜头数，再微调时长
    counts = []
    remaining = target
    for index, beat in enumerate(beats):
        if index == len(beats) - 1:
            counts.append(max(1, remaining))
        else:
            share = max(1, round(target * (beat.get("seconds") or 1) / total))
            share = min(share, remaining - (len(beats) - index - 1))
            counts.append(max(1, share))
            remaining -= share
    if sum(counts) != target and counts:
        counts[-1] += target - sum(counts)

    slots = []
    for beat, count in zip(beats, counts):
        base = max(2, round((beat.get("seconds") or total) / max(1, count)))
        for offset in range(count):
            slots.append({
                "index": len(slots) + 1,
                "beat_index": beat.get("index") or 1,
                "beat_role": beat.get("role") or "",
                "seconds": base,
            })
    return slots


# ────────────────────────────── 步骤实现 ──────────────────────────────


async def _step_topic(session_id: str, options: dict) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _build_plan(params)
    instruction = _text(options.get("instruction"))
    prompt = f"""你是知识类短视频的选题策划。请围绕下面的一句话选题，给出一个适合{plan['duration_range']}知识短片的选题定位。

一句话选题：{params.get('idea')}
额外要求：{params.get('requirements') or '无'}
{_style_prompt_block(params)}
母版结构：{plan['template_name']}（{plan['template']}）
目标时长：{plan['duration_range']}，约 {plan['duration_seconds']} 秒
{('本轮补充要求：' + instruction) if instruction else ''}

只输出严格 JSON：
{{
  "title": "最终选题标题（不超过 24 字）",
  "angle": "切入角度（一句话）",
  "hook": "开场 3 秒钩子",
  "key_points": ["关键点1", "关键点2", "关键点3"],
  "audience": "目标观众",
  "takeaway": "观众看完能带走的一句话结论",
  "search_intent": "对应的搜索意图关键词"
}}"""
    data = _extract_json(await run_blocking(_chat, prompt))
    artifact = {
        "title": _text(data.get("title"), params.get("idea")),
        "angle": _text(data.get("angle")),
        "hook": _text(data.get("hook")),
        "key_points": [str(item) for item in _as_list(data.get("key_points")) if str(item).strip()][:6],
        "audience": _text(data.get("audience")),
        "takeaway": _text(data.get("takeaway")),
        "search_intent": _text(data.get("search_intent")),
        "idea": params.get("idea"),
        "template": plan["template"],
        "template_name": plan["template_name"],
        "style": plan["style"],
        "duration_range": plan["duration_range"],
    }
    write_json(os.path.join(session["output_dir"], "topic.json"), artifact)
    warnings = []
    if not artifact["key_points"]:
        warnings.append("选题关键点为空，建议在口播稿步骤补充要点")
    return artifact, warnings


def _step_plan(session_id: str) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    plan = _build_plan(session["params"])
    write_json(os.path.join(session["output_dir"], "plan.json"), plan)
    warnings: list[str] = []
    if plan["narration_mode"] == "silent":
        warnings.append("已选择无旁白版：不会生成配音，成片仅保留画面与字幕")
    if not session["params"].get("image_model"):
        warnings.append("未选择图片模型，画面资产步骤将无法生成配图")
    return plan, warnings


async def _step_script(session_id: str, options: dict) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    topic = session["steps"]["topic"].get("artifact") or {}
    instruction = _text(options.get("instruction"))

    beat_lines = "\n".join(
        f"{beat['index']}. {beat['role']}（约 {beat['seconds']} 秒）：{beat.get('desc') or ''}"
        for beat in plan.get("beats") or []
    )
    prompt = f"""你是知识类短视频的撰稿人。请按给定的节拍结构写一版可以直接配音的中文口播稿。

选题：{topic.get('title') or params.get('idea')}
角度：{topic.get('angle') or ''}
钩子：{topic.get('hook') or ''}
关键点：{'、'.join(topic.get('key_points') or []) or '无'}
结论：{topic.get('takeaway') or ''}
额外要求：{params.get('requirements') or '无'}
{_style_prompt_block(params)}

节拍结构：
{beat_lines}

要求：
1. 每个节拍对应一条口播，口语化、有节奏，不要书面腔。
2. 总字数控制在 {plan.get('words')} 字左右，语速约每秒 4 字。
3. 每条必须给出画面上的大字（on_screen_text，不超过 14 字）。
{('4. 本轮补充要求：' + instruction) if instruction else ''}

只输出严格 JSON：
{{
  "beats": [
    {{"index": 1, "role": "节拍名", "narration": "这一段的口播", "on_screen_text": "画面大字", "seconds": 8}}
  ],
  "delivery_note": "整体语气与节奏提示"
}}"""
    data = _extract_json(await run_blocking(_chat, prompt))
    raw_beats = _as_list(data.get("beats"))
    slots = plan.get("beats") or []
    beats = []
    for index, slot in enumerate(slots):
        item = raw_beats[index] if index < len(raw_beats) and isinstance(raw_beats[index], dict) else {}
        narration = _text(item.get("narration"))
        beats.append({
            "index": index + 1,
            "role": _text(item.get("role"), slot.get("role") or ""),
            "narration": narration,
            "on_screen_text": _text(item.get("on_screen_text")),
            "seconds": int(item.get("seconds") or slot.get("seconds") or 5),
        })
    full_script = "\n".join(item["narration"] for item in beats if item["narration"])
    artifact = {
        "beats": beats,
        "full_script": full_script,
        "word_count": len(full_script.replace(" ", "")),
        "delivery_note": _text(data.get("delivery_note")),
        "narration_mode": plan.get("narration_mode"),
    }
    write_json(os.path.join(session["output_dir"], "script.json"), artifact)
    write_text(os.path.join(session["output_dir"], "script.txt"), full_script)
    warnings = []
    if plan.get("narration_mode") != "silent" and not full_script:
        raise WorkflowError("口播稿为空，请重试或补充更多要求")
    missing = [str(item["index"]) for item in beats if not item["narration"]]
    if missing and plan.get("narration_mode") != "silent":
        warnings.append(f"第 {'、'.join(missing)} 段口播为空，可在分镜编辑器补充")
    return artifact, warnings


async def _step_storyboard(session_id: str, options: dict) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    script = session["steps"]["script"].get("artifact") or {}
    instruction = _text(options.get("instruction"))
    slots = _shot_slots(plan)
    script_beats = {int(item["index"]): item for item in script.get("beats") or [] if item.get("index")}

    slot_lines = "\n".join(
        f"{slot['index']}. 节拍 {slot['beat_index']}｜{slot['beat_role']}｜约 {slot['seconds']} 秒｜口播："
        f"{(script_beats.get(int(slot['beat_index'])) or {}).get('narration', '')[:60]}"
        for slot in slots
    )
    prompt = f"""你是知识类短视频的分镜师。请为下面每一个镜头写出画面与运镜。

{_style_prompt_block(params)}
母版：{plan.get('template_name')}

镜头列表（必须逐条输出，数量与顺序保持一致）：
{slot_lines}

要求：
1. 每拍的 visual 写清「画面主体 + 构图 + 关键道具」，可直接用于文生图。
2. camera 写运镜（推、拉、摇、移、固定、转场）。
3. image_prompt 是给文生图模型的英文提示词，需包含视觉风格关键词。
4. text_overlay 是画面上出现的文字，可为空。
{('5. 本轮补充要求：' + instruction) if instruction else ''}

只输出严格 JSON：
{{
  "shots": [
    {{"index": 1, "visual": "画面描述", "camera": "运镜", "image_prompt": "english prompt", "text_overlay": "画面文字"}}
  ]
}}"""
    data = _extract_json(await run_blocking(_chat, prompt))
    raw_shots = _as_list(data.get("shots"))
    shots = []
    for index, slot in enumerate(slots):
        item = raw_shots[index] if index < len(raw_shots) and isinstance(raw_shots[index], dict) else {}
        beat = script_beats.get(int(slot["beat_index"])) or {}
        shots.append({
            "index": index + 1,
            "beat_index": slot["beat_index"],
            "duration": slot["seconds"],
            "visual": _text(item.get("visual")),
            "camera": _text(item.get("camera"), "固定"),
            "text_overlay": _text(item.get("text_overlay"), beat.get("on_screen_text") or ""),
            "image_prompt": _text(item.get("image_prompt")),
            "narration": beat.get("narration") or "",
        })
    artifact = {
        "shots": shots,
        "total_duration": sum(item["duration"] for item in shots),
        "style": plan.get("style"),
        "ratio": plan.get("ratio"),
    }
    write_json(os.path.join(session["output_dir"], "storyboard.json"), artifact)
    warnings = [f"第 {item['index']} 拍缺少画面描述" for item in shots if not item["visual"]]
    return artifact, warnings


async def _step_voice(session_id: str) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    script = session["steps"]["script"].get("artifact") or {}
    beats = script.get("beats") or []
    warnings: list[str] = []

    if plan.get("narration_mode") == "silent":
        artifact = {"audios": [], "total_seconds": 0, "skipped": True, "note": "无旁白版，跳过配音"}
        write_json(os.path.join(session["output_dir"], "voice.json"), artifact)
        return artifact, ["无旁白版：已跳过配音"]

    output_dir = session["output_dir"]
    audios = []
    total = 0.0
    for beat in beats:
        narration = _text(beat.get("narration"))
        if not narration:
            continue
        path = os.path.join(output_dir, f"voice_beat_{int(beat['index']):02d}.mp3")
        await generate_tts(
            narration,
            path,
            provider=params.get("tts_provider") or "mimo",
            voice=params.get("tts_voice") or "mimo_default",
            speed=float(params.get("tts_speed") or 1.0),
            model=params.get("tts_model") or None,
        )
        seconds = await run_blocking(media_duration_seconds, path) or 0
        total += float(seconds or 0)
        audios.append({
            "index": int(beat["index"]),
            "text": narration,
            "path": path,
            "seconds": round(float(seconds or 0), 2),
        })
    artifact = {
        "audios": audios,
        "total_seconds": round(total, 2),
        "provider": params.get("tts_provider") or "mimo",
        "voice": params.get("tts_voice") or "mimo_default",
        "note": "",
    }
    write_json(os.path.join(session["output_dir"], "voice.json"), artifact)
    if not audios:
        raise WorkflowError("没有可配音的口播内容，请先完善口播稿")
    target_seconds = float(plan.get("duration_seconds") or 60)
    if abs(total - target_seconds) > max(15, target_seconds * 0.35):
        warnings.append(f"配音总时长 {round(total, 1)} 秒与目标 {plan.get('duration_seconds')} 秒差距较大")
    return artifact, warnings


async def _step_visuals(session_id: str, options: dict) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    board = session["steps"]["storyboard"].get("artifact") or {}
    shots = board.get("shots") or []
    if not shots:
        raise WorkflowError("分镜为空，请先生成分镜脚本", 409)
    image_model = _text(params.get("image_model"))
    if not image_model:
        raise WorkflowError("未配置图片模型，请返回创建页选择图片模型后重试", 409)

    previous = session["steps"]["visuals"].get("artifact") or {}
    prev_images = {int(item["index"]): item for item in previous.get("images") or [] if item.get("index")}
    item_index = options.get("item")
    only_index = int(item_index) if str(item_index or "").isdigit() else None

    tier = _tier_option(params)
    limit = {
        "basic": 4,
        "enhanced_light": 8,
        "enhanced_std": len(shots),
        "enhanced_pro": len(shots),
    }.get(str(tier.get("id")), len(shots))
    targets = shots[: max(1, min(len(shots), limit))]

    output_dir = session["output_dir"]
    warnings: list[str] = []
    images = []
    for shot in shots:
        index = int(shot["index"])
        if index in prev_images and only_index != index:
            images.append(prev_images[index])
            continue
        if only_index is not None and index != only_index:
            continue
        selected = any(int(item["index"]) == index for item in targets)
        if not selected:
            continue
        prompt = shot.get("image_prompt") or shot.get("visual") or params.get("idea")
        prompt = (
            f"{prompt}. Visual style: {plan.get('style', {}).get('name')}, "
            f"{plan.get('style', {}).get('prompt', '')[:160]}. Aspect ratio {params.get('ratio') or '16:9'}."
        )
        path = await run_blocking(
            generate_image_api,
            prompt=prompt,
            model=image_model,
            output_dir=output_dir,
            task_id=session_id,
            video_ratio=params.get("ratio") or "16:9",
            resolution=params.get("image_resolution") or "1080P",
        )
        images.append({
            "index": index,
            "path": path,
            "prompt": prompt,
            "visual": shot.get("visual") or "",
            "text_overlay": shot.get("text_overlay") or "",
            "duration": shot.get("duration"),
        })
    images.sort(key=lambda item: int(item["index"]))
    if only_index is not None and not images:
        raise WorkflowError(f"未找到第 {only_index} 拍的画面")

    skipped = [int(item["index"]) for item in shots if int(item["index"]) not in {int(x["index"]) for x in images}]
    if skipped:
        warnings.append(f"当前档位只生成关键镜头配图，第 {'、'.join(map(str, skipped))} 拍将使用上一帧或纯色底图")
    artifact = {
        "images": images,
        "image_model": image_model,
        "tier": tier.get("id"),
        "tier_name": tier.get("name"),
        "count": len(images),
    }
    write_json(os.path.join(output_dir, "visuals.json"), artifact)
    return artifact, warnings


async def _step_video(session_id: str, options: dict) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    board = session["steps"]["storyboard"].get("artifact") or {}
    visuals = session["steps"]["visuals"].get("artifact") or {}
    voice = session["steps"]["voice"].get("artifact") or {}
    shots = board.get("shots") or []
    images = {int(item["index"]): item for item in visuals.get("images") or [] if item.get("index")}
    if not shots:
        raise WorkflowError("分镜为空，无法合成成片", 409)
    if not images:
        raise WorkflowError("画面资产为空，请先完成画面生成", 409)

    video_model = _text(params.get("video_model"))
    tier = _tier_option(params)
    ratio = params.get("ratio") or "16:9"
    output_dir = session["output_dir"]
    warnings: list[str] = []
    segments: list[dict] = []
    last_image: Optional[str] = None
    use_video = bool(video_model) and tier.get("id") == "enhanced_pro"

    for shot in shots:
        index = int(shot["index"])
        image = images.get(index, {}).get("path") or last_image
        seconds = max(2, int(shot.get("duration") or 4))
        seg_path = os.path.join(output_dir, f"clip_{index:02d}.mp4")
        mode = "still"
        if image:
            last_image = image
            if use_video:
                try:
                    await run_blocking(
                        generate_video_api,
                        prompt=(shot.get("image_prompt") or shot.get("visual") or "")[:600],
                        model=video_model,
                        output_path=seg_path,
                        image_path=image,
                        duration=min(10, seconds),
                        video_ratio=ratio,
                        video_resolution=params.get("video_resolution") or None,
                    )
                    mode = "i2v"
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Vibe shot %d video generation failed, fallback to still: %s", index, exc)
                    warnings.append(f"第 {index} 拍图生视频失败，已回退为静态推拉镜头")
            if mode == "still":
                await run_blocking(
                    create_static_image_clip,
                    image,
                    None,
                    seg_path,
                    video_ratio=ratio,
                    duration=float(seconds),
                )
        else:
            continue
        segments.append({
            "index": index,
            "duration": seconds,
            "path": seg_path,
            "mode": mode,
            "image": image,
        })

    if not segments:
        raise WorkflowError("没有可用的镜头，请先补充画面资产", 409)

    base_path = os.path.join(output_dir, "final_silent.mp4")
    final_path = os.path.join(output_dir, "final.mp4")
    if len(segments) > 1:
        merged = await run_blocking(concat_videos, [item["path"] for item in segments], base_path)
        if not merged:
            warnings.append("ffmpeg 拼接失败，已回退为第一段")
            base_path = segments[0]["path"]
    else:
        base_path = segments[0]["path"]

    has_audio = False
    audio_paths = [item["path"] for item in voice.get("audios") or [] if item.get("path")]
    if audio_paths and plan.get("narration_mode") != "silent":
        merged_audio = os.path.join(output_dir, "narration.mp3")
        audio_ok = await run_blocking(concat_audios, audio_paths, merged_audio)
        if audio_ok:
            try:
                final_path = await run_blocking(replace_video_audio, base_path, merged_audio, final_path)
                has_audio = True
            except Exception as exc:  # noqa: BLE001
                logger.warning("Vibe replace audio failed: %s", exc)
                warnings.append("音轨合并失败，成片未包含旁白，可单独下载配音")
        else:
            warnings.append("配音拼接失败，成片未包含旁白")
    if not has_audio:
        if base_path != final_path and os.path.exists(base_path):
            shutil.copyfile(base_path, final_path)

    duration = await run_blocking(media_duration_seconds, final_path)
    artifact = {
        "final_video": final_path,
        "segments": segments,
        "segment_count": len(segments),
        "duration": round(float(duration or 0), 2),
        "has_audio": has_audio,
        "video_ratio": ratio,
        "mode": "i2v" if use_video else "still",
        "video_model": video_model,
    }
    write_json(os.path.join(output_dir, "video.json"), artifact)
    return artifact, warnings


async def _step_package(session_id: str, options: dict) -> tuple[dict, list[str]]:
    session = load_session(session_id)
    params = session["params"]
    plan = _resolve_plan(session)
    topic = session["steps"]["topic"].get("artifact") or {}
    script = session["steps"]["script"].get("artifact") or {}
    board = session["steps"]["storyboard"].get("artifact") or {}
    video = session["steps"]["video"].get("artifact") or {}
    instruction = _text(options.get("instruction"))

    captions = []
    cursor = 0.0
    for shot in board.get("shots") or []:
        seconds = float(shot.get("duration") or 0)
        captions.append({
            "index": shot.get("index"),
            "start": round(cursor, 2),
            "end": round(cursor + seconds, 2),
            "text": shot.get("text_overlay") or "",
            "narration": shot.get("narration") or "",
        })
        cursor += seconds

    prompt = f"""你是知识类短视频的运营编辑。请为成片生成发布包。

标题方向：{topic.get('title') or params.get('idea')}
核心结论：{topic.get('takeaway') or ''}
角度：{topic.get('angle') or ''}
目标观众：{topic.get('audience') or ''}
额外要求：{params.get('requirements') or '无'}
{('本轮补充要求：' + instruction) if instruction else ''}

只输出严格 JSON：
{{
  "titles": ["备选标题1", "备选标题2", "备选标题3"],
  "cover_text": "封面大字（不超过 12 字）",
  "description": "简介（80 字以内）",
  "topics": ["话题1", "话题2", "话题3", "话题4"],
  "pinned_comment": "置顶评论"
}}"""
    data = _extract_json(await run_blocking(_chat, prompt))
    titles = [str(item).strip() for item in _as_list(data.get("titles")) if str(item).strip()][:3]
    artifact = {
        "title": titles[0] if titles else topic.get("title"),
        "titles": titles,
        "cover_text": _text(data.get("cover_text"), topic.get("title") or ""),
        "description": _text(data.get("description")),
        "topics": [str(item).strip().lstrip("#") for item in _as_list(data.get("topics")) if str(item).strip()][:8],
        "pinned_comment": _text(data.get("pinned_comment")),
        "captions": captions,
        "final_video": video.get("final_video"),
        "duration": video.get("duration"),
        "style": plan.get("style"),
        "template_name": plan.get("template_name"),
        "tier_name": plan.get("tier_name"),
        "narration_mode": plan.get("narration_mode"),
    }
    output_dir = session["output_dir"]
    files = {
        "package": write_json(os.path.join(output_dir, "package.json"), artifact),
        "script": write_text(
            os.path.join(output_dir, "script.txt"),
            script.get("full_script") or "",
        ),
        "storyboard": write_json(
            os.path.join(output_dir, "storyboard.json"),
            board,
        ),
    }
    artifact["files"] = files
    write_json(os.path.join(output_dir, "package.json"), artifact)
    warnings = []
    if not artifact["topics"]:
        warnings.append("话题标签为空，可手动补充")
    return artifact, warnings


# ────────────────────────────── 产物编辑 ──────────────────────────────


def patch_step_artifact(session_id: str, step: str, artifact_data: Any) -> dict:
    if step not in STEP_ORDER:
        raise WorkflowError(f"未知步骤：{step}")
    if _running_steps.get(session_id):
        raise WorkflowError("步骤运行中，暂不能编辑产物", 409)
    if not isinstance(artifact_data, dict):
        raise WorkflowError("步骤产物必须是 JSON 对象")
    session = load_session(session_id)
    entry = session["steps"][step]
    output_dir = session["output_dir"]

    if step == "script":
        beats = artifact_data.get("beats")
        if not isinstance(beats, list) or not beats:
            raise WorkflowError("口播稿的 beats 不能为空")
        full_script = "\n".join(
            str(item.get("narration") or "").strip()
            for item in beats
            if isinstance(item, dict) and str(item.get("narration") or "").strip()
        )
        artifact_data["full_script"] = full_script
        artifact_data["word_count"] = len(full_script.replace(" ", ""))
        write_text(os.path.join(output_dir, "script.txt"), full_script)
        write_json(os.path.join(output_dir, "script.json"), artifact_data)

    if step == "storyboard":
        shots = artifact_data.get("shots")
        if not isinstance(shots, list) or not shots:
            raise WorkflowError("分镜的 shots 不能为空")
        total = 0
        for index, shot in enumerate(shots):
            if not isinstance(shot, dict):
                raise WorkflowError(f"第 {index + 1} 拍格式不正确")
            try:
                shot["duration"] = max(2, int(shot.get("duration") or 4))
            except Exception:
                raise WorkflowError(f"第 {index + 1} 拍的 duration 必须是整数")
            shot["index"] = index + 1
            total += shot["duration"]
        artifact_data["total_duration"] = total
        write_json(os.path.join(output_dir, "storyboard.json"), artifact_data)

    if step == "topic":
        write_json(os.path.join(output_dir, "topic.json"), artifact_data)

    if step == "package":
        artifact_data.setdefault("files", {})
        artifact_data["files"]["package"] = write_json(
            os.path.join(output_dir, "package.json"), artifact_data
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
    if not str(merged.get("idea") or "").strip():
        raise WorkflowError("一句话选题不能为空")
    _apply_auto_choice(merged)
    session["params"] = merged
    for step in STEP_ORDER:
        session["steps"][step] = _new_step()
    session["current_step"] = "topic"
    save_session(session)
    return session


def artifact_preview(step: str, artifact_data: Any) -> Any:
    if not isinstance(artifact_data, dict):
        return artifact_data
    preview = dict(artifact_data)
    if step == "voice":
        preview["preview"] = {
            "audios": [item.get("path") for item in artifact_data.get("audios") or []],
        }
    if step == "visuals":
        preview["preview"] = {
            "images": [item.get("path") for item in artifact_data.get("images") or []],
        }
    if step == "video":
        preview["preview"] = {
            "final_video": artifact_data.get("final_video"),
            "segments": [item.get("path") for item in artifact_data.get("segments") or []],
        }
    return preview