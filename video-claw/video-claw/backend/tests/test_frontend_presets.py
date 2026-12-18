# -*- coding: utf-8 -*-
"""P0-2 防漂移校验：前端模型预设必须能在后端 MODEL_CONFIG 中找到。

解析 frontend/app/settings/page.tsx 里的厂商预设模型列表（TEXT/IMAGE/VIDEO/
GLOBAL_*_VENDORS 与 IMAGE_TEXT_*_MODELS），逐个 id 校验是否已注册。
允许两类例外：
1) zhipu / kimi / moonshot：客户端真实支持但未进注册表的厂商白名单；
2) RunningHub：以 /openapi/ 开头的接口路径模型，运行时动态注册。
"""
import os
import re
import sys

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from models.config_model import MODEL_CONFIG  # noqa: E402

FRONTEND_SETTINGS_DIR = os.path.join(BACKEND_DIR, "..", "frontend", "app", "settings")
# P1-7 拆分后：常量表在 constants.ts，页面主体在 page.tsx，预设校验需覆盖两者
FRONTEND_SETTINGS_FILES = [
    os.path.join(FRONTEND_SETTINGS_DIR, "page.tsx"),
    os.path.join(FRONTEND_SETTINGS_DIR, "constants.ts"),
]


def _read_frontend_sources() -> str:
    return "\n".join(
        open(path, "r", encoding="utf-8").read() for path in FRONTEND_SETTINGS_FILES
    )

# 客户端支持但有意不进 MODEL_CONFIG 的厂商模型白名单
CALLABLE_EXCEPTIONS = {
    "glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.2", "glm-5.1", "glm-5",
    # TTS 音色模型：由 pipelines/tts.py 的 TTS_PROVIDERS 管理，不走 MODEL_CONFIG
    "cosyvoice-v2", "cosyvoice-v1",
    "speech-2.8-hd", "speech-2.8-turbo", "speech-2.6-turbo",
}

MODEL_ARRAY_RE = re.compile(r"models:\s*\[([^\]]*)\]", re.S)
LIST_RE = re.compile(r"'([^']+)'")
MODEL_NAME_RE = re.compile(
    r"'([a-zA-Z0-9][a-zA-Z0-9._/-]*)'\s*,?\s*(?://)?\s*$"
)


def _extract_model_ids() -> list[str]:
    source = _read_frontend_sources()
    ids: list[str] = []
    for block in MODEL_ARRAY_RE.findall(source):
        for token in LIST_RE.findall(block):
            token = token.strip()
            if token and token not in ids:
                ids.append(token)
    # IMAGE_TEXT_TEXT_MODELS / IMAGE_TEXT_IMAGE_MODELS（形如 'model-id',）
    for name in ("IMAGE_TEXT_TEXT_MODELS", "IMAGE_TEXT_IMAGE_MODELS"):
        match = re.search(name + r"\s*=\s*\[([^\]]*)\]", source, re.S)
        if not match:
            continue
        for token in LIST_RE.findall(match.group(1)):
            token = token.strip()
            if token and token not in ids:
                ids.append(token)
    return ids


def test_settings_page_exists():
    missing = [path for path in FRONTEND_SETTINGS_FILES if not os.path.exists(path)]
    assert not missing, f"找不到前端预设文件: {missing}"


def test_frontend_preset_models_are_registered():
    registered = MODEL_CONFIG.get("models", {})
    unknown = []
    for model_id in _extract_model_ids():
        if "/" in model_id:  # RunningHub 动态注册路径模型
            assert model_id in registered, f"RunningHub 默认模型未注册: {model_id}"
            continue
        if model_id in CALLABLE_EXCEPTIONS:
            continue
        if model_id not in registered:
            unknown.append(model_id)
    assert not unknown, "前端预设引用了后端未注册的模型: %s" % ", ".join(unknown)


def test_runninghub_default_model_registered():
    registered = MODEL_CONFIG.get("models", {})
    source = _read_frontend_sources()
    match = re.search(r"RUNNINGHUB_DEFAULT_MODEL\s*=\s*'([^']+)'", source)
    assert match, "找不到 RUNNINGHUB_DEFAULT_MODEL"
    assert match.group(1) in registered, "RunningHub 默认模型已失效，请更新前端默认值"
