"""语音合成（TTS）与声音克隆统一入口。

支持厂商：
- edge：微软 Edge TTS（免费、无需 API Key，不支持克隆）
- dashscope：阿里云百炼 CosyVoice（支持声音复刻）
- minimax：MiniMax 语音（支持声音克隆）
- custom：任意 OpenAI 兼容 /audio/speech 接口

厂商 API Key 复用「设置」中的 api_providers.dashscope / api_providers.minimax，
自定义厂商使用 tts.custom 下的独立配置。
"""

import asyncio
import os
import random
import string
from typing import Any, Awaitable, Callable, Dict, List, Optional

from config import Config

DEFAULT_TTS_VOICE = "zh-CN-YunjianNeural"

DEFAULT_TTS_PROVIDER = "edge"

DEFAULT_DASHSCOPE_MODEL = "cosyvoice-v2"

DEFAULT_MINIMAX_MODEL = "speech-2.8-hd"

# 厂商注册表：前端据此展示可选厂商与对应模型。
TTS_PROVIDERS: Dict[str, Dict[str, Any]] = {
    "edge": {
        "label": "微软 Edge TTS（免费）",
        "supports_clone": False,
        "implemented": True,
        "default_model": "",
        "models": [],
    },
    "dashscope": {
        "label": "阿里云百炼 CosyVoice",
        "supports_clone": True,
        "implemented": True,
        "default_model": DEFAULT_DASHSCOPE_MODEL,
        "models": [
            {"id": "cosyvoice-v2", "label": "CosyVoice v2（声音复刻）"},
            {"id": "cosyvoice-v1", "label": "CosyVoice v1"},
        ],
    },
    "minimax": {
        "label": "MiniMax 语音",
        "supports_clone": True,
        "implemented": True,
        "default_model": DEFAULT_MINIMAX_MODEL,
        "models": [
            {"id": "speech-2.8-hd", "label": "Speech-2.8-HD（高质量）"},
            {"id": "speech-2.8-turbo", "label": "Speech-2.8-Turbo（低延迟）"},
            {"id": "speech-2.6-turbo", "label": "Speech-2.6-Turbo"},
        ],
    },
    "custom": {
        "label": "自定义（OpenAI 兼容 TTS）",
        "supports_clone": False,
        "implemented": True,
        "default_model": "tts-1",
        "models": [],
    },
}


def speed_to_rate(speed: Optional[float]) -> str:
    value = 1.0 if speed is None else float(speed)
    percent = int(round((value - 1.0) * 100))
    sign = "+" if percent >= 0 else ""
    return f"{sign}{percent}%"


def list_tts_providers() -> List[Dict[str, object]]:
    """返回所有 TTS 厂商及其能力，供前端选择。"""
    return [{"id": provider_id, **meta} for provider_id, meta in TTS_PROVIDERS.items()]


def _write_bytes(output_path: str, data: bytes) -> None:
    os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
    with open(output_path, "wb") as buffer:
        buffer.write(data)


def _random_prefix() -> str:
    return "vc" + "".join(random.choices(string.ascii_lowercase + string.digits, k=6))


def _dashscope_api_key() -> str:
    key = (Config.DASHSCOPE_API_KEY or "").strip()
    if not key:
        raise RuntimeError("未配置 DashScope API Key，请在「设置」中填写阿里云百炼的 api_key。")
    return key


def _minimax_api_key() -> str:
    key = (Config.MINIMAX_API_KEY or "").strip()
    if not key:
        raise RuntimeError("未配置 MiniMax API Key，请在「设置」中填写 MiniMax 的 api_key。")
    return key


def _minimax_base() -> str:
    return (Config.MINIMAX_BASE_URL or "https://api.minimax.cn/v1").rstrip("/")


async def generate_edge_tts(
    text: str,
    output_path: str,
    voice: str = DEFAULT_TTS_VOICE,
    speed: float = 1.0,
    model: Optional[str] = None,
) -> str:
    try:
        import edge_tts
    except ImportError as exc:
        raise RuntimeError("edge-tts is required for audio generation. Install backend dependencies again.") from exc

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=speed_to_rate(speed))
    await communicate.save(output_path)
    return output_path


def _synthesize_dashscope(
    text: str,
    output_path: str,
    voice: str,
    speed: float,
    model: Optional[str],
) -> str:
    import dashscope
    from dashscope.audio.tts_v2 import AudioFormat, SpeechSynthesizer

    dashscope.api_key = _dashscope_api_key()
    synthesizer = SpeechSynthesizer(
        model=model or DEFAULT_DASHSCOPE_MODEL,
        voice=voice,
        speech_rate=float(speed or 1.0),
        format=AudioFormat.MP3_22050HZ_MONO_256KBPS,
    )
    audio = synthesizer.call(text)
    if not audio:
        raise RuntimeError("DashScope 语音合成返回为空，请检查音色与模型是否匹配。")
    _write_bytes(output_path, audio)
    return output_path


async def _generate_dashscope_tts(
    text: str,
    output_path: str,
    voice: str,
    speed: float,
    model: Optional[str] = None,
) -> str:
    return await asyncio.to_thread(_synthesize_dashscope, text, output_path, voice, speed, model)


async def _generate_minimax_tts(
    text: str,
    output_path: str,
    voice: str,
    speed: float,
    model: Optional[str] = None,
) -> str:
    import httpx

    payload = {
        "model": model or DEFAULT_MINIMAX_MODEL,
        "text": text,
        "stream": False,
        "voice_setting": {
            "voice_id": voice,
            "speed": float(speed or 1.0),
            "vol": 1,
            "pitch": 0,
        },
        "audio_setting": {
            "sample_rate": 32000,
            "bitrate": 128000,
            "format": "mp3",
            "channel": 1,
        },
    }
    async with httpx.AsyncClient(timeout=180) as client:
        resp = await client.post(
            f"{_minimax_base()}/t2a_v2",
            headers={
                "Authorization": f"Bearer {_minimax_api_key()}",
                "Content-Type": "application/json",
            },
            json=payload,
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"MiniMax 语音合成失败（HTTP {resp.status_code}）：{resp.text[:300]}")
    data = resp.json()
    base_resp = data.get("base_resp") or {}
    if base_resp.get("status_code") not in (0, None):
        raise RuntimeError(f"MiniMax 语音合成失败：{base_resp.get('status_msg') or base_resp}")
    audio_hex = (data.get("data") or {}).get("audio") or ""
    if not audio_hex:
        raise RuntimeError("MiniMax 语音合成返回为空。")
    _write_bytes(output_path, bytes.fromhex(audio_hex))
    return output_path


async def _generate_custom_tts(
    text: str,
    output_path: str,
    voice: str,
    speed: float,
    model: Optional[str] = None,
) -> str:
    import httpx

    base = (Config.TTS_CUSTOM_BASE_URL or "https://api.openai.com/v1").rstrip("/")
    api_key = (Config.TTS_CUSTOM_API_KEY or "").strip()
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    payload = {
        "model": model or Config.TTS_CUSTOM_MODEL or "tts-1",
        "input": text,
        "voice": voice or Config.TTS_CUSTOM_VOICE or "alloy",
        "response_format": "mp3",
        "speed": float(speed or 1.0),
    }
    async with httpx.AsyncClient(timeout=180) as client:
        resp = await client.post(f"{base}/audio/speech", headers=headers, json=payload)
    if resp.status_code >= 400:
        raise RuntimeError(f"自定义 TTS 合成失败（HTTP {resp.status_code}）：{resp.text[:300]}")
    _write_bytes(output_path, resp.content)
    return output_path


TtsHandler = Callable[[str, str, str, float, Optional[str]], Awaitable[str]]

_TTS_HANDLERS: Dict[str, TtsHandler] = {
    "edge": generate_edge_tts,
    "dashscope": _generate_dashscope_tts,
    "minimax": _generate_minimax_tts,
    "custom": _generate_custom_tts,
}


async def generate_tts(
    text: str,
    output_path: str,
    *,
    provider: Optional[str] = None,
    voice: Optional[str] = None,
    speed: float = 1.0,
    model: Optional[str] = None,
) -> str:
    """按厂商调度语音合成；未指定 provider 时回落到 Edge TTS。"""
    key = (provider or DEFAULT_TTS_PROVIDER).strip().lower()
    handler = _TTS_HANDLERS.get(key)
    if handler is None:
        raise ValueError(f"不支持的 TTS 厂商: {provider}")
    result_path = await handler(text, output_path, voice or DEFAULT_TTS_VOICE, speed, model)

    # TTS 入账：把语音合成费用写入当前 cost_scope（元/千字符）。
    # 免费厂商（edge）单价为 0，record_tts 会自动跳过，不会产生账目噪音。
    try:
        from core.cost_tracker import record_tts

        default_model = {
            "dashscope": DEFAULT_DASHSCOPE_MODEL,
            "minimax": DEFAULT_MINIMAX_MODEL,
            "custom": "tts-1",
        }.get(key, "")
        record_tts((model or "").strip() or default_model or None, len(text or ""))
    except Exception:
        pass
    return result_path


async def clone_voice_dashscope(
    sample_path: str,
    *,
    model: Optional[str] = None,
    language: str = "zh-CN",
    sample_url: Optional[str] = None,
) -> Dict[str, str]:
    """调用 DashScope 声音复刻接口，返回厂商音色 ID。

    DashScope 复刻接口需要可访问的音频 URL：优先使用调用方传入的 sample_url，
    否则尝试通过 DashScope OSS 上传本地样本。
    """
    import dashscope
    from dashscope.audio.tts_v2 import VoiceEnrollmentService

    api_key = _dashscope_api_key()
    dashscope.api_key = api_key
    target_model = model or DEFAULT_DASHSCOPE_MODEL

    url = (sample_url or "").strip()
    if not url:
        from dashscope.utils.oss_utils import upload_file

        url = upload_file(model=target_model, upload_path=sample_path, api_key=api_key)
    if not url:
        raise RuntimeError("DashScope 声音复刻需要可访问的音频 URL，请填写 sample_url 后重试。")

    language_hints = ["zh"] if (language or "").lower().startswith("zh") else [(language or "zh").split("-")[0]]
    service = VoiceEnrollmentService(api_key=api_key, model=target_model)
    voice_id = service.create_voice(
        target_model=target_model,
        prefix=_random_prefix(),
        url=url,
        language_hints=language_hints,
    )
    if not voice_id:
        raise RuntimeError("DashScope 声音复刻未返回 voice_id。")
    return {"voice_id": voice_id, "model": target_model}


async def clone_voice_minimax(
    sample_path: str,
    filename: str,
    *,
    model: Optional[str] = None,
    language: str = "zh-CN",
) -> Dict[str, str]:
    """调用 MiniMax 声音克隆接口（先上传文件，再创建音色）。"""
    import httpx

    base = _minimax_base()
    api_key = _minimax_api_key()
    headers = {"Authorization": f"Bearer {api_key}"}
    voice_id = "vc" + "".join(random.choices(string.ascii_lowercase + string.digits, k=10))

    async with httpx.AsyncClient(timeout=180) as client:
        with open(sample_path, "rb") as handle:
            upload_resp = await client.post(
                f"{base}/files/upload",
                headers=headers,
                data={"purpose": "voice_clone"},
                files={"file": (filename, handle, "application/octet-stream")},
            )
        if upload_resp.status_code >= 400:
            raise RuntimeError(f"MiniMax 音频上传失败（HTTP {upload_resp.status_code}）：{upload_resp.text[:300]}")
        upload_data = upload_resp.json()
        upload_base = upload_data.get("base_resp") or {}
        if upload_base.get("status_code") not in (0, None):
            raise RuntimeError(f"MiniMax 音频上传失败：{upload_base.get('status_msg') or upload_base}")
        file_id = (upload_data.get("file") or {}).get("file_id")
        if not file_id:
            raise RuntimeError("MiniMax 音频上传未返回 file_id。")

        clone_resp = await client.post(
            f"{base}/voice_clone",
            headers={**headers, "Content-Type": "application/json"},
            json={"file_id": file_id, "voice_id": voice_id},
        )
        if clone_resp.status_code >= 400:
            raise RuntimeError(f"MiniMax 声音克隆失败（HTTP {clone_resp.status_code}）：{clone_resp.text[:300]}")
        clone_data = clone_resp.json()
        clone_base = clone_data.get("base_resp") or {}
        if clone_base.get("status_code") not in (0, None):
            raise RuntimeError(f"MiniMax 声音克隆失败：{clone_base.get('status_msg') or clone_base}")

    return {"voice_id": voice_id, "model": model or DEFAULT_MINIMAX_MODEL}
