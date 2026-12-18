"""图文创作智能体配置桥接。

把 VideoClaw 的智能体独立配置（agents.image_text.text / agents.image_text.image）
转换成 RedInk 风格的服务商配置，供移植过来的文本 / 图片客户端直接使用。
未配置独立路由时回退到全局默认模型配置。
"""
from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from config import settings

logger = logging.getLogger(__name__)

AGENT_ID = "image_text"

# VideoClaw 服务商 -> RedInk 文本客户端类型
_TEXT_TYPE_MAP = {
    "gemini": "google_gemini",
    "google": "google_gemini",
    "google_gemini": "google_gemini",
}

# VideoClaw 服务商 -> RedInk 图片生成器类型
_IMAGE_TYPE_MAP = {
    "image_api": "image_api",
    "zhang": "image_api",
    "laozhang": "image_api",
    "gemini": "google_genai",
    "google": "google_genai",
    "google_genai": "google_genai",
    "openai": "openai_compatible",
    "openai_compatible": "openai_compatible",
}


def _provider_fallback(provider: str) -> Dict[str, Any]:
    """读取全局 api_providers.<provider> 作为缺省值。"""
    raw = settings.CONFIG.get("api_providers", {}).get(provider)
    return raw if isinstance(raw, dict) else {}


def _block(category: str) -> Dict[str, Any]:
    block = settings.agent_block(AGENT_ID, category)
    return block if isinstance(block, dict) else {}


def _global_model(category: str, default: str = "") -> str:
    models = settings.CONFIG.get("models", {})
    if isinstance(models, dict):
        value = models.get("llm" if category == "text" else "image_t2i")
        if isinstance(value, str) and value.strip():
            return value.strip()
    return default


def _read_temperature(block: Dict[str, Any]) -> Optional[float]:
    """读取显式配置的温度；未配置时返回 None，由调用方决定默认值。

    注意不能写成 `block.get("temperature") or 1.0`，那会让用户配置的 0 失效。
    """
    raw = block.get("temperature")
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    try:
        return float(raw)
    except (TypeError, ValueError):
        logger.warning("图文创作文本温度无法解析: %r", raw)
        return None


def build_text_config() -> Dict[str, Any]:
    """构造文本生成服务商配置（大纲生成使用）。"""
    block = _block("text")
    provider = str(block.get("provider") or "openai_compatible").strip().lower()
    fallback = _provider_fallback(provider)

    api_key = str(block.get("api_key") or fallback.get("api_key") or "").strip()
    base_url = str(block.get("base_url") or fallback.get("base_url") or "").strip()
    model = str(block.get("model") or "").strip() or _global_model("text", "gpt-4o")

    return {
        "type": _TEXT_TYPE_MAP.get(provider, "openai_compatible"),
        "provider": provider,
        "api_key": api_key,
        "base_url": base_url,
        "model": model,
        "temperature": _read_temperature(block),
        "max_output_tokens": int(block.get("max_output_tokens") or 8000),
    }


def build_image_config(platform: str = "douyin") -> Dict[str, Any]:
    """构造图片生成服务商配置。platform 决定默认宽高比。"""
    block = _block("image")
    provider = str(block.get("provider") or "image_api").strip().lower()
    fallback = _provider_fallback(provider)

    api_key = str(block.get("api_key") or fallback.get("api_key") or "").strip()
    base_url = str(block.get("base_url") or fallback.get("base_url") or "").strip()
    model = str(block.get("model") or "").strip()
    endpoint_type = str(block.get("endpoint_type") or "").strip()

    image_type = _IMAGE_TYPE_MAP.get(provider, "openai_compatible")
    config: Dict[str, Any] = {
        "type": image_type,
        "provider": provider,
        "api_key": api_key,
        "base_url": base_url,
        "model": model,
        "default_aspect_ratio": "9:16" if platform == "douyin" else "3:4",
        "image_size": str(block.get("image_size") or "4K"),
    }
    if endpoint_type:
        config["endpoint_type"] = endpoint_type
    response_format = block.get("response_format")
    if response_format:
        config["response_format"] = str(response_format)

    # 文本温度：显式配置才下发，避免覆盖生成器自身默认值
    temperature = _read_temperature(block)
    if temperature is not None:
        config["temperature"] = temperature

    # RedInk 图片服务额外可调项：config.yaml 未配置时交由 ImageProviderPolicy
    # / 生成器使用各自默认值，保持与 RedInk 行为一致。
    for key in (
        "short_prompt",
        "supports_reference_images",
        "supports_transparency",
        "high_concurrency",
        "worker_count",
        "max_concurrent",
        "request_interval_seconds",
        "default_size",
        "quality",
        "prompt_profile",
        "auto_retry_count",
    ):
        if block.get(key) is not None:
            config[key] = block[key]
    return config