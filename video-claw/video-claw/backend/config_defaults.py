# -*- coding: utf-8 -*-
"""VideoClaw 默认配置（P2-8 从 config.py 拆出，避免单文件过长）。

config.py 仍然是对外入口：`from config import DEFAULT_CONFIG` 依旧可用。
"""
from typing import Any, Dict


def _free_block(enabled: bool = False, model: str = "") -> Dict[str, Any]:
    return {"enabled": enabled, "model": model}


def _agent_block(provider: str = "dashscope", base_url: str = "", model: str = "") -> Dict[str, Any]:
    return {"provider": provider, "api_key": "", "base_url": base_url, "model": model}


DEFAULT_CONFIG: Dict[str, Any] = {
    "project_name": "黑虎AI创作台",
    "server": {
        "host": "127.0.0.1",
        "port": 8000,
        "log_level": "INFO",
        "access_log": False,
    },
    # 全局任务队列按类别的并发档位（text=纯文本 LLM 调用，image=图片生成，video=视频生成）
    "queue_concurrency": {
        "text": 2,
        "image": 2,
        "video": 1,
        "default": 1,
    },
    "api_providers": {
        "common": {
            "print_model_input": False,
            "proxy": "",
        },
        "openai": {
            "api_key": "",
            "base_url": "https://api.openai.com/v1",
            "enable_proxy": False,
        },
        "gemini": {
            "api_key": "",
            "base_url": "https://generativelanguage.googleapis.com/v1beta",
            "enable_proxy": False,
        },
        "deepseek": {
            "api_key": "",
            "base_url": "https://api.deepseek.com/v1",
            "enable_proxy": False,
        },
        "dashscope": {
            "api_key": "",
            "base_url": "https://dashscope.aliyuncs.com/api/v1",
            "enable_proxy": False,
        },
        "ark": {
            "api_key": "",
            "base_url": "https://ark.cn-beijing.volces.com/api/v3",
            "enable_proxy": False,
        },
        "kling": {
            "base_url": "https://api-beijing.klingai.com",
            "api_key": "",
            "enable_proxy": False,
        },
        "zhipu": {
            "api_key": "",
            "base_url": "https://open.bigmodel.cn/api/paas/v4",
            "enable_proxy": False,
        },
        "minimax": {
            "api_key": "",
            "base_url": "https://api.minimax.cn/v1",
            "enable_proxy": False,
        },
        "mimo": {
            "api_key": "",
            "base_url": "https://api.xiaomimimo.com/v1",
            "enable_proxy": False,
        },
        "hunyuan": {
            "api_key": "",
            "base_url": "https://tokenhub.tencentmaas.com/v1",
            "enable_proxy": False,
        },
        "stepfun": {
            "api_key": "",
            "base_url": "https://api.stepfun.com/v1",
            "enable_proxy": False,
        },
        "kimi": {
            "api_key": "",
            "base_url": "https://api.moonshot.cn/v1",
            "enable_proxy": False,
        },
        "runninghub": {
            "api_key": "",
            "base_url": "https://www.runninghub.cn",
            "enable_proxy": False,
        },
    },
    # 全局 API 配置：开启后除 GLOBAL_API_EXEMPT_AGENTS 之外的所有流水线统一使用这里的模型。
    "global_api": {
        "enabled": True,
        "text": {
            "vendor": "deepseek",
            "provider": "deepseek",
            "base_url": "https://api.deepseek.com/v1",
            "model": "deepseek-v4-pro",
            "api_key": "",
            "enable_proxy": False,
        },
        "image": {
            "vendor": "seedream",
            "provider": "ark",
            "base_url": "https://ark.cn-beijing.volces.com/api/v3",
            "model": "doubao-seedream-5-5-261028",
            "api_key": "",
            "enable_proxy": False,
        },
        "video": {
            "vendor": "runninghub",
            "provider": "runninghub",
            "base_url": "https://www.runninghub.cn",
            "model": "/openapi/v2/alibaba/wan-3.0/reference-to-video",
            "api_key": "",
            "enable_proxy": False,
        },
    },
    # 豆包免费版服务本体（逆向 doubao2api，仅监听 127.0.0.1）。
    "doubao_free": {
        "enabled": False,
        "auto_start": False,
        "host": "127.0.0.1",
        "port": 9190,
        "api_key": "doubao-free-local",
        "headless": "auto",
        "browser_data": "",
        "rpm_limit": 20,
        "request_timeout": 300,
        "strip_watermark": True,
        "strip_video_watermark": True,
        "auto_delete_conv": True,
    },
    # 全局 API 配置（免费版）：接管除 FREE_API_EXEMPT_AGENTS 之外的所有流水线。
    "free_api": {
        "enabled": False,
        "text": _free_block(True, "doubao-2.1-turbo"),
        "image": _free_block(True, "doubao-image"),
        "video": _free_block(True, "doubao-video"),
    },
    "model_custom": {
        "onekey_active": "",
        "text": {"active": "", "items": []},
        "image": {"active": "", "items": []},
        "video": {"active": {"first_frame": "", "start_end": "", "reference": ""}, "items": []},
    },
    "models": {
        "llm": "qwen4-max",
        "vlm": "qwen3.8-max",
        "image_it2i": "wan2.7-image",
        "image_t2i": "wan2.7-image",
        "video": "wan2.7-i2v",
        "video_first_frame": "wan2.7-i2v",
        "video_start_end": "wan2.7-i2v",
        "video_reference": "wan2.7-r2v",
    },
    "tts": {
        "provider": "mimo",
        "model": "mimo-v2.5-tts",
        "voice": "mimo_default",
        "speed": 1.0,
        "custom": {
            "base_url": "https://api.openai.com/v1",
            "api_key": "",
            "model": "tts-1",
            "voice": "alloy",
        },
    },
    "generation": {
        "style": "realistic",
        "video_ratio": "16:9",
        "video_resolution": "720P",
        "video_generation_mode": "first_frame",
    },
    "agents": {
        "standard": {
            "text": _agent_block(),
            "image": _agent_block(),
            "video": _agent_block(),
        },
        "action_transfer": {
            "video": _agent_block(
                "ark",
                "https://ark.cn-beijing.volces.com/api/v3",
                "doubao-seedance-2-5-260628",
            ),
        },
        "digital_human": {
            "text": _agent_block(),
            "image": _agent_block(),
            "video": _agent_block(),
        },
        "short_drama": {
            "text": _agent_block(),
            "image": _agent_block(),
            "video": _agent_block(),
        },
        "product_promo": {
            "text": _agent_block("deepseek", "https://api.deepseek.com/v1", "deepseek-v4-pro"),
        },
        "talk_explainer": {
            "text": _agent_block("deepseek", "https://api.deepseek.com/v1", "deepseek-v4-pro"),
        },
        "vibe": {
            "text": _agent_block("deepseek", "https://api.deepseek.com/v1", "deepseek-v4-pro"),
            "image": _agent_block(
                "ark",
                "https://ark.cn-beijing.volces.com/api/v3",
                "doubao-seedream-5-5-261028",
            ),
        },
        "free_create": {
            "text": _agent_block(),
            "image": _agent_block(),
            "video": _agent_block(),
        },
        "image_text": {
            "text": _agent_block(
                "openai_compatible",
                "https://api2.laozhang.ai/v1",
                "gemini-4-argon",
            ),
            "image": _agent_block(
                "image_api",
                "https://api2.laozhang.ai/v1",
                "gemini-3.1-flash-image",
            ),
        },
    },
}
