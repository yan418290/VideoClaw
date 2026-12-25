import copy
import json
import logging
import os
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional

import yaml

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent

# 用户数据目录：Electron 打包环境通过 VIDEOCLAW_DATA_DIR 注入 userData 目录，
# 所有可写数据（config.yaml / code / temp 等）都落在该目录，升级安装包不会丢数据。
# 未设置时（开发模式）回落到程序目录，行为与历史版本一致。
DATA_DIR = Path(os.environ.get("VIDEOCLAW_DATA_DIR") or BASE_DIR)

CONFIG_PATH = DATA_DIR / "config.yaml"
CONFIG_EXAMPLE_PATH = BASE_DIR / "config.yaml.example"

# 每个创作智能体需要配置的模型类别（text / image / video）。
# 智能体只有在其类别内才会使用独立 Key，未配置时回退到全局 API 配置。
AGENT_CATEGORY_MAP: Dict[str, tuple] = {
    "standard": ("text", "image", "video"),
    "action_transfer": ("video",),
    "digital_human": ("text", "image", "video"),
    "short_drama": ("text", "image", "video"),
    "product_promo": ("text",),
    "talk_explainer": ("text",),
    "vibe": ("text", "image"),
    "free_create": ("text", "image", "video"),
    "image_text": ("text", "image"),
}


# 不受「全局 API 配置」影响的流水线：图文创作始终使用自己的单独配置。
GLOBAL_API_EXEMPT_AGENTS = {"image_text"}

# 全局 API 配置里每个厂商带出的默认 provider / base_url / 模型。
# 元组顺序：provider, base_url, model
GLOBAL_API_VENDOR_PRESETS: Dict[str, Dict[str, tuple]] = {
    "text": {
        "deepseek": ("deepseek", "https://api.deepseek.com/v1", "deepseek-flash"),
        "qwen": ("dashscope", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen4-max"),
        "zhipu": ("zhipu", "https://open.bigmodel.cn/api/paas/v4", "glm-5.4"),
        "kimi": ("kimi", "https://api.moonshot.cn/v1", "kimi-k3.1-pro"),
        # 自定义：既可填厂商自己的地址，也可填中转站（OpenAI 兼容）地址
        "custom": ("openai_compatible", "", ""),
    },
    "image": {
        "seedream": ("ark", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seedream-5-5-261028"),
        "wan": ("dashscope", "https://dashscope.aliyuncs.com/api/v1", "wan2.7-image-pro"),
        "custom": ("image_api", "", ""),
    },
    "video": {
        # 默认取「参考生视频」而非「图生视频」：同一万相3.0产品线，既接受首帧图，
        # 也接受参考视频（videoUrls），这样动作迁移 pipeline 在默认配置下就能跑通。
        "runninghub": ("runninghub", "https://www.runninghub.cn", "/openapi/v2/alibaba/wan-3.0/reference-to-video"),
        "custom": ("openai_compatible", "", ""),
    },
}

GLOBAL_API_CATEGORY_ORDER = ("text", "image", "video")

# ── 全局 API 配置（免费版）：逆向豆包，零成本 + 去水印 ─────────────────────────
# 免费版只豁免图文创作流水线（该流程依赖外部多模态模型，逆向豆包无法覆盖）。
FREE_API_EXEMPT_AGENTS = {"image_text"}
FREE_API_CATEGORY_ORDER = ("text", "image", "video")
FREE_API_PROVIDER = "doubao_free"

# 各类别可选的豆包免费版模型（对应 vendored 服务 /v1/models 暴露的 id）。
FREE_API_MODEL_OPTIONS: Dict[str, tuple] = {
    "text": (
        "doubao-2.1-turbo",
        "doubao-2.1-pro",
        "doubao-2.1",
        "doubao-think",
        "doubao-2.1-think",
        "doubao-expert",
    ),
    "image": ("doubao-image",),
    "video": ("doubao-video",),
}
FREE_API_DEFAULT_MODELS: Dict[str, str] = {
    "text": "doubao-2.1-turbo",
    "image": "doubao-image",
    "video": "doubao-video",
}

# DEFAULT_CONFIG 体积较大（约 220 行），拆到 config_defaults.py 便于维护（P2-8）。
# 经由本模块 re-export，`from config import DEFAULT_CONFIG` 的用法保持不变。
from config_defaults import DEFAULT_CONFIG  # noqa: E402


def _deep_merge(base: Dict[str, Any], override: Dict[str, Any]) -> Dict[str, Any]:
    merged = copy.deepcopy(base)
    for key, value in (override or {}).items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def _get(data: Dict[str, Any], path: str, default: Any = None) -> Any:
    current: Any = data
    for part in path.split("."):
        if not isinstance(current, dict) or part not in current:
            return default
        current = current[part]
    return current


CUSTOM_VIDEO_SLOTS = ("first_frame", "start_end", "reference")
CUSTOM_PROVIDERS = {
    "dashscope", "ark", "kling", "openai", "gemini", "deepseek", "openai_compatible",
    "zhipu", "minimax", "hunyuan", "stepfun", "kimi",
}
# 支持一个 Key 同时覆盖文本、生图、视频的厂商
ONEKEY_VENDORS = {"dashscope", "ark", "zhipu", "minimax", "hunyuan"}


def _normalize_custom_items(raw_items: Any) -> list:
    items = []
    if not isinstance(raw_items, list):
        return items
    used_ids = set()
    for index, raw in enumerate(raw_items):
        if not isinstance(raw, dict):
            continue
        item_id = str(raw.get("id") or "").strip()
        if not item_id or item_id in used_ids:
            item_id = f"item-{index + 1}"
            while item_id in used_ids:
                item_id = f"{item_id}-x"
        used_ids.add(item_id)
        provider = str(raw.get("provider") or "dashscope").strip().lower()
        if provider not in CUSTOM_PROVIDERS:
            provider = "dashscope"
        model = str(raw.get("model") or "").strip()
        items.append({
            "id": item_id,
            "name": str(raw.get("name") or model).strip(),
            "model": model,
            "provider": provider,
            "base_url": str(raw.get("base_url") or "").strip(),
            "api_key": str(raw.get("api_key") or "").strip(),
            "enable_proxy": _as_bool(raw.get("enable_proxy")),
        })
    return items


def _migrate_legacy_aggregator(clean: Dict[str, Any], legacy: Optional[Dict[str, Any]]) -> None:
    """把旧的聚合中转站配置迁移成一条 OpenAI 兼容的自定义文本模型。"""
    if not legacy:
        return
    api_key = str(legacy.get("api_key") or "").strip()
    base_url = str(legacy.get("base_url") or "").strip()
    # 旧版只有配置了 key 才会走聚合中转站，没有 key 视为未启用，避免误迁移默认 base_url
    if not api_key:
        return
    items = clean["model_custom"]["text"]["items"]
    if any(item.get("id") == "legacy-aggregator" for item in items):
        return
    items.insert(0, {
        "id": "legacy-aggregator",
        "name": "API 聚合中转站（迁移）",
        "model": str(clean["models"].get("llm") or "").strip(),
        "provider": "openai_compatible",
        "base_url": base_url,
        "api_key": api_key,
        "enable_proxy": _as_bool(legacy.get("enable_proxy")),
    })


def _normalize_model_custom(clean: Dict[str, Any], legacy_aggregator: Optional[Dict[str, Any]]) -> None:
    custom = clean.get("model_custom")
    if not isinstance(custom, dict):
        custom = {}

    for category in ("text", "image"):
        block = custom.get(category) if isinstance(custom.get(category), dict) else {}
        items = _normalize_custom_items(block.get("items"))
        item_ids = {item["id"] for item in items}
        active = str(block.get("active") or "").strip()
        custom[category] = {"active": active if active in item_ids else "", "items": items}

    block = custom.get("video") if isinstance(custom.get("video"), dict) else {}
    items = _normalize_custom_items(block.get("items"))
    item_ids = {item["id"] for item in items}
    raw_active = block.get("active") if isinstance(block.get("active"), dict) else {}
    custom["video"] = {
        "active": {
            slot: (str(raw_active.get(slot) or "").strip() if str(raw_active.get(slot) or "").strip() in item_ids else "")
            for slot in CUSTOM_VIDEO_SLOTS
        },
        "items": items,
    }

    onekey_active = str(custom.get("onekey_active") or "").strip().lower()
    custom["onekey_active"] = onekey_active if onekey_active in ONEKEY_VENDORS else ""

    clean["model_custom"] = custom
    _migrate_legacy_aggregator(clean, legacy_aggregator)


def _normalize_global_api(clean: Dict[str, Any]) -> None:
    """归一化全局 API 配置：厂商带出默认 provider/base_url/模型，但允许用户改写。"""
    raw = clean.get("global_api")
    if not isinstance(raw, dict):
        raw = {}
    normalized: Dict[str, Any] = {"enabled": _as_bool(raw.get("enabled"))}
    for category in GLOBAL_API_CATEGORY_ORDER:
        block = raw.get(category) if isinstance(raw.get(category), dict) else {}
        presets = GLOBAL_API_VENDOR_PRESETS.get(category, {})
        vendor = str(block.get("vendor") or "").strip().lower()
        if vendor not in presets:
            vendor = str(_get(DEFAULT_CONFIG, f"global_api.{category}.vendor") or "").strip().lower()
            if vendor not in presets:
                vendor = next(iter(presets))
        default_provider, default_base, default_model = presets[vendor]
        provider = str(block.get("provider") or "").strip().lower()
        base_url = str(block.get("base_url") or "").strip()
        model = str(block.get("model") or "").strip()
        if vendor == "custom":
            if provider not in CUSTOM_PROVIDERS and provider not in {"openai_compatible", "image_api", "runninghub"}:
                provider = default_provider
        else:
            provider = default_provider
            base_url = base_url or default_base
            model = model or default_model
        normalized[category] = {
            "vendor": vendor,
            "provider": provider,
            "base_url": base_url,
            "model": model,
            "api_key": str(block.get("api_key") or "").strip(),
            "enable_proxy": _as_bool(block.get("enable_proxy")),
        }
    clean["global_api"] = normalized


def _normalize_doubao_free(clean: Dict[str, Any]) -> None:
    """归一化豆包免费版服务段：只允许回环地址、端口合法、Token 非空。"""
    raw = clean.get("doubao_free")
    if not isinstance(raw, dict):
        raw = {}
    host = str(raw.get("host") or DEFAULT_CONFIG["doubao_free"]["host"]).strip() or "127.0.0.1"
    if host.lower() not in ("127.0.0.1", "localhost", "::1"):
        host = "127.0.0.1"
    try:
        port = int(raw.get("port"))
    except (TypeError, ValueError):
        port = DEFAULT_CONFIG["doubao_free"]["port"]
    if not (1024 <= port <= 65535):
        port = DEFAULT_CONFIG["doubao_free"]["port"]
    try:
        rpm = int(raw.get("rpm_limit"))
    except (TypeError, ValueError):
        rpm = DEFAULT_CONFIG["doubao_free"]["rpm_limit"]
    try:
        timeout = int(raw.get("request_timeout"))
    except (TypeError, ValueError):
        timeout = DEFAULT_CONFIG["doubao_free"]["request_timeout"]
    headless = str(raw.get("headless") or "auto").strip().lower()
    if headless not in ("auto", "true", "false"):
        headless = "auto"
    clean["doubao_free"] = {
        "enabled": _as_bool(raw.get("enabled")),
        "auto_start": _as_bool(raw.get("auto_start")),
        "host": host,
        "port": port,
        "api_key": str(raw.get("api_key") or DEFAULT_CONFIG["doubao_free"]["api_key"]).strip()
        or DEFAULT_CONFIG["doubao_free"]["api_key"],
        "headless": headless,
        "browser_data": str(raw.get("browser_data") or "").strip(),
        "rpm_limit": max(1, min(rpm, 600)),
        "request_timeout": max(30, min(timeout, 1800)),
        "strip_watermark": _as_bool(raw.get("strip_watermark"))
        if "strip_watermark" in raw
        else True,
        "strip_video_watermark": _as_bool(raw.get("strip_video_watermark"))
        if "strip_video_watermark" in raw
        else True,
        "auto_delete_conv": _as_bool(raw.get("auto_delete_conv"))
        if "auto_delete_conv" in raw
        else True,
    }


def _normalize_free_api(clean: Dict[str, Any]) -> None:
    """归一化「全局 API 配置（免费版）」：按类别收敛开关与模型名。"""
    raw = clean.get("free_api")
    if not isinstance(raw, dict):
        raw = {}
    normalized: Dict[str, Any] = {"enabled": _as_bool(raw.get("enabled"))}
    for category in FREE_API_CATEGORY_ORDER:
        block = raw.get(category) if isinstance(raw.get(category), dict) else {}
        options = FREE_API_MODEL_OPTIONS.get(category, ())
        model = str(block.get("model") or "").strip() or FREE_API_DEFAULT_MODELS.get(category, "")
        if options and model not in options:
            # 允许用户手填其它上游模型，但空白/异常值一律回到默认
            model = model if model else FREE_API_DEFAULT_MODELS.get(category, "")
        normalized[category] = {
            "enabled": _as_bool(block.get("enabled")) if "enabled" in block else True,
            "model": model,
        }
    clean["free_api"] = normalized


def _coerce_config(data: Dict[str, Any]) -> Dict[str, Any]:
    clean = _deep_merge(DEFAULT_CONFIG, data)
    clean.pop("llm", None)
    raw_server = data.get("server", {}) if isinstance(data, dict) else {}

    legacy_models = data.get("models", {}) if isinstance(data, dict) else {}
    if isinstance(legacy_models, dict):
        for legacy_key in ("style", "video_ratio", "video_resolution"):
            # Legacy config compatibility: older config.yaml stored generation settings under models.*.
            if legacy_key in legacy_models and not _get(data, f"generation.{legacy_key}"):
                clean.setdefault("generation", {})[legacy_key] = legacy_models[legacy_key]
            clean["models"].pop(legacy_key, None)
        if legacy_models.get("video") and not any(
            legacy_models.get(key) for key in ("video_first_frame", "video_start_end", "video_reference")
        ):
            # Legacy config compatibility: older configs had one models.video instead of mode-specific video models.
            clean["models"]["video_first_frame"] = legacy_models["video"]
        # Legacy config compatibility: models.eval was never used by runtime agents; keep it out after load.
        clean["models"].pop("eval", None)

    server = clean["server"]
    server["host"] = str(server.get("host") or DEFAULT_CONFIG["server"]["host"])
    try:
        server["port"] = int(server.get("port"))
    except (TypeError, ValueError):
        server["port"] = DEFAULT_CONFIG["server"]["port"]
    server["log_level"] = _normalize_log_level(
        server.get("log_level") if isinstance(raw_server, dict) and "log_level" in raw_server else None,
        server.get("debug"),
    )
    server.pop("debug", None)
    server["access_log"] = _as_bool(server.get("access_log"))
    server.pop("admin_password", None)

    common = clean["api_providers"]["common"]
    for key in ("local_proxy", "http_proxy", "https_proxy"):
        common.pop(key, None)
    common["print_model_input"] = _as_bool(common.get("print_model_input"))
    common["proxy"] = str(common.get("proxy") or "")

    if isinstance(clean["models"].get("llm"), dict):
        clean["models"]["llm"] = clean["models"]["llm"].get("model") or DEFAULT_CONFIG["models"]["llm"]

    for key, value in clean["models"].items():
        if isinstance(value, dict):
            for sub_key, sub_value in value.items():
                value[sub_key] = "" if sub_value is None else str(sub_value)
        else:
            clean["models"][key] = "" if value is None else str(value)

    for key, value in clean["generation"].items():
        clean["generation"][key] = "" if value is None else str(value)

    tts = clean.get("tts")
    if not isinstance(tts, dict):
        tts = copy.deepcopy(DEFAULT_CONFIG["tts"])
    tts["provider"] = str(tts.get("provider") or DEFAULT_CONFIG["tts"]["provider"]).strip().lower()
    tts["model"] = str(tts.get("model") or "")
    tts["voice"] = str(tts.get("voice") or DEFAULT_CONFIG["tts"]["voice"])
    try:
        tts["speed"] = float(tts.get("speed"))
    except (TypeError, ValueError):
        tts["speed"] = DEFAULT_CONFIG["tts"]["speed"]
    custom = tts.get("custom")
    if not isinstance(custom, dict):
        custom = {}
    custom_defaults = DEFAULT_CONFIG["tts"]["custom"]
    for field in ("base_url", "api_key", "model", "voice"):
        custom[field] = str(custom.get(field) or custom_defaults[field])
    tts["custom"] = custom
    clean["tts"] = tts

    raw_agents = data.get("agents", {}) if isinstance(data, dict) else {}
    if not isinstance(raw_agents, dict):
        raw_agents = {}
    clean_agents = clean.get("agents")
    if not isinstance(clean_agents, dict):
        clean_agents = {}

    def _legacy_block(raw: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(raw, dict) or isinstance(raw.get("text"), dict):
            return None
        flat = {field: raw.get(field) for field in ("provider", "api_key", "base_url", "model")}
        return flat if any(str(value or "").strip() for value in flat.values()) else None

    # 兼容旧版单 Key 智能体配置：扁平字段迁移为 text 类别。
    promo_legacy = _legacy_block(raw_agents.get("product_promo"))
    if promo_legacy:
        clean_agents.setdefault("product_promo", {})["text"] = promo_legacy
    talk_legacy = _legacy_block(raw_agents.get("talk_explainer"))
    if talk_legacy:
        clean_agents.setdefault("talk_explainer", {})["text"] = talk_legacy
    vibe_legacy = _legacy_block(raw_agents.get("vibe"))
    if vibe_legacy:
        clean_agents.setdefault("vibe", {})["text"] = vibe_legacy

    normalized_agents: Dict[str, Any] = {}
    for agent_id, categories in AGENT_CATEGORY_MAP.items():
        raw_agent = clean_agents.get(agent_id)
        if not isinstance(raw_agent, dict):
            raw_agent = {}
        normalized_agent: Dict[str, Any] = {}
        # 保留前端使用的扩展配置（模式切换、厂商选择、自定义多条目），避免保存时被裁剪
        for extra_key in ("mode", "vendor", "imageVendor", "custom"):
            if extra_key in raw_agent:
                normalized_agent[extra_key] = raw_agent[extra_key]
        for category in categories:
            defaults = DEFAULT_CONFIG["agents"][agent_id][category]
            raw_block = raw_agent.get(category)
            if not isinstance(raw_block, dict):
                raw_block = {}
            normalized_agent[category] = {
                field: str(raw_block.get(field) or defaults.get(field) or "").strip()
                for field in ("provider", "api_key", "base_url", "model")
            }
        normalized_agents[agent_id] = normalized_agent
    clean["agents"] = normalized_agents

    legacy_aggregator = clean["api_providers"].pop("aggregator", None)
    clean["api_providers"].pop("priority", None)
    _normalize_model_custom(clean, legacy_aggregator if isinstance(legacy_aggregator, dict) else None)
    _normalize_global_api(clean)
    _normalize_doubao_free(clean)
    _normalize_free_api(clean)

    for provider, values in clean["api_providers"].items():
        if provider == "common" or not isinstance(values, dict):
            continue
        for key, value in values.items():
            if key == "enable_proxy":
                values[key] = _as_bool(value)
            else:
                values[key] = "" if value is None else str(value)

    return clean


def _as_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def _normalize_log_level(value: Any, legacy_debug: Any = None) -> str:
    allowed = {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}
    if legacy_debug is not None and (value is None or str(value).strip() == ""):
        return "DEBUG" if _as_bool(legacy_debug) else "INFO"
    normalized = str(value or DEFAULT_CONFIG["server"]["log_level"]).strip().upper()
    return normalized if normalized in allowed else DEFAULT_CONFIG["server"]["log_level"]


def load_config() -> Dict[str, Any]:
    if not CONFIG_PATH.exists():
        source = CONFIG_EXAMPLE_PATH if CONFIG_EXAMPLE_PATH.exists() else None
        if source:
            with source.open("r", encoding="utf-8") as f:
                loaded = yaml.safe_load(f) or {}
            return _coerce_config(loaded)
        return copy.deepcopy(DEFAULT_CONFIG)

    with CONFIG_PATH.open("r", encoding="utf-8") as f:
        loaded = yaml.safe_load(f) or {}
    if not isinstance(loaded, dict):
        raise ValueError("backend/config.yaml must contain a YAML mapping.")
    return _coerce_config(loaded)


_MASKED = "********"
_SECRET_KEY_TOKENS = (
    "api_key", "access_key", "secret_key", "app_key", "app_secret",
    "secret", "password", "token", "sk-",
)


def _is_secret_key(key: Any) -> bool:
    if not isinstance(key, str):
        return False
    lowered = key.lower()
    return any(t in lowered for t in _SECRET_KEY_TOKENS)


def _mask(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {
            k: (_MASKED if _is_secret_key(k) and isinstance(v, str) and v else _mask(v))
            for k, v in obj.items()
        }
    if isinstance(obj, list):
        return [_mask(item) for item in obj]
    return obj


def _restore_masked(incoming: Any, current: Any) -> Any:
    """PUT 时把前端回传的掩码值还原为已存真实值，避免误清空密钥。"""
    if isinstance(incoming, dict):
        base = current if isinstance(current, dict) else {}
        out = {}
        for k, v in incoming.items():
            if _is_secret_key(k) and isinstance(v, str) and v == _MASKED:
                out[k] = base.get(k, v)
            else:
                out[k] = _restore_masked(v, base.get(k) if isinstance(base, dict) else None)
        return out
    if isinstance(incoming, list) and isinstance(current, list):
        return [
            _restore_masked(item, current[i] if i < len(current) else None)
            for i, item in enumerate(incoming)
        ]
    return incoming


def save_config(values: Dict[str, Any], baseline: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    global CONFIG_VALUES
    # 以当前内存配置为基准还原掩码密钥，避免二次保存时把上次填入的真实 Key 冲回默认值。
    clean = _coerce_config(_restore_masked(values, baseline if baseline is not None else CONFIG_VALUES))
    # 原子写：先写同目录临时文件，再 os.replace 原子替换，避免写入中断损坏 config.yaml
    fd, tmp_path = tempfile.mkstemp(dir=str(CONFIG_PATH.parent), prefix="config.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            yaml.safe_dump(clean, f, allow_unicode=True, sort_keys=False)
        os.replace(tmp_path, CONFIG_PATH)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
    CONFIG_VALUES = clean
    return clean


CONFIG_VALUES = load_config()


class Config:
    CONFIG = CONFIG_VALUES

    HOST = _get(CONFIG, "server.host")
    PORT = _get(CONFIG, "server.port")
    LOG_LEVEL = _get(CONFIG, "server.log_level")
    DEBUG = LOG_LEVEL == "DEBUG"
    ACCESS_LOG = _get(CONFIG, "server.access_log")

    PRINT_MODEL_INPUT = _get(CONFIG, "api_providers.common.print_model_input")
    PROXY = _get(CONFIG, "api_providers.common.proxy")

    OPENAI_API_KEY = _get(CONFIG, "api_providers.openai.api_key")
    OPENAI_BASE_URL = _get(CONFIG, "api_providers.openai.base_url")
    OPENAI_ENABLE_PROXY = _get(CONFIG, "api_providers.openai.enable_proxy")
    GEMINI_API_KEY = _get(CONFIG, "api_providers.gemini.api_key")
    GOOGLE_GEMINI_BASE_URL = _get(CONFIG, "api_providers.gemini.base_url")
    GEMINI_ENABLE_PROXY = _get(CONFIG, "api_providers.gemini.enable_proxy")
    DEEPSEEK_API_KEY = _get(CONFIG, "api_providers.deepseek.api_key")
    DEEPSEEK_BASE_URL = _get(CONFIG, "api_providers.deepseek.base_url")
    DEEPSEEK_ENABLE_PROXY = _get(CONFIG, "api_providers.deepseek.enable_proxy")
    DASHSCOPE_API_KEY = _get(CONFIG, "api_providers.dashscope.api_key")
    DASHSCOPE_BASE_URL = _get(CONFIG, "api_providers.dashscope.base_url")
    DASHSCOPE_ENABLE_PROXY = _get(CONFIG, "api_providers.dashscope.enable_proxy")
    ARK_API_KEY = _get(CONFIG, "api_providers.ark.api_key")
    ARK_BASE_URL = _get(CONFIG, "api_providers.ark.base_url")
    ARK_ENABLE_PROXY = _get(CONFIG, "api_providers.ark.enable_proxy")
    KLING_API_KEY = _get(CONFIG, "api_providers.kling.api_key")
    KLING_BASE_URL = _get(CONFIG, "api_providers.kling.base_url")
    KLING_ENABLE_PROXY = _get(CONFIG, "api_providers.kling.enable_proxy")
    ZHIPU_API_KEY = _get(CONFIG, "api_providers.zhipu.api_key")
    ZHIPU_BASE_URL = _get(CONFIG, "api_providers.zhipu.base_url")
    ZHIPU_ENABLE_PROXY = _get(CONFIG, "api_providers.zhipu.enable_proxy")
    MINIMAX_API_KEY = _get(CONFIG, "api_providers.minimax.api_key")
    MINIMAX_BASE_URL = _get(CONFIG, "api_providers.minimax.base_url")
    MINIMAX_ENABLE_PROXY = _get(CONFIG, "api_providers.minimax.enable_proxy")
    MIMO_API_KEY = _get(CONFIG, "api_providers.mimo.api_key")
    MIMO_BASE_URL = _get(CONFIG, "api_providers.mimo.base_url")
    MIMO_ENABLE_PROXY = _get(CONFIG, "api_providers.mimo.enable_proxy")
    HUNYUAN_API_KEY = _get(CONFIG, "api_providers.hunyuan.api_key")
    HUNYUAN_BASE_URL = _get(CONFIG, "api_providers.hunyuan.base_url")
    HUNYUAN_ENABLE_PROXY = _get(CONFIG, "api_providers.hunyuan.enable_proxy")
    STEPFUN_API_KEY = _get(CONFIG, "api_providers.stepfun.api_key")
    STEPFUN_BASE_URL = _get(CONFIG, "api_providers.stepfun.base_url")
    STEPFUN_ENABLE_PROXY = _get(CONFIG, "api_providers.stepfun.enable_proxy")
    RUNNINGHUB_API_KEY = _get(CONFIG, "api_providers.runninghub.api_key")
    RUNNINGHUB_BASE_URL = _get(CONFIG, "api_providers.runninghub.base_url")
    RUNNINGHUB_ENABLE_PROXY = _get(CONFIG, "api_providers.runninghub.enable_proxy")

    # 产品宣传片智能体：仅需文本模型，独立 API Key
    PRODUCT_PROMO_PROVIDER = _get(CONFIG, "agents.product_promo.text.provider")
    PRODUCT_PROMO_API_KEY = _get(CONFIG, "agents.product_promo.text.api_key")
    PRODUCT_PROMO_BASE_URL = _get(CONFIG, "agents.product_promo.text.base_url")
    PRODUCT_PROMO_MODEL = _get(CONFIG, "agents.product_promo.text.model")

    # 口播讲解智能体：仅需文本模型，独立 API Key
    TALK_EXPLAINER_PROVIDER = _get(CONFIG, "agents.talk_explainer.text.provider")
    TALK_EXPLAINER_API_KEY = _get(CONFIG, "agents.talk_explainer.text.api_key")
    TALK_EXPLAINER_BASE_URL = _get(CONFIG, "agents.talk_explainer.text.base_url")
    TALK_EXPLAINER_MODEL = _get(CONFIG, "agents.talk_explainer.text.model")

    # 自由创作 + 临时工作台：共用一套配置，独立 API Key
    FREE_CREATE_PROVIDER = _get(CONFIG, "agents.free_create.text.provider")
    FREE_CREATE_API_KEY = _get(CONFIG, "agents.free_create.text.api_key")
    FREE_CREATE_BASE_URL = _get(CONFIG, "agents.free_create.text.base_url")
    FREE_CREATE_MODEL = _get(CONFIG, "agents.free_create.text.model")
    # 知识创作智能体：仅需文本模型，独立 API Key
    VIBE_PROVIDER = _get(CONFIG, "agents.vibe.text.provider")
    VIBE_API_KEY = _get(CONFIG, "agents.vibe.text.api_key")
    VIBE_BASE_URL = _get(CONFIG, "agents.vibe.text.base_url")
    VIBE_MODEL = _get(CONFIG, "agents.vibe.text.model")

    LLM_API_KEY = DASHSCOPE_API_KEY
    LLM_BASE_URL = ""
    LLM_MODEL = _get(CONFIG, "models.llm")
    VLM_MODEL = _get(CONFIG, "models.vlm")
    IMAGE_IT2I_MODEL = _get(CONFIG, "models.image_it2i")
    IMAGE_T2I_MODEL = _get(CONFIG, "models.image_t2i")
    VIDEO_MODEL = _get(CONFIG, "models.video")
    VIDEO_FIRST_FRAME_MODEL = _get(CONFIG, "models.video_first_frame")
    VIDEO_START_END_MODEL = _get(CONFIG, "models.video_start_end")
    VIDEO_REFERENCE_MODEL = _get(CONFIG, "models.video_reference")
    VIDEO_RATIO = _get(CONFIG, "generation.video_ratio")
    VIDEO_RESOLUTION = _get(CONFIG, "generation.video_resolution")
    VIDEO_GENERATION_MODE = _get(CONFIG, "generation.video_generation_mode")
    STYLE = _get(CONFIG, "generation.style")
    TTS_PROVIDER = _get(CONFIG, "tts.provider", "mimo")
    TTS_MODEL = _get(CONFIG, "tts.model", "mimo-v2.5-tts")
    TTS_VOICE = _get(CONFIG, "tts.voice", "mimo_default")
    TTS_SPEED = _get(CONFIG, "tts.speed", 1.0)
    TTS_CUSTOM_BASE_URL = _get(CONFIG, "tts.custom.base_url", "https://api.openai.com/v1")
    TTS_CUSTOM_API_KEY = _get(CONFIG, "tts.custom.api_key", "")
    TTS_CUSTOM_MODEL = _get(CONFIG, "tts.custom.model", "tts-1")
    TTS_CUSTOM_VOICE = _get(CONFIG, "tts.custom.voice", "alloy")

    BASE_DIR = str(BASE_DIR)
    DATA_DIR = str(DATA_DIR)
    CODE_DIR = os.path.join(DATA_DIR, "code")
    RESULT_DIR = os.path.join(CODE_DIR, "result")
    TEMP_DIR = os.path.join(DATA_DIR, "temp")
    SESSION_DIR = os.path.join(CODE_DIR, "data", "sessions")
    TASK_DIR = os.path.join(CODE_DIR, "data", "tasks")
    TASK_RESULT_DIR = os.path.join(RESULT_DIR, "task")

    # 全局任务队列按类别的并发档位（text=纯文本 LLM，image=图片生成，video=视频生成）
    QUEUE_CONCURRENCY = _get(CONFIG, "queue_concurrency") or {}

    @classmethod
    def as_dict(cls) -> Dict[str, Any]:
        return copy.deepcopy(cls.CONFIG)

    @classmethod
    def masked_dict(cls) -> Dict[str, Any]:
        return _mask(cls.CONFIG)

    @classmethod
    def provider_proxy(cls, provider: str) -> str:
        provider_config = _get(cls.CONFIG, f"api_providers.{provider}", {})
        if not isinstance(provider_config, dict) or not _as_bool(provider_config.get("enable_proxy")):
            return ""
        return cls.PROXY or ""

    @classmethod
    def requests_proxies(cls, provider: str) -> Optional[Dict[str, str]]:
        proxy = cls.provider_proxy(provider)
        if not proxy:
            return None
        return {"http": proxy, "https": proxy}

    @classmethod
    def update_config(cls, values: Dict[str, Any]) -> Dict[str, Any]:
        clean = save_config(values, cls.CONFIG)
        cls.CONFIG = clean

        cls.HOST = _get(clean, "server.host")
        cls.PORT = _get(clean, "server.port")
        cls.LOG_LEVEL = _get(clean, "server.log_level")
        cls.DEBUG = cls.LOG_LEVEL == "DEBUG"
        cls.ACCESS_LOG = _get(clean, "server.access_log")

        cls.PRINT_MODEL_INPUT = _get(clean, "api_providers.common.print_model_input")
        cls.PROXY = _get(clean, "api_providers.common.proxy")

        cls.OPENAI_API_KEY = _get(clean, "api_providers.openai.api_key")
        cls.OPENAI_BASE_URL = _get(clean, "api_providers.openai.base_url")
        cls.OPENAI_ENABLE_PROXY = _get(clean, "api_providers.openai.enable_proxy")
        cls.GEMINI_API_KEY = _get(clean, "api_providers.gemini.api_key")
        cls.GOOGLE_GEMINI_BASE_URL = _get(clean, "api_providers.gemini.base_url")
        cls.GEMINI_ENABLE_PROXY = _get(clean, "api_providers.gemini.enable_proxy")
        cls.DEEPSEEK_API_KEY = _get(clean, "api_providers.deepseek.api_key")
        cls.DEEPSEEK_BASE_URL = _get(clean, "api_providers.deepseek.base_url")
        cls.DEEPSEEK_ENABLE_PROXY = _get(clean, "api_providers.deepseek.enable_proxy")
        cls.DASHSCOPE_API_KEY = _get(clean, "api_providers.dashscope.api_key")
        cls.DASHSCOPE_BASE_URL = _get(clean, "api_providers.dashscope.base_url")
        cls.DASHSCOPE_ENABLE_PROXY = _get(clean, "api_providers.dashscope.enable_proxy")
        cls.ARK_API_KEY = _get(clean, "api_providers.ark.api_key")
        cls.ARK_BASE_URL = _get(clean, "api_providers.ark.base_url")
        cls.ARK_ENABLE_PROXY = _get(clean, "api_providers.ark.enable_proxy")
        cls.KLING_API_KEY = _get(clean, "api_providers.kling.api_key")
        cls.KLING_BASE_URL = _get(clean, "api_providers.kling.base_url")
        cls.KLING_ENABLE_PROXY = _get(clean, "api_providers.kling.enable_proxy")
        cls.ZHIPU_API_KEY = _get(clean, "api_providers.zhipu.api_key")
        cls.ZHIPU_BASE_URL = _get(clean, "api_providers.zhipu.base_url")
        cls.ZHIPU_ENABLE_PROXY = _get(clean, "api_providers.zhipu.enable_proxy")
        cls.MINIMAX_API_KEY = _get(clean, "api_providers.minimax.api_key")
        cls.MINIMAX_BASE_URL = _get(clean, "api_providers.minimax.base_url")
        cls.MINIMAX_ENABLE_PROXY = _get(clean, "api_providers.minimax.enable_proxy")
        cls.HUNYUAN_API_KEY = _get(clean, "api_providers.hunyuan.api_key")
        cls.HUNYUAN_BASE_URL = _get(clean, "api_providers.hunyuan.base_url")
        cls.HUNYUAN_ENABLE_PROXY = _get(clean, "api_providers.hunyuan.enable_proxy")
        cls.STEPFUN_API_KEY = _get(clean, "api_providers.stepfun.api_key")
        cls.STEPFUN_BASE_URL = _get(clean, "api_providers.stepfun.base_url")
        cls.STEPFUN_ENABLE_PROXY = _get(clean, "api_providers.stepfun.enable_proxy")
        cls.RUNNINGHUB_API_KEY = _get(clean, "api_providers.runninghub.api_key")
        cls.RUNNINGHUB_BASE_URL = _get(clean, "api_providers.runninghub.base_url")
        cls.RUNNINGHUB_ENABLE_PROXY = _get(clean, "api_providers.runninghub.enable_proxy")

        cls.PRODUCT_PROMO_PROVIDER = _get(clean, "agents.product_promo.text.provider")
        cls.PRODUCT_PROMO_API_KEY = _get(clean, "agents.product_promo.text.api_key")
        cls.PRODUCT_PROMO_BASE_URL = _get(clean, "agents.product_promo.text.base_url")
        cls.PRODUCT_PROMO_MODEL = _get(clean, "agents.product_promo.text.model")

        cls.TALK_EXPLAINER_PROVIDER = _get(clean, "agents.talk_explainer.text.provider")
        cls.TALK_EXPLAINER_API_KEY = _get(clean, "agents.talk_explainer.text.api_key")
        cls.TALK_EXPLAINER_BASE_URL = _get(clean, "agents.talk_explainer.text.base_url")
        cls.TALK_EXPLAINER_MODEL = _get(clean, "agents.talk_explainer.text.model")

        cls.FREE_CREATE_PROVIDER = _get(clean, "agents.free_create.text.provider")
        cls.FREE_CREATE_API_KEY = _get(clean, "agents.free_create.text.api_key")
        cls.FREE_CREATE_BASE_URL = _get(clean, "agents.free_create.text.base_url")
        cls.FREE_CREATE_MODEL = _get(clean, "agents.free_create.text.model")
        cls.VIBE_PROVIDER = _get(clean, "agents.vibe.text.provider")
        cls.VIBE_API_KEY = _get(clean, "agents.vibe.text.api_key")
        cls.VIBE_BASE_URL = _get(clean, "agents.vibe.text.base_url")
        cls.VIBE_MODEL = _get(clean, "agents.vibe.text.model")

        cls.LLM_API_KEY = cls.DASHSCOPE_API_KEY
        cls.LLM_BASE_URL = ""
        cls.LLM_MODEL = _get(clean, "models.llm")
        cls.VLM_MODEL = _get(clean, "models.vlm")
        cls.IMAGE_IT2I_MODEL = _get(clean, "models.image_it2i")
        cls.IMAGE_T2I_MODEL = _get(clean, "models.image_t2i")
        cls.VIDEO_MODEL = _get(clean, "models.video")
        cls.VIDEO_FIRST_FRAME_MODEL = _get(clean, "models.video_first_frame")
        cls.VIDEO_START_END_MODEL = _get(clean, "models.video_start_end")
        cls.VIDEO_REFERENCE_MODEL = _get(clean, "models.video_reference")
        cls.VIDEO_RATIO = _get(clean, "generation.video_ratio")
        cls.VIDEO_RESOLUTION = _get(clean, "generation.video_resolution")
        cls.VIDEO_GENERATION_MODE = _get(clean, "generation.video_generation_mode")
        cls.STYLE = _get(clean, "generation.style")
        cls.TTS_PROVIDER = _get(clean, "tts.provider", "mimo")
        cls.TTS_MODEL = _get(clean, "tts.model", "mimo-v2.5-tts")
        cls.TTS_VOICE = _get(clean, "tts.voice", "mimo_default")
        cls.TTS_SPEED = _get(clean, "tts.speed", 1.0)
        cls.TTS_CUSTOM_BASE_URL = _get(clean, "tts.custom.base_url", "https://api.openai.com/v1")
        cls.TTS_CUSTOM_API_KEY = _get(clean, "tts.custom.api_key", "")
        cls.TTS_CUSTOM_MODEL = _get(clean, "tts.custom.model", "tts-1")
        cls.TTS_CUSTOM_VOICE = _get(clean, "tts.custom.voice", "alloy")
        return cls.as_dict()

    @classmethod
    def agent_block(cls, agent: Optional[str], category: str) -> Optional[Dict[str, Any]]:
        """返回智能体在指定类别下的配置块；智能体未声明该类别时返回 None。"""
        if not agent or category not in ("text", "image", "video"):
            return None
        if category not in AGENT_CATEGORY_MAP.get(agent, ()):
            return None
        block = _get(cls.CONFIG, f"agents.{agent}.{category}")
        return block if isinstance(block, dict) else None

    @classmethod
    def agent_model(cls, agent: Optional[str], category: str) -> str:
        block = cls.agent_block(agent, category)
        if not block:
            return ""
        return str(block.get("model") or "").strip()

    @classmethod
    def global_api_enabled(cls) -> bool:
        return _as_bool(_get(cls.CONFIG, "global_api.enabled"))

    @classmethod
    def global_block(cls, category: str) -> Dict[str, Any]:
        """全局 API 配置中某类别的配置块；未开启全局时返回空 dict。"""
        if not cls.global_api_enabled() or category not in GLOBAL_API_CATEGORY_ORDER:
            return {}
        block = _get(cls.CONFIG, f"global_api.{category}")
        return block if isinstance(block, dict) else {}

    @classmethod
    def global_model(cls, category: str) -> str:
        return str(cls.global_block(category).get("model") or "").strip()

    @classmethod
    def free_api_enabled(cls) -> bool:
        return _as_bool(_get(cls.CONFIG, "free_api.enabled"))

    @classmethod
    def free_block(cls, category: str) -> Dict[str, Any]:
        block = _get(cls.CONFIG, f"free_api.{category}")
        return block if isinstance(block, dict) else {}

    @classmethod
    def free_model(cls, category: str) -> str:
        block = cls.free_block(category)
        return str(block.get("model") or FREE_API_DEFAULT_MODELS.get(category, "")).strip()

    @classmethod
    def free_route_applies(cls, agent: Optional[str], category: str) -> bool:
        """免费版是否接管该流水线的该类别（优先级高于付费全局配置）。"""
        if category not in FREE_API_CATEGORY_ORDER:
            return False
        if not cls.free_api_enabled():
            return False
        if agent and agent in FREE_API_EXEMPT_AGENTS:
            return False
        return _as_bool(cls.free_block(category).get("enabled"))

    @classmethod
    def get_free_route(cls, category: str, agent: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """返回指向本机豆包免费版服务的可用路由（provider=doubao_free）。"""
        if not cls.free_route_applies(agent, category):
            return None
        try:
            from doubao_free.manager import get_manager

            manager = get_manager()
            settings = manager.settings()
        except Exception as exc:  # noqa: BLE001
            logger.warning("豆包免费版托管器不可用: %s", exc)
            return None
        strip_image = bool(settings.get("strip_watermark", True))
        strip_video = bool(settings.get("strip_video_watermark", True))
        return {
            "id": f"free:{category}",
            "name": f"free:{category}",
            "model": cls.free_model(category),
            "provider": FREE_API_PROVIDER,
            "base_url": manager.api_base(),
            "api_key": manager.token(),
            "proxy": "",
            "enable_proxy": False,
            "category": category,
            "strip_watermark": strip_image if category == "image" else strip_video,
            "strip_image_watermark": strip_image,
            "strip_video_watermark": strip_video,
            "service_enabled": _as_bool(settings.get("enabled")),
            "request_timeout": int(settings.get("request_timeout") or 300),
        }

    @classmethod
    def free_summary(cls) -> Dict[str, Any]:
        """给前端展示免费版接管范围与去水印开关。"""
        try:
            from doubao_free.manager import get_manager

            settings = get_manager().settings()
        except Exception:  # noqa: BLE001
            settings = dict(DEFAULT_CONFIG["doubao_free"])
        return {
            "enabled": cls.free_api_enabled(),
            "exempt_agents": sorted(FREE_API_EXEMPT_AGENTS),
            "categories": {
                category: {
                    "enabled": _as_bool(cls.free_block(category).get("enabled")),
                    "model": cls.free_model(category),
                    "options": list(FREE_API_MODEL_OPTIONS.get(category, ())),
                }
                for category in FREE_API_CATEGORY_ORDER
            },
            "strip_watermark": bool(settings.get("strip_watermark", True)),
            "strip_video_watermark": bool(settings.get("strip_video_watermark", True)),
        }

    @classmethod
    def global_route_applies(cls, agent: Optional[str], category: str) -> bool:
        """图文创作等豁免流水线不受全局配置影响。

        同时要求该类别已具备可用凭据：否则会出现「模型 id 换成全局的、
        凭据仍取智能体自己的」这种必然报错的组合。
        """
        if not cls.global_api_enabled() or agent in GLOBAL_API_EXEMPT_AGENTS:
            return False
        return bool(cls.get_global_route(category))

    @classmethod
    def get_global_route(cls, category: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """全局 API 配置启用时，返回该类别统一生效的路由。"""
        cat = category if category in GLOBAL_API_CATEGORY_ORDER else "text"
        block = cls.global_block(cat)
        if not block:
            return None
        provider = str(block.get("provider") or "").strip().lower()
        base_url = str(block.get("base_url") or "").strip()
        api_key = str(block.get("api_key") or "").strip()
        model = str(block.get("model") or "").strip()
        if not provider:
            return None
        provider_config = _get(cls.CONFIG, f"api_providers.{provider}", {})
        if not isinstance(provider_config, dict):
            provider_config = {}
        base_url = base_url or str(provider_config.get("base_url") or "").strip()
        api_key = api_key or str(provider_config.get("api_key") or "").strip()
        if not api_key and provider != "openai_compatible":
            return None
        if not base_url and provider == "openai_compatible":
            return None
        enable_proxy = _as_bool(block.get("enable_proxy")) or _as_bool(provider_config.get("enable_proxy"))
        return {
            "id": f"global:{cat}",
            "name": f"global:{cat}",
            "model": model,
            "provider": provider,
            "base_url": base_url,
            "api_key": api_key,
            "proxy": (cls.PROXY or "") if enable_proxy else "",
            "category": cat,
        }

    @classmethod
    def resolve_model(cls, model: str, category: str) -> str:
        """智能体配置了固定模型时优先使用，否则沿用调用方传入的模型。"""
        try:
            from core.agent_context import current_agent
        except Exception:  # pragma: no cover - 上下文模块缺失时保持全局行为
            agent = None
        else:
            agent = current_agent()
        if cls.free_route_applies(agent, category):
            free_model = cls.free_model(category)
            if free_model:
                return free_model
        if cls.global_route_applies(agent, category):
            global_model = cls.global_model(category)
            if global_model:
                return global_model
        if not agent:
            return model
        return cls.agent_model(agent, category) or model

    @classmethod
    def effective_models(cls, agent: Optional[str] = None) -> Dict[str, Any]:
        """返回各创作流程实际会使用的模型 id 及来源，供前端做生成前费用预估。

        优先级与 resolve_model 一致：全局 API 配置（免费版）>
        全局 API 配置（付费，对豁免智能体不生效）> 智能体单独配置 > 空串。
        """
        result: Dict[str, Dict[str, Any]] = {}
        for category in GLOBAL_API_CATEGORY_ORDER:
            model = ""
            source = "default"
            if cls.free_route_applies(agent, category):
                free_model = cls.free_model(category)
                if free_model:
                    model, source = free_model, "free"
            if not model and cls.global_route_applies(agent, category):
                global_model = cls.global_model(category)
                if global_model:
                    model, source = global_model, "global"
            if not model and agent:
                agent_model = cls.agent_model(agent, category)
                if agent_model:
                    model, source = agent_model, "agent"
            result[category] = {"model": model, "source": source}
        return {
            "agent": agent,
            "global_enabled": cls.global_api_enabled(),
            "free_enabled": cls.free_api_enabled(),
            "models": result,
        }

    @classmethod
    def get_agent_route(cls, category: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """当前智能体为该类别配置了独立 Key / 地址时，返回智能体专属路由。"""
        cat = category if category in ("text", "image", "video") else "text"
        try:
            from core.agent_context import current_agent
        except Exception:  # pragma: no cover - 上下文模块缺失时保持全局行为
            agent = None
        else:
            agent = current_agent()
        # 免费版优先级最高：接管后直接指向本机逆向豆包服务（且自带本地 Token）。
        free_route = cls.get_free_route(cat, agent)
        if free_route:
            return free_route
        if cls.global_route_applies(agent, cat):
            global_route = cls.get_global_route(cat)
            if global_route:
                return global_route
        block = cls.agent_block(agent, cat)
        if not block:
            return None
        provider = str(block.get("provider") or "").strip().lower()
        base_url = str(block.get("base_url") or "").strip()
        api_key = str(block.get("api_key") or "").strip()
        model = str(block.get("model") or "").strip()
        if not (api_key or base_url):
            # 仅配置了模型名时，仍走全局厂商路由 / 自定义模型路由。
            return None
        provider = provider or "dashscope"
        provider_config = _get(cls.CONFIG, f"api_providers.{provider}", {})
        if not isinstance(provider_config, dict):
            provider_config = {}
        base_url = base_url or str(provider_config.get("base_url") or "").strip()
        api_key = api_key or str(provider_config.get("api_key") or "").strip()
        if not api_key and provider != "openai_compatible":
            return None
        if not base_url and provider == "openai_compatible":
            return None
        enable_proxy = _as_bool(provider_config.get("enable_proxy"))
        return {
            "id": f"agent:{agent}:{cat}",
            "name": f"{agent}:{cat}",
            "model": model,
            "provider": provider,
            "base_url": base_url,
            "api_key": api_key,
            "proxy": (cls.PROXY or "") if enable_proxy else "",
            "category": cat,
        }

    @classmethod
    def get_custom_items(cls, category: str) -> list:
        items = _get(cls.CONFIG, f"model_custom.{category}.items", [])
        return items if isinstance(items, list) else []

    @classmethod
    def get_model_route(cls, model: str, category: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """按模型 ID 查找自定义配置，返回实际生效的厂商 / base_url / api_key / 代理。"""
        agent_route = cls.get_agent_route(category)
        if agent_route:
            return agent_route
        target = str(model or "").strip().lower()
        if not target:
            return None
        categories = [category] if category in ("text", "image", "video") else ["text", "image", "video"]
        for cat in categories:
            for item in cls.get_custom_items(cat):
                if str(item.get("model") or "").strip().lower() != target:
                    continue
                provider = str(item.get("provider") or "").strip().lower() or "openai_compatible"
                provider_config = _get(cls.CONFIG, f"api_providers.{provider}", {})
                if not isinstance(provider_config, dict):
                    provider_config = {}
                base_url = str(item.get("base_url") or "").strip() or str(provider_config.get("base_url") or "").strip()
                api_key = str(item.get("api_key") or "").strip() or str(provider_config.get("api_key") or "").strip()
                if provider == "openai_compatible":
                    enable_proxy = _as_bool(item.get("enable_proxy"))
                else:
                    enable_proxy = _as_bool(item.get("enable_proxy")) or _as_bool(provider_config.get("enable_proxy"))
                return {
                    "id": item.get("id"),
                    "name": item.get("name"),
                    "model": item.get("model"),
                    "provider": provider,
                    "base_url": base_url,
                    "api_key": api_key,
                    "proxy": (cls.PROXY or "") if enable_proxy else "",
                    "category": cat,
                }
        return None

    @classmethod
    def check_dirs(cls):
        data_dir = os.path.join(cls.CODE_DIR, "data")
        for directory in [
            cls.DATA_DIR,
            cls.CODE_DIR,
            data_dir,
            cls.SESSION_DIR,
            cls.TASK_DIR,
            cls.RESULT_DIR,
            cls.TASK_RESULT_DIR,
            cls.TEMP_DIR,
        ]:
            if not os.path.exists(directory):
                os.makedirs(directory, exist_ok=True)
                logger.info("Created directory: %s", directory)


def migrate_legacy_data() -> None:
    """旧版本打包时把用户数据写在程序目录（BASE_DIR/config.yaml、code、temp）。

    仅在打包环境显式声明 VIDEOCLAW_MIGRATE_LEGACY=1（由 Electron 主进程在
    首次启动时设置）时，把程序目录中的旧数据搬到 DATA_DIR，保证覆盖升级
    安装后用户数据不丢。搬完写入 data_version.json 标记，之后版本升级可
    基于该标记做增量数据迁移。

    开发模式（未设置 VIDEOCLAW_DATA_DIR）直接跳过，避免误搬仓库内数据。
    """
    if DATA_DIR == BASE_DIR:
        return
    if os.environ.get("VIDEOCLAW_MIGRATE_LEGACY") != "1":
        return
    marker = DATA_DIR / "data_version.json"
    if marker.exists():
        return
    for name in ("code", "temp", "config.yaml"):
        src = BASE_DIR / name
        dst = DATA_DIR / name
        if src.exists() and not dst.exists():
            try:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(dst))
                logger.info("Migrated legacy data: %s -> %s", src, dst)
            except Exception:
                logger.warning("Failed to migrate legacy data: %s", src, exc_info=True)
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(
        json.dumps({"version": 1, "migrated_at": datetime.now().isoformat()}),
        encoding="utf-8",
    )


def ensure_config_file() -> None:
    """首启把 config.yaml.example 复制为数据目录里的 config.yaml，方便用户编辑。"""
    if CONFIG_PATH.exists() or not CONFIG_EXAMPLE_PATH.exists():
        return
    try:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(CONFIG_EXAMPLE_PATH, CONFIG_PATH)
        logger.info("Created default config: %s", CONFIG_PATH)
    except Exception:
        logger.warning("Failed to create default config", exc_info=True)


migrate_legacy_data()
Config.check_dirs()
ensure_config_file()
settings = Config()
