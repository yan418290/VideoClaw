"""语音合成（TTS）与声音克隆统一入口。

支持厂商：
- mimo：小米 MiMo TTS（默认，预置音色 / 音色设计 / 音色克隆，当前限时免费）
- edge：微软 Edge TTS（免费、无需 API Key，不支持克隆）
- dashscope：阿里云百炼 CosyVoice（支持声音复刻）
- minimax：MiniMax 语音（支持声音克隆）
- custom：任意 OpenAI 兼容 /audio/speech 接口

厂商 API Key 复用「设置」中的 api_providers.mimo / dashscope / minimax，
自定义厂商使用 tts.custom 下的独立配置。
"""

import asyncio
import base64
import os
import random
import string
from typing import Any, Awaitable, Callable, Dict, List, Optional

from config import Config

DEFAULT_TTS_VOICE = "mimo_default"

DEFAULT_TTS_PROVIDER = "mimo"

DEFAULT_DASHSCOPE_MODEL = "cosyvoice-v2"

DEFAULT_MINIMAX_MODEL = "speech-2.8-hd"

DEFAULT_MIMO_MODEL = "mimo-v2.5-tts"
MIMO_TTS_MODEL = "mimo-v2.5-tts"
MIMO_VOICEDESIGN_MODEL = "mimo-v2.5-tts-voicedesign"
MIMO_VOICECLONE_MODEL = "mimo-v2.5-tts-voiceclone"
MIMO_MODELS = (MIMO_TTS_MODEL, MIMO_VOICEDESIGN_MODEL, MIMO_VOICECLONE_MODEL)
MIMO_DEFAULT_VOICE = "mimo_default"

# 厂商注册表：前端据此展示可选厂商与对应模型。
TTS_PROVIDERS: Dict[str, Dict[str, Any]] = {
    "mimo": {
        "label": "小米 MiMo（限时免费）",
        "supports_clone": True,
        "supports_voice_design": True,
        "implemented": True,
        "default_model": DEFAULT_MIMO_MODEL,
        "default_voice": MIMO_DEFAULT_VOICE,
        "clone_model": "mimo-v2.5-tts-voiceclone",
        "models": [
            {
                "id": "mimo-v2.5-tts",
                "label": "MiMo-V2.5-TTS（默认配音模型·限时免费）",
                "price": "限时免费（¥0）",
                "supports_clone": False,
                "supports_voice_design": False,
                "presets": ["mimo_default", "冰糖", "茉莉", "苏打", "白桦", "Mia", "Chloe", "Milo", "Dean"],
                "description": "使用官方预置音色，支持唱歌；不支持音色克隆 / 音色设计。",
            },
            {
                "id": "mimo-v2.5-tts-voicedesign",
                "label": "MiMo-V2.5-TTS-VoiceDesign（文字设计音色·限时免费）",
                "price": "限时免费（¥0）",
                "supports_clone": False,
                "supports_voice_design": True,
                "presets": [],
                "description": "用文字描述设计音色：直接在「音色」栏填写如「温柔清晰的年轻女声」等描述。",
            },
            {
                "id": "mimo-v2.5-tts-voiceclone",
                "label": "MiMo-V2.5-TTS-VoiceClone（克隆声音·限时免费）",
                "price": "限时免费（¥0）",
                "supports_clone": True,
                "supports_voice_design": False,
                "presets": [],
                "description": "克隆参考音频音色：选择「我的资产 → 声音」中已克隆的 MiMo 音色，或填写 data:audio/wav;base64,... 音频。",
            },
        ],
        "voices": [
            {"id": "mimo_default", "label": "默认音色"},
            {"id": "冰糖", "label": "冰糖 · 女声"},
            {"id": "茉莉", "label": "茉莉 · 女声"},
            {"id": "苏打", "label": "苏打"},
            {"id": "白桦", "label": "白桦 · 男声"},
            {"id": "Mia", "label": "Mia · 英文"},
            {"id": "Chloe", "label": "Chloe · 英文"},
            {"id": "Milo", "label": "Milo · 英文"},
            {"id": "Dean", "label": "Dean · 英文"},
        ],
    },
    "edge": {
        "label": "微软 Edge TTS（免费）",
        "supports_clone": False,
        "implemented": True,
        "default_model": "",
        "default_voice": "zh-CN-YunjianNeural",
        "models": [],
    },
    "dashscope": {
        "label": "阿里云百炼 CosyVoice",
        "supports_clone": True,
        "implemented": True,
        "default_model": DEFAULT_DASHSCOPE_MODEL,
        "default_voice": "longxiaochun",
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
        "default_voice": "female-shaonv",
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
        "default_voice": "alloy",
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


def resolve_mimo_tts_model(voice: Optional[str], model: Optional[str] = None) -> str:
    """按用途自动选择 MiMo 模型：预置音色→配音，克隆样本→克隆，其余描述→音色设计。"""
    value = (voice or "").strip()
    explicit = (model or "").strip()
    if explicit and explicit not in MIMO_MODELS:
        return explicit
    presets = {item["id"] for item in TTS_PROVIDERS["mimo"]["voices"]}
    if value.startswith("mimo_vc_") or value.startswith("data:audio/"):
        return MIMO_VOICECLONE_MODEL
    if not value or value in presets:
        return MIMO_TTS_MODEL
    # MiMo 的模型由音色/用途决定，配置里残留的旧模型选择不应覆盖自动判断。
    return MIMO_VOICEDESIGN_MODEL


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


def _mimo_api_key() -> str:
    key = (getattr(Config, "MIMO_API_KEY", "") or "").strip()
    if not key:
        raise RuntimeError("未配置小米 MiMo API Key，请在「设置 → 语音合成 TTS」中填写小米 MiMo 的 api_key。")
    return key


def _mimo_base() -> str:
    return (getattr(Config, "MIMO_BASE_URL", "") or "https://api.xiaomimimo.com/v1").rstrip("/")


def _mimo_voice_dir() -> str:
    return os.path.join(Config.TEMP_DIR, "mimo_voices")


_MIMO_AUDIO_MIME = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "mpeg": "audio/mpeg",
    "m4a": "audio/mp4",
    "aac": "audio/aac",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
}


def _mimo_clone_voice_uri(voice: str) -> str:
    """把克隆音色转换为 MiMo voiceclone 需要的音频 data URI。"""
    value = (voice or "").strip()
    if value.startswith("data:audio/"):
        return value
    if value.startswith("mimo_vc_"):
        if not all(ch.isalnum() or ch == "_" for ch in value):
            raise RuntimeError("无效的 MiMo 克隆音色 ID。")
        store = _mimo_voice_dir()
        if os.path.isdir(store):
            match = next(
                (name for name in os.listdir(store) if os.path.splitext(name)[0] == value),
                "",
            )
            if match:
                ext = os.path.splitext(match)[1].lower().lstrip(".")
                with open(os.path.join(store, match), "rb") as handle:
                    encoded = base64.b64encode(handle.read()).decode("ascii")
                return f"data:{_MIMO_AUDIO_MIME.get(ext, 'audio/wav')};base64,{encoded}"
        raise RuntimeError("未找到对应的 MiMo 克隆音色样本，请在「我的资产 → 声音」重新克隆。")
    raise RuntimeError(
        "MiMo 音色克隆需要选择已克隆声音或填写 data:audio/wav;base64,... 参考音频。"
    )


def _build_mimo_payload(text: str, model: Optional[str], voice: str, output_path: str) -> Dict[str, Any]:
    """构造 MiMo chat/completions TTS 请求体（纯函数便于单测）。"""
    target_model = (model or "").strip() or DEFAULT_MIMO_MODEL
    if target_model not in MIMO_MODELS:
        raise RuntimeError(f"不支持的 MiMo TTS 模型: {target_model}")
    # MiMo 返回 WAV base64（24kHz 单声道），需要 mp3 时由下方解码后转码。
    audio: Dict[str, Any] = {"format": "wav"}
    messages: List[Dict[str, str]] = []
    voice_value = (voice or "").strip()
    if target_model == "mimo-v2.5-tts-voicedesign":
        description = voice_value if voice_value and voice_value != MIMO_DEFAULT_VOICE else "自然、清晰、标准的普通话旁白音色"
        messages.append({"role": "user", "content": description})
    elif target_model == "mimo-v2.5-tts-voiceclone":
        audio["voice"] = _mimo_clone_voice_uri(voice_value)
    else:
        audio["voice"] = voice_value or MIMO_DEFAULT_VOICE
    messages.append({"role": "assistant", "content": text or ""})
    return {"model": target_model, "messages": messages, "audio": audio}


def _mimo_to_mp3(raw_wav: bytes, output_path: str, speed: float) -> None:
    """把 MiMo 返回的 WAV 转成 mp3；无 ffmpeg 时退回写原始 WAV 字节。"""
    import shutil
    import subprocess
    import tempfile

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        _write_bytes(output_path, raw_wav)
        return
    os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(suffix=".wav", dir=os.path.dirname(output_path) or ".")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw_wav)
        cmd = [ffmpeg, "-y", "-i", tmp_path]
        factor = max(0.5, min(2.0, float(speed or 1.0)))
        if abs(factor - 1.0) > 0.01:
            cmd += ["-af", f"atempo={factor:.2f}"]
        cmd += ["-codec:a", "libmp3lame", "-qscale:a", "4", output_path]
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180)
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


async def _generate_mimo_tts(
    text: str,
    output_path: str,
    voice: str,
    speed: float,
    model: Optional[str] = None,
) -> str:
    import httpx

    payload = _build_mimo_payload(text, model, voice, output_path)
    headers = {
        "Authorization": f"Bearer {_mimo_api_key()}",
        "Content-Type": "application/json",
    }
    url = f"{_mimo_base()}/chat/completions"
    last_error = ""
    attempts = 4
    async with httpx.AsyncClient(timeout=180) as client:
        for attempt in range(attempts):
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 429 or resp.status_code >= 500:
                last_error = f"HTTP {resp.status_code}：{resp.text[:200]}"
                if attempt < attempts - 1:
                    # MiMo 连发容易被限流（429），做退避重试；优先遵循 Retry-After。
                    wait = (5.0 if resp.status_code == 429 else 2.0) * (attempt + 1)
                    retry_after = resp.headers.get("retry-after")
                    if retry_after:
                        try:
                            wait = max(wait, float(retry_after))
                        except ValueError:
                            pass
                    await asyncio.sleep(min(30.0, wait))
                    continue
            if resp.status_code >= 400:
                raise RuntimeError(f"MiMo 语音合成失败（HTTP {resp.status_code}）：{resp.text[:300]}")
            data = resp.json()
            choices = data.get("choices") or []
            message = (choices[0].get("message") if choices else None) or {}
            audio_data = (message.get("audio") or {}).get("data")
            if not audio_data:
                error_info = data.get("error") or data.get("message") or "响应缺少 audio.data"
                raise RuntimeError(f"MiMo 语音合成返回为空：{str(error_info)[:200]}")
            try:
                raw = base64.b64decode(audio_data)
            except Exception as exc:
                raise RuntimeError("MiMo 语音合成返回的音频数据无法解码。") from exc
            if not raw:
                raise RuntimeError("MiMo 语音合成返回为空。")
            if output_path.lower().endswith(".mp3"):
                await asyncio.to_thread(_mimo_to_mp3, raw, output_path, speed)
            else:
                _write_bytes(output_path, raw)
            return output_path
    raise RuntimeError(f"MiMo 语音合成失败（重试后仍失败）：{last_error}")


def _synthesize_windows_sapi(text: str, output_path: str, speed: float = 1.0) -> str:
    """离线兜底：用 Windows 自带 System.Speech 合成中文语音（无需联网）。"""
    import subprocess
    import tempfile

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    rate = max(-10, min(10, int(round((float(speed or 1.0) - 1.0) * 10))))
    with tempfile.TemporaryDirectory() as tmp_dir:
        text_path = os.path.join(tmp_dir, "tts.txt")
        wav_path = os.path.join(tmp_dir, "tts.wav")
        with open(text_path, "w", encoding="utf-8") as handle:
            handle.write(text or "")
        script = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            "$zh = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh-*' } | Select-Object -First 1; "
            "if ($zh) { $s.SelectVoice($zh.VoiceInfo.Name) }; "
            f"$s.Rate = {rate}; "
            f"$text = [System.IO.File]::ReadAllText('{text_path.replace(chr(39), chr(39)*2)}', [System.Text.Encoding]::UTF8); "
            f"$s.SetOutputToWaveFile('{wav_path.replace(chr(39), chr(39)*2)}'); "
            "$s.Speak($text); $s.Dispose();"
        )
        subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=180,
        )
        if not os.path.exists(wav_path) or os.path.getsize(wav_path) == 0:
            raise RuntimeError("本地语音合成未生成音频文件。")
        if output_path.lower().endswith(".mp3"):
            ffmpeg = __import__("shutil").which("ffmpeg")
            if ffmpeg:
                subprocess.run(
                    [ffmpeg, "-y", "-i", wav_path, "-codec:a", "libmp3lame", "-qscale:a", "4", output_path],
                    check=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=180,
                )
            else:
                __import__("shutil").copyfile(wav_path, output_path)
        else:
            __import__("shutil").copyfile(wav_path, output_path)
    return output_path


async def generate_edge_tts(
    text: str,
    output_path: str,
    voice: str = "zh-CN-YunjianNeural",
    speed: float = 1.0,
    model: Optional[str] = None,
) -> str:
    try:
        import edge_tts
    except ImportError as exc:
        raise RuntimeError("edge-tts is required for audio generation. Install backend dependencies again.") from exc

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    try:
        communicate = edge_tts.Communicate(text=text, voice=voice, rate=speed_to_rate(speed))
        await communicate.save(output_path)
        return output_path
    except Exception:
        if os.name != "nt":
            raise
        return await asyncio.to_thread(_synthesize_windows_sapi, text, output_path, speed)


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
    "mimo": _generate_mimo_tts,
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
    """按厂商调度语音合成；未指定 provider 时回落到小米 MiMo。"""
    key = (provider or DEFAULT_TTS_PROVIDER).strip().lower()
    handler = _TTS_HANDLERS.get(key)
    if handler is None:
        raise ValueError(f"不支持的 TTS 厂商: {provider}")
    default_voice = (TTS_PROVIDERS.get(key) or {}).get("default_voice") or DEFAULT_TTS_VOICE
    raw_voice = (voice or "").strip()
    effective_model = model
    effective_voice = voice or default_voice
    if key == "mimo":
        effective_model = resolve_mimo_tts_model(raw_voice, model)
        if raw_voice:
            effective_voice = raw_voice
        elif effective_model == MIMO_TTS_MODEL:
            effective_voice = default_voice
        else:
            effective_voice = ""
    result_path = await handler(text, output_path, effective_voice, speed, effective_model)

    # TTS 入账：把语音合成费用写入当前 cost_scope（元/千字符）。
    # 免费厂商（edge）单价为 0，record_tts 会自动跳过，不会产生账目噪音。
    try:
        from core.cost_tracker import record_tts

        default_model = {
            "mimo": DEFAULT_MIMO_MODEL,
            "dashscope": DEFAULT_DASHSCOPE_MODEL,
            "minimax": DEFAULT_MINIMAX_MODEL,
            "custom": "tts-1",
        }.get(key, "")
        record_tts((effective_model or "").strip() or default_model or None, len(text or ""))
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


async def clone_voice_mimo(
    sample_path: str,
    filename: str,
    *,
    model: Optional[str] = None,
    language: str = "zh-CN",
) -> Dict[str, str]:
    """保存 MiMo 克隆参考音频并返回音色 ID（合成时按需编码为 data URI）。"""
    import shutil

    # shortcut: 参考音频保存在 temp/mimo_voices，清理 temp 后需重新克隆
    store = _mimo_voice_dir()
    os.makedirs(store, exist_ok=True)
    voice_id = "mimo_vc_" + "".join(random.choices(string.ascii_lowercase + string.digits, k=10))
    ext = os.path.splitext(filename or sample_path)[1].lower() or ".wav"
    if ext not in {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg"}:
        ext = ".wav"
    shutil.copyfile(sample_path, os.path.join(store, f"{voice_id}{ext}"))
    return {"voice_id": voice_id, "model": "mimo-v2.5-tts-voiceclone"}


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
