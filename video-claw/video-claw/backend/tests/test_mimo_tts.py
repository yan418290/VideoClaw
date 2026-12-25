# -*- coding: utf-8 -*-
"""小米 MiMo TTS 默认配置、模型能力与请求体构造自检（不发网络请求）。"""
import re
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from config_defaults import DEFAULT_CONFIG  # noqa: E402
from models.config_model import MODEL_CONFIG  # noqa: E402
from pipelines import tts  # noqa: E402

MIMO_MODEL_IDS = ["mimo-v2.5-tts", "mimo-v2.5-tts-voicedesign", "mimo-v2.5-tts-voiceclone"]


def test_default_tts_is_mimo():
    assert DEFAULT_CONFIG["tts"]["provider"] == "mimo"
    assert DEFAULT_CONFIG["tts"]["model"] == "mimo-v2.5-tts"
    assert DEFAULT_CONFIG["tts"]["voice"] == "mimo_default"
    assert DEFAULT_CONFIG["api_providers"]["mimo"]["base_url"] == "https://api.xiaomimimo.com/v1"
    assert tts.DEFAULT_TTS_PROVIDER == "mimo"
    assert tts.DEFAULT_TTS_VOICE == "mimo_default"
    assert tts.DEFAULT_MIMO_MODEL == "mimo-v2.5-tts"


def test_mimo_lists_only_three_free_models():
    models = tts.TTS_PROVIDERS["mimo"]["models"]
    assert [item["id"] for item in models] == MIMO_MODEL_IDS
    registered = MODEL_CONFIG["models"]
    for model_id in MIMO_MODEL_IDS:
        meta = registered[model_id]
        assert meta["provider"] == "mimo"
        assert meta["price_per_1k_char"] == 0
        assert "免费" in meta["price_text"]
    by_id = {item["id"]: item for item in models}
    assert by_id["mimo-v2.5-tts"]["presets"]
    assert by_id["mimo-v2.5-tts"]["supports_clone"] is False
    assert by_id["mimo-v2.5-tts"]["supports_voice_design"] is False
    assert by_id["mimo-v2.5-tts-voicedesign"]["supports_voice_design"] is True
    assert by_id["mimo-v2.5-tts-voiceclone"]["supports_clone"] is True


def test_build_preset_payload():
    payload = tts._build_mimo_payload("你好", None, "茉莉", "out.mp3")
    assert payload["model"] == "mimo-v2.5-tts"
    assert payload["audio"] == {"format": "wav", "voice": "茉莉"}
    assert payload["messages"] == [{"role": "assistant", "content": "你好"}]


def test_build_voicedesign_payload():
    payload = tts._build_mimo_payload("你好", "mimo-v2.5-tts-voicedesign", "温柔女声", "out.mp3")
    assert payload["audio"] == {"format": "wav"}
    assert payload["messages"] == [
        {"role": "user", "content": "温柔女声"},
        {"role": "assistant", "content": "你好"},
    ]


def test_build_voiceclone_payload():
    uri = "data:audio/wav;base64,AAAA"
    payload = tts._build_mimo_payload("你好", "mimo-v2.5-tts-voiceclone", uri, "out.mp3")
    assert payload["audio"] == {"format": "wav", "voice": uri}
    assert payload["messages"] == [{"role": "assistant", "content": "你好"}]


def test_voiceclone_requires_reference():
    with pytest.raises(RuntimeError):
        tts._build_mimo_payload("你好", "mimo-v2.5-tts-voiceclone", "not-a-uri", "out.wav")


def test_reject_unsupported_mimo_model():
    with pytest.raises(RuntimeError):
        tts._build_mimo_payload("你好", "mimo-other", "mimo_default", "out.wav")


def test_generate_tts_uses_provider_default_voice(monkeypatch):
    captured = {}

    async def fake_handler(text, output_path, voice, speed, model):
        captured["voice"] = voice
        return output_path

    monkeypatch.setitem(tts._TTS_HANDLERS, "edge", fake_handler)
    monkeypatch.setitem(tts._TTS_HANDLERS, "mimo", fake_handler)
    import asyncio

    asyncio.run(tts.generate_tts("你好", "out.mp3", provider="edge"))
    assert captured["voice"] == "zh-CN-YunjianNeural"
    asyncio.run(tts.generate_tts("你好", "out.mp3", provider="mimo"))
    assert captured["voice"] == "mimo_default"


def test_resolve_mimo_model_by_purpose():
    assert tts.resolve_mimo_tts_model("mimo_default") == "mimo-v2.5-tts"
    assert tts.resolve_mimo_tts_model("茉莉") == "mimo-v2.5-tts"
    assert tts.resolve_mimo_tts_model("") == "mimo-v2.5-tts"
    assert tts.resolve_mimo_tts_model("mimo_default", "mimo-v2.5-tts") == "mimo-v2.5-tts"
    assert tts.resolve_mimo_tts_model("mimo_vc_abc123") == "mimo-v2.5-tts-voiceclone"
    assert tts.resolve_mimo_tts_model("data:audio/wav;base64,AAAA") == "mimo-v2.5-tts-voiceclone"
    # 自动按音色/用途决定模型，配置里残留的 MiMo 模型选择不覆盖
    assert tts.resolve_mimo_tts_model("mimo_default", "mimo-v2.5-tts-voiceclone") == "mimo-v2.5-tts"
    assert tts.resolve_mimo_tts_model("温柔知性的年轻女声") == "mimo-v2.5-tts-voicedesign"
    assert tts.resolve_mimo_tts_model("温柔女声", "mimo-v2.5-tts") == "mimo-v2.5-tts-voicedesign"
    assert tts.resolve_mimo_tts_model("mimo_default", "mimo-v2.5-tts-voicedesign") == "mimo-v2.5-tts"


def test_generate_tts_auto_routes_mimo_models(monkeypatch):
    calls = []

    async def fake_handler(text, output_path, voice, speed, model):
        calls.append({"voice": voice, "model": model})
        return output_path

    monkeypatch.setitem(tts._TTS_HANDLERS, "mimo", fake_handler)
    import asyncio

    asyncio.run(tts.generate_tts("你好", "out.mp3", provider="mimo", model="mimo-v2.5-tts"))
    asyncio.run(tts.generate_tts("你好", "out.mp3", provider="mimo", voice="茉莉"))
    asyncio.run(tts.generate_tts("你好", "out.mp3", provider="mimo", voice="mimo_vc_abc123"))
    asyncio.run(tts.generate_tts("你好", "out.mp3", provider="mimo", voice="温柔知性的年轻女声", model="mimo-v2.5-tts"))
    assert [item["model"] for item in calls] == [
        "mimo-v2.5-tts",
        "mimo-v2.5-tts",
        "mimo-v2.5-tts-voiceclone",
        "mimo-v2.5-tts-voicedesign",
    ]
    assert [item["voice"] for item in calls] == ["mimo_default", "茉莉", "mimo_vc_abc123", "温柔知性的年轻女声"]


def test_mimo_clone_saves_reference_and_returns_clone_model(tmp_path, monkeypatch):
    monkeypatch.setattr(tts, "_mimo_voice_dir", lambda: str(tmp_path))
    sample = tmp_path / "sample.wav"
    sample.write_bytes(b"RIFF0000WAVE")
    import asyncio

    result = asyncio.run(tts.clone_voice_mimo(str(sample), "sample.wav"))
    assert result["model"] == "mimo-v2.5-tts-voiceclone"
    assert result["voice_id"].startswith("mimo_vc_")
    assert (tmp_path / f"{result['voice_id']}.wav").exists()
    payload = tts._build_mimo_payload("你好", result["model"], result["voice_id"], "out.mp3")
    assert payload["audio"]["voice"].startswith("data:audio/wav;base64,")


def test_design_voice_asset_endpoint_and_store(tmp_path, monkeypatch):
    import asyncio

    import assets_store
    from api.routers import assets as assets_router
    from fastapi import HTTPException

    monkeypatch.setattr(assets_store, "ASSETS_DIR", str(tmp_path))
    monkeypatch.setattr(assets_store, "ASSETS_FILES_DIR", str(tmp_path / "files"))
    monkeypatch.setattr(assets_store, "ASSETS_INDEX_PATH", str(tmp_path / "index.json"))

    resp = asyncio.run(
        assets_router.design_voice(
            assets_router.VoiceDesignRequest(
                name="温柔女声",
                description="温柔知性的年轻女声，语速偏慢",
                provider="mimo",
            )
        )
    )
    assert resp["id"].startswith("AST-")
    assert resp["category"] == "voice"
    assert resp["voice"]["provider"] == "mimo"
    assert resp["voice"]["model"] == "mimo-v2.5-tts-voicedesign"
    assert resp["voice"]["status"] == "designed"
    assert resp["voice"]["source"] == "design"
    assert resp["voice"]["voice_id"] == "温柔知性的年轻女声，语速偏慢"
    assert resp["design"]["status"] == "designed"
    items = assets_store.list_assets()["items"]
    assert len(items) == 1
    assert items[0]["id"] == resp["id"]

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            assets_router.design_voice(
                assets_router.VoiceDesignRequest(description="", provider="mimo")
            )
        )
    assert exc_info.value.status_code == 400
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            assets_router.design_voice(
                assets_router.VoiceDesignRequest(description="温柔女声", provider="edge")
            )
        )
    assert exc_info.value.status_code == 400


def test_settings_tts_meta_matches_backend_models():
    source = (BACKEND_DIR.parent / "frontend" / "app" / "settings" / "constants.ts").read_text(encoding="utf-8")
    mimo_block = source[source.index("  mimo: {"):source.index("  dashscope: {")]
    match = re.search(r"models:\s*\[([^\]]*)\]", mimo_block)
    assert match, "找不到 TTS_PROVIDER_META.mimo.models"
    ids = re.findall(r"'([^']+)'", match.group(1))
    assert ids == MIMO_MODEL_IDS
    assert "supportsClone: true" in mimo_block
    assert "supportsVoiceDesign: true" in mimo_block
