"""AI 调用费用追踪。

- 定价统一读取 models.config_model 中的配置（币种为人民币 CNY）。
- 通过 ContextVar 维护当前费用统计作用域，LLM / 图片 / 视频客户端在真正
  产生调用后把实际消耗写入作用域。
- 流水线任务、沙箱任务、自由创作会话在结束时读取 summary 持久化。
"""

from __future__ import annotations

import contextvars
import logging
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

CURRENCY = "CNY"

# LLM / VLM 计价单位：元 / 千 token
# 图片：元 / 张
# 视频：元 / 秒，部分厂商（RunningHub 等）按条计价：元 / 条
# 语音（TTS）：元 / 千字符
_LLM_INPUT_KEY = "price_per_1k_input_token"
_LLM_OUTPUT_KEY = "price_per_1k_output_token"
_IMAGE_KEY = "price_per_image"
_VIDEO_KEY = "price_per_second"
_VIDEO_COUNT_KEY = "price_per_video"
_TTS_KEY = "price_per_1k_char"


def _to_float(value: Any) -> float:
    try:
        if value is None:
            return 0.0
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _lookup_model(model: Optional[str]) -> Dict[str, Any]:
    if not model:
        return {}
    try:
        try:
            from models.config_model import get_model_config
        except ImportError:  # pragma: no cover - 兼容直接运行
            from config_model import get_model_config
        return get_model_config(model) or {}
    except Exception:
        return {}


def get_pricing(model: Optional[str]) -> Dict[str, Any]:
    """返回单个模型的定价信息（人民币）。"""
    cfg = _lookup_model(model)
    return {
        "model": model,
        "name": cfg.get("name") or model,
        "provider": cfg.get("provider"),
        "types": cfg.get("type") or [],
        "price_per_1k_input_token": _to_float(cfg.get(_LLM_INPUT_KEY)),
        "price_per_1k_output_token": _to_float(cfg.get(_LLM_OUTPUT_KEY)),
        "price_per_image": _to_float(cfg.get(_IMAGE_KEY)),
        "price_per_second": _to_float(cfg.get(_VIDEO_KEY)),
        "price_per_video": _to_float(cfg.get(_VIDEO_COUNT_KEY)),
        "price_per_1k_char": _to_float(cfg.get(_TTS_KEY)),
        # 定价口径说明：RunningHub 等第三方目录存在采不到价格的情况，前端据此提示而非显示 ¥0。
        "pricing_note": str(cfg.get("pricing_note") or ""),
        "currency": CURRENCY,
    }


def list_pricing() -> List[Dict[str, Any]]:
    """返回所有已配置模型的定价信息。"""
    try:
        try:
            from models.config_model import MODEL_CONFIG
        except ImportError:  # pragma: no cover
            from config_model import MODEL_CONFIG
        models = (MODEL_CONFIG or {}).get("models") or {}
    except Exception:
        models = {}

    result: List[Dict[str, Any]] = []
    for model_id, cfg in models.items():
        if not isinstance(cfg, dict):
            continue
        item = get_pricing(model_id)
        item["model"] = model_id
        result.append(item)
    return result


def estimate_tokens(text: Optional[str]) -> int:
    """粗略估算 token 数：CJK 字符按 1 token，其余字符按 4 字符 1 token。"""
    if not text:
        return 0
    if not isinstance(text, str):
        text = str(text)
    cjk = 0
    for ch in text:
        code = ord(ch)
        if (
            0x4E00 <= code <= 0x9FFF
            or 0x3040 <= code <= 0x30FF
            or 0xAC00 <= code <= 0xD7AF
        ):
            cjk += 1
    other = len(text) - cjk
    return int(cjk + other / 4) + 1


def llm_cost(model: Optional[str], input_tokens: int, output_tokens: int) -> float:
    pricing = get_pricing(model)
    return (
        max(0, input_tokens) / 1000.0 * pricing["price_per_1k_input_token"]
        + max(0, output_tokens) / 1000.0 * pricing["price_per_1k_output_token"]
    )


def image_cost(model: Optional[str], count: int = 1) -> float:
    return max(0, count) * get_pricing(model)["price_per_image"]


def video_cost(model: Optional[str], seconds: float = 0, count: int = 1) -> float:
    """视频费用：按秒计价的模型用秒数，按条计价的模型用条数。"""
    pricing = get_pricing(model)
    per_second = pricing["price_per_second"]
    if per_second > 0:
        return round(max(0.0, float(seconds or 0)) * per_second, 6)
    per_video = pricing["price_per_video"]
    if per_video > 0:
        try:
            units = int(count or 1)
        except (TypeError, ValueError):
            units = 1
        return round(per_video * max(1, units), 6)
    return 0.0


def video_billing_unit(model: Optional[str]) -> str:
    """返回视频计价口径：second / video / ""（未配置价格）。"""
    pricing = get_pricing(model)
    if pricing["price_per_second"] > 0:
        return "second"
    if pricing["price_per_video"] > 0:
        return "video"
    return ""


def tts_cost(model: Optional[str], chars: int) -> float:
    """语音合成费用：元 / 千字符，免费模型单价为 0。"""
    return max(0, chars) / 1000.0 * get_pricing(model)["price_per_1k_char"]


@dataclass
class CostEntry:
    kind: str  # llm / image / video
    model: str
    amount_cny: float
    units: float
    unit_label: str
    detail: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "kind": self.kind,
            "model": self.model,
            "amount_cny": round(self.amount_cny, 6),
            "units": round(self.units, 3),
            "unit_label": self.unit_label,
            "detail": self.detail,
        }


@dataclass
class CostScope:
    name: str = ""
    entries: List[CostEntry] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def add(self, entry: CostEntry) -> None:
        if entry is None:
            return
        with self._lock:
            self.entries.append(entry)

    def merge(self, other: "CostScope") -> None:
        if other is None:
            return
        with other._lock:
            items = list(other.entries)
        with self._lock:
            self.entries.extend(items)

    @property
    def total_cny(self) -> float:
        with self._lock:
            return sum(e.amount_cny for e in self.entries)

    def to_dict(self) -> Dict[str, Any]:
        with self._lock:
            items = list(self.entries)
        breakdown = {"llm_cny": 0.0, "image_cny": 0.0, "video_cny": 0.0, "tts_cny": 0.0}
        for entry in items:
            key = f"{entry.kind}_cny"
            if key in breakdown:
                breakdown[key] += entry.amount_cny
            else:
                breakdown["llm_cny"] += entry.amount_cny
        return {
            "total_cny": round(sum(e.amount_cny for e in items), 6),
            "currency": CURRENCY,
            "breakdown": {k: round(v, 6) for k, v in breakdown.items()},
            "items": [e.to_dict() for e in items],
        }

    def summary(self) -> Dict[str, Any]:
        return self.to_dict()


_current_scope: contextvars.ContextVar[Optional[CostScope]] = contextvars.ContextVar(
    "videoclaw_cost_scope", default=None
)


def current_scope() -> Optional[CostScope]:
    return _current_scope.get()


@contextmanager
def cost_scope(name: str = ""):
    """在 with 块内累计 AI 调用费用。可嵌套，内层不会自动并入外层。"""
    scope = CostScope(name=name)
    token = _current_scope.set(scope)
    try:
        yield scope
    finally:
        _current_scope.reset(token)


def snapshot() -> Optional[Dict[str, Any]]:
    scope = current_scope()
    return scope.to_dict() if scope else None


_missing_scope_warned: set[tuple[str, str]] = set()
_missing_scope_lock = threading.Lock()


def _warn_missing_scope(kind: str, model: Optional[str]) -> None:
    """AI 调用产生了费用但不在 cost_scope 内时告警（每个 kind+model 只告警一次）。

    这是「费用追踪适配全项目」的运行时护栏：新增生成功能若忘记包裹
    cost_scope，日志中会立即暴露，避免费用被静默丢弃。
    """
    key = (kind, str(model or "unknown"))
    with _missing_scope_lock:
        if key in _missing_scope_warned:
            return
        _missing_scope_warned.add(key)
    logger.warning(
        "AI 调用未处于 cost_scope 内，本次费用不会被统计（kind=%s, model=%s）。"
        "请在生成入口使用 core.cost_tracker.cost_scope(...) 包裹调用。",
        kind,
        key[1],
    )


def record_llm(
    model: Optional[str],
    prompt: Any = "",
    result: Any = "",
    images: int = 0,
) -> None:
    scope = current_scope()
    if scope is None:
        _warn_missing_scope("llm", model)
        return
    input_tokens = estimate_tokens(prompt)
    if images:
        # 图片按每张约 850 token 粗略折算
        input_tokens += int(images) * 850
    output_tokens = estimate_tokens(result)
    amount = llm_cost(model, input_tokens, output_tokens)
    if amount <= 0:
        return
    scope.add(
        CostEntry(
            kind="llm",
            model=str(model or "unknown"),
            amount_cny=amount,
            units=input_tokens + output_tokens,
            unit_label="tokens",
            detail=f"输入 {input_tokens} / 输出 {output_tokens} tokens",
        )
    )


def record_image(model: Optional[str], count: int = 1, detail: str = "") -> None:
    if count <= 0:
        return
    scope = current_scope()
    if scope is None:
        _warn_missing_scope("image", model)
        return
    amount = image_cost(model, count)
    if amount <= 0:
        return
    scope.add(
        CostEntry(
            kind="image",
            model=str(model or "unknown"),
            amount_cny=amount,
            units=count,
            unit_label="images",
            detail=detail or f"{count} 张图片",
        )
    )


def record_video(
    model: Optional[str],
    seconds: float = 0,
    detail: str = "",
    count: int = 1,
) -> None:
    """记录一次视频生成费用。

    按秒计价的模型仍然要求有效秒数；按条计价的模型（如 RunningHub 的按条报价）
    即使拿不到秒数，也要按生成条数记账。
    """
    try:
        units_count = max(1, int(count or 1))
    except (TypeError, ValueError):
        units_count = 1
    unit = video_billing_unit(model)
    if unit == "second":
        if float(seconds or 0) <= 0:
            return
    elif unit != "video":
        # 未采集到价格的模型维持「不计账」的既有行为。
        return
    scope = current_scope()
    if scope is None:
        _warn_missing_scope("video", model)
        return
    amount = video_cost(model, seconds, units_count)
    if amount <= 0:
        return
    if unit == "video":
        entry_units: float = float(units_count)
        entry_label = "videos"
        default_detail = f"{units_count} 条视频"
    else:
        entry_units = float(seconds)
        entry_label = "seconds"
        default_detail = f"{seconds:g} 秒视频"
    scope.add(
        CostEntry(
            kind="video",
            model=str(model or "unknown"),
            amount_cny=amount,
            units=entry_units,
            unit_label=entry_label,
            detail=detail or default_detail,
        )
    )


def record_tts(model: Optional[str], chars: int, detail: str = "") -> None:
    """记录一次语音合成费用（元 / 千字符）。"""
    try:
        char_count = max(0, int(chars or 0))
    except (TypeError, ValueError):
        char_count = 0
    if char_count <= 0:
        return
    amount = tts_cost(model, char_count)
    if amount <= 0:
        return
    scope = current_scope()
    if scope is None:
        _warn_missing_scope("tts", model)
        return
    scope.add(
        CostEntry(
            kind="tts",
            model=str(model or "unknown"),
            amount_cny=amount,
            units=char_count,
            unit_label="chars",
            detail=detail or f"{char_count} 字符语音合成",
        )
    )


def estimate_operations(
    llm_model: Optional[str] = None,
    llm_input_tokens: int = 0,
    llm_output_tokens: int = 0,
    image_model: Optional[str] = None,
    image_count: int = 0,
    video_model: Optional[str] = None,
    video_seconds: float = 0,
    video_count: int = 1,
    tts_model: Optional[str] = None,
    tts_chars: int = 0,
) -> Dict[str, Any]:
    """通用费用预估。"""
    items: List[Dict[str, Any]] = []
    total = 0.0

    if llm_model and (llm_input_tokens or llm_output_tokens):
        amount = llm_cost(llm_model, llm_input_tokens, llm_output_tokens)
        total += amount
        items.append(
            {
                "kind": "llm",
                "model": llm_model,
                "amount_cny": round(amount, 6),
                "detail": f"{llm_input_tokens} 输入 / {llm_output_tokens} 输出 tokens",
            }
        )
    if image_model and image_count:
        amount = image_cost(image_model, image_count)
        total += amount
        items.append(
            {
                "kind": "image",
                "model": image_model,
                "amount_cny": round(amount, 6),
                "detail": f"{image_count} 张图片",
            }
        )
    video_units = max(1, int(video_count or 1))
    if video_model and (video_seconds or video_units):
        unit = video_billing_unit(video_model)
        seconds = float(video_seconds or 0) * video_units
        amount = video_cost(video_model, seconds, video_units)
        if amount > 0 or seconds > 0:
            total += amount
            if unit == "video":
                billing_detail = f"{video_units} 条视频（按条计价）"
            elif unit == "second":
                billing_detail = f"{seconds:g} 秒视频（按秒计价）"
            else:
                billing_detail = f"{seconds:g} 秒视频（未采集到价格，以官方页面为准）"
            items.append(
                {
                    "kind": "video",
                    "model": video_model,
                    "amount_cny": round(amount, 6),
                    "billing_unit": unit,
                    "detail": billing_detail,
                }
            )

    if tts_model and tts_chars:
        amount = tts_cost(tts_model, tts_chars)
        total += amount
        items.append(
            {
                "kind": "tts",
                "model": tts_model,
                "amount_cny": round(amount, 6),
                "detail": f"{tts_chars} 字符语音合成",
            }
        )

    return {
        "total_cny": round(total, 6),
        "currency": CURRENCY,
        "items": items,
    }


_patch_lock = threading.Lock()
_patch_done = False


def install_thread_context_propagation() -> None:
    """让 ThreadPoolExecutor / run_in_executor 中的调用能继承当前费用作用域。"""
    global _patch_done
    with _patch_lock:
        if _patch_done:
            return
        try:
            import concurrent.futures as _cf

            original_submit = _cf.ThreadPoolExecutor.submit
            if getattr(original_submit, "_videoclaw_ctx", False):
                _patch_done = True
                return

            def submit(self, fn, /, *args, **kwargs):  # type: ignore[override]
                ctx = contextvars.copy_context()
                return original_submit(self, ctx.run, fn, *args, **kwargs)

            submit._videoclaw_ctx = True  # type: ignore[attr-defined]
            _cf.ThreadPoolExecutor.submit = submit
            _patch_done = True
        except Exception:
            _patch_done = True


install_thread_context_propagation()
