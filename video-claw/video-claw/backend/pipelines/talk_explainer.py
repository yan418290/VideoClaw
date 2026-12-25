"""口播讲解创作智能体。

流程：主题解析 → 口播稿与分镜 → 逐镜语音合成（TTS）→ 镜头卡渲染 →
旁白对齐 → 字幕烧录 → 可选背景音乐 → 成片 / 封面 / 分镜脚本。

画面使用 HTML/CSS 镜头卡，通过 Playwright 逐帧截图后交给 ffmpeg 合成，
不依赖额外前端工程，也不引入任何外部参考项目名称。
"""

import base64
import io
import json
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
from html import escape
from typing import Any, Dict, List, Optional

from config import Config
from config import settings as app_settings
from models.file_reader import FileReader
from models.llm_client import LLM

from . import utils
from .storage import append_artifact, update_task
from .tts import generate_tts

logger = logging.getLogger(__name__)

SIZE_PRESETS = {
    "16:9": (1920, 1080),
    "9:16": (1080, 1920),
    "1:1": (1080, 1080),
}
RATIO_ALIASES = {
    "16:9": "16:9",
    "16x9": "16:9",
    "横屏": "16:9",
    "9:16": "9:16",
    "9x16": "9:16",
    "竖屏": "9:16",
    "1:1": "1:1",
    "1x1": "1:1",
    "方形": "1:1",
}
DEFAULT_ACCENT = "#e0453a"
FALLBACK_ACCENT_PALETTE = ["#e0453a", "#d9480f", "#c2255c", "#6741d9", "#0b7285", "#2b8a3e", "#b45309"]
DEFAULT_BRAND = "口播讲解"
DEFAULT_VOICE = "mimo_default"
FPS = 20
# 中文口播大致语速（字/秒），用于没有音频时估算时长
CHARS_PER_SECOND = 4.2
# 每镜旁白播放完后保留的停顿
SHOT_TAIL = 0.35


# --------------------------------------------------------------------------- #
# 参数与工具
# --------------------------------------------------------------------------- #
def _normalize_ratio(value: Any) -> str:
    text = str(value or "").strip()
    return RATIO_ALIASES.get(text, "16:9")


def _parse_hex_color(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if not text.startswith("#"):
        text = "#" + text
    if len(text) not in (4, 7):
        return ""
    try:
        int(text[1:], 16)
    except ValueError:
        return ""
    return text


def _normalize_accent(value: Any) -> str:
    return _parse_hex_color(value) or DEFAULT_ACCENT


def _resolve_accent_color(user_color: Any, ai_color: Any, topic: str) -> str:
    explicit = _parse_hex_color(user_color)
    if explicit:
        return explicit
    picked = _parse_hex_color(ai_color)
    if picked:
        return picked
    seed = str(topic or "").strip()
    return FALLBACK_ACCENT_PALETTE[sum(ord(ch) for ch in seed) % len(FALLBACK_ACCENT_PALETTE)]


def _hex_to_rgb(color: str) -> tuple[int, int, int]:
    text = color.lstrip("#")
    if len(text) == 3:
        text = "".join(ch * 2 for ch in text)
    return int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16)


def _rgba(color: str, alpha: float) -> str:
    r, g, b = _hex_to_rgb(color)
    return f"rgba({r},{g},{b},{max(0.0, min(1.0, alpha)):.3f})"


def _clean_text(value: Any, limit: int = 0) -> str:
    text = str(value or "").strip()
    text = " ".join(text.split())
    if limit and len(text) > limit:
        text = text[:limit].rstrip() + "…"
    return text


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _merge_attachments(text: str, files: Any) -> str:
    """把上传附件（Word/TXT/MD/PDF）的正文并入讲解文本；只接受 TEMP_DIR 下的文件名。"""
    if isinstance(files, str):
        files = [files]
    for raw in files or []:
        name = os.path.basename(str(raw or "").strip())
        full_path = os.path.join(app_settings.TEMP_DIR, name)
        if not name or not os.path.isfile(full_path):
            logger.warning("Skip missing talk attachment: %s", raw)
            continue
        content = FileReader.extract_text(full_path)[:6000]
        if not content:
            continue
        display_name = name.split("_", 1)[-1] if "_" in name else name
        fragment = FileReader.format_as_prompt(display_name, content)
        text = f"{text}\n\n{fragment}" if text else fragment
    return text


def _resolve_image_uri(path: str) -> str:
    """把上传的本地图片转成 data URI，供镜头卡 HTML 直接引用。"""
    text = str(path or "").strip()
    if not text:
        return ""
    if text.startswith(("data:", "http://", "https://")):
        return text
    if not os.path.exists(text):
        logger.warning("Talk reference image not found: %s", text)
        return ""
    try:
        return utils._image_data_uri(text)
    except Exception:
        logger.warning("Failed to load talk reference image: %s", text, exc_info=True)
        return ""


def _estimate_duration(text: str) -> float:
    return max(2.0, round(len(_clean_text(text)) / CHARS_PER_SECOND, 2))


def _split_sentences(text: str) -> List[str]:
    parts = re.split(r"(?<=[。！？!?；;])", _clean_text(text))
    return [part.strip() for part in parts if part.strip()]


# --------------------------------------------------------------------------- #
# 文案与分镜
# --------------------------------------------------------------------------- #
def _build_prompt(params: Dict[str, Any], duration: int, ratio: str, image_count: int) -> str:
    source_text = _clean_text(params.get("source_text"), 6000)
    source_block = ""
    if source_text:
        source_block = f"""
用户提供的原始文章 / 文本（请先改写成口播稿，再基于口播稿规划分镜）：
{source_text}

改写要求：把书面化的文章改写成适合口播的口语表达，保留核心信息与逻辑，不照抄原文，不添加原文没有的事实。
"""
    duration_line = (
        f"讲解总时长约 {duration} 秒。"
        if duration
        else "讲解总时长由你根据内容自行决定（建议 30–90 秒），每个分镜给出预估时长。"
    )
    return f"""你是资深口播讲解视频编导，请为主题创作一支口播讲解分镜方案。

讲解主题：{params.get("topic") or "未命名主题"}
目标受众：{_clean_text(params.get("audience")) or "未设置（请根据主题自行判断）"}
讲解语气：{_clean_text(params.get("tone")) or "未设置（请根据主题自行选择）"}
品牌主色：{_clean_text(params.get("accent_color")) or "未设置（请根据主题调性和内容，自行选择最合适的主色）"}
用户提供的口播稿（可能为空）：{params.get("narration") or "无，请你创作"}
{source_block}
画幅：{ratio}
可用参考图数量：{image_count}

创作要求：
1. 分镜数量 4-8 个，{duration_line}
2. 每个分镜都要有口语化的解说词 narration，长度 40-90 字，读起来约 6-15 秒，前后衔接自然。
3. 第一个分镜是吸引注意的开场钩子，最后一个分镜做总结或行动号召。
4. 每个分镜给出标题（不超过 14 字）、1-3 个关键词、预估时长（秒）。
5. image 字段为参考图下标，从 0 开始；没有参考图时统一填 0。
6. accent_color 返回 6 位十六进制颜色；用户未指定品牌主色时由你根据主题调性自行决定；用户已指定时必须原样返回。
7. 只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释：
{{
  "title": "视频标题（不超过 20 字）",
  "summary": "一句话简介（不超过 30 字）",
  "accent_color": "#RRGGBB",
  "shots": [
    {{
      "title": "分镜标题",
      "narration": "口语化解说词",
      "keywords": ["关键词"],
      "image": 0,
      "duration": 8.0
    }}
  ]
}}"""


def _chat(prompt: str, params: Dict[str, Any], image_urls: Optional[List[str]] = None) -> str:
    """走全项目统一的模型路由（免费版 > 全局 API > 智能体单独配置），并支持传入参考图。"""
    model = Config.resolve_model((Config.TALK_EXPLAINER_MODEL or "").strip() or "deepseek-v4-pro", "text")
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
            "尚未配置可用的文本模型 API Key，请前往「设置 → 全局 API 配置」或「口播讲解单独配置」填写后重试，也可启用免费版。"
        )
    content = (LLM().query(prompt, image_urls=list(image_urls or []), model=model) or "").strip()
    if not content:
        raise RuntimeError("口播讲解智能体返回了空内容，请稍后重试。")
    params["_llm_model"] = model
    return content


def _extract_json_object(text: str) -> Dict[str, Any]:
    raw = (text or "").strip()
    if not raw:
        raise ValueError("模型返回内容为空。")
    try:
        data = json.loads(raw)
        if isinstance(data, dict):
            return data
    except Exception:
        pass

    match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, re.S)
    if not match:
        match = re.search(r"(\{.*\})", raw, re.S)
    if match:
        data = json.loads(match.group(1))
        if isinstance(data, dict):
            return data
    raise ValueError("Model response did not contain a JSON object.")


def _parse_storyboard(text: str) -> Dict[str, Any]:
    data = _extract_json_object(text)
    if not isinstance(data, dict):
        raise ValueError("模型返回的分镜不是 JSON 对象。")
    return data


def _script_to_storyboard(narration: str, topic: str) -> Dict[str, Any]:
    """用户已给定口播稿时，按句子组合成 4-8 个分镜，无需调用大模型。"""
    sentences = _split_sentences(narration)
    if not sentences:
        sentences = [_clean_text(narration) or topic]
    total_chars = sum(len(item) for item in sentences)
    desired = int(_clamp(round(total_chars / 55), 3, 8))
    per_shot = max(30, math.ceil(total_chars / max(1, desired)))
    chunks: List[str] = []
    buffer = ""
    for sentence in sentences:
        if buffer and len(buffer) + len(sentence) > per_shot and len(chunks) < desired - 1:
            chunks.append(buffer)
            buffer = sentence
        else:
            buffer = (buffer + sentence).strip()
    if buffer:
        chunks.append(buffer)
    if not chunks:
        chunks = [narration]

    shots: List[Dict[str, Any]] = []
    for index, chunk in enumerate(chunks):
        title = _clean_text(chunk, 14) or topic
        shots.append({
            "title": title,
            "narration": chunk,
            "keywords": [],
            "image": index % 1,
            "duration": _estimate_duration(chunk),
            "index": index,
        })
    return {"title": _clean_text(topic, 20) or "口播讲解", "summary": "", "shots": shots}


def _fallback_storyboard(params: Dict[str, Any], duration: int) -> Dict[str, Any]:
    topic = _clean_text(params.get("topic"), 30) or "这个话题"
    audience = _clean_text(params.get("audience"), 30) or "大家"
    script = [
        f"今天我们来聊一个和{audience}都有关的话题：{topic}。",
        f"很多人第一次接触{topic}时，都会觉得信息太多、不知道从哪里开始。",
        f"其实只要抓住三个关键点，就能快速理解{topic}的核心逻辑。",
        f"把复杂的问题拆开来看，你会发现它并没有想象中那么难。",
        f"以上就是关于{topic}的快速讲解，欢迎在评论区说说你的看法。",
    ]
    weights = [0.16, 0.24, 0.24, 0.2, 0.16]
    shots = []
    for index, (text, weight) in enumerate(zip(script, weights)):
        shots.append({
            "title": _clean_text(text, 14),
            "narration": text,
            "keywords": [],
            "image": 0,
            "duration": round(duration * weight, 2),
            "index": index,
        })
    return {"title": f"{topic}快速讲解", "summary": f"用一支短讲解说清{topic}", "shots": shots}


def _normalize_storyboard(raw: Dict[str, Any], params: Dict[str, Any], duration: Optional[int], image_count: int) -> Dict[str, Any]:
    topic = _clean_text(params.get("topic"), 40) or "口播讲解"
    shots_raw = raw.get("shots") if isinstance(raw.get("shots"), list) else []
    shots: List[Dict[str, Any]] = []
    for index, item in enumerate(shots_raw):
        if not isinstance(item, dict):
            continue
        narration = _clean_text(item.get("narration") or item.get("text") or item.get("subtitle"), 400)
        if not narration:
            continue
        keywords = item.get("keywords") if isinstance(item.get("keywords"), list) else []
        keywords = [_clean_text(word, 12) for word in keywords[:3] if _clean_text(word)]
        try:
            image_index = int(item.get("image") or 0)
        except (TypeError, ValueError):
            image_index = 0
        if image_count:
            image_index = max(0, min(image_count - 1, image_index))
        else:
            image_index = 0
        try:
            shot_duration = float(item.get("duration") or 0)
        except (TypeError, ValueError):
            shot_duration = 0.0
        if shot_duration <= 0:
            shot_duration = _estimate_duration(narration)
        shots.append({
            "title": _clean_text(item.get("title"), 16) or _clean_text(narration, 14),
            "narration": narration,
            "keywords": keywords,
            "image": image_index,
            "duration": round(shot_duration, 2),
            "index": index,
        })

    if not shots:
        base_duration = duration or 60
        return _normalize_storyboard(_fallback_storyboard(params, base_duration), params, base_duration, image_count)

    return {
        "title": _clean_text(raw.get("title"), 24) or f"{topic}口播讲解",
        "summary": _clean_text(raw.get("summary"), 36),
        "accent_color": _clean_text(raw.get("accent_color"), 20),
        "shots": shots,
    }


# --------------------------------------------------------------------------- #
# 镜头卡 HTML
# --------------------------------------------------------------------------- #
CARD_BASE_CSS = """
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 100%; height: 100%; overflow: hidden; }
body {
  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif;
  background: #05060a;
  color: #ffffff;
  --t: 0;
}
.stage {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background:
    radial-gradient(120% 90% at 16% 10%, __ACCENT_SOFT__, transparent 62%),
    radial-gradient(110% 100% at 90% 94%, __ACCENT_SOFT2__, transparent 60%),
    linear-gradient(155deg, #0a0d16 0%, #05060a 55%, #0b0f18 100%);
}
.grid {
  position: absolute; inset: 0;
  background-image:
    linear-gradient(rgba(255,255,255,.04) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,.04) 1px, transparent 1px);
  background-size: 6.5rem 6.5rem;
  mask-image: radial-gradient(90% 80% at 50% 40%, #000 30%, transparent 100%);
  opacity: .5;
}
.glow {
  position: absolute;
  width: 44rem; height: 44rem;
  right: -14rem; top: -16rem;
  border-radius: 50%;
  background: radial-gradient(circle, __ACCENT_MID__, transparent 65%);
  filter: blur(1rem);
  opacity: .65;
  transform: translate3d(calc(var(--t) * -2.2rem), calc(var(--t) * 1.8rem), 0);
}
.frame {
  position: relative;
  z-index: 2;
  height: 100%;
  padding: 4.8rem 4.4rem 3.6rem;
  display: flex;
  flex-direction: column;
}
.topbar { display: flex; align-items: center; justify-content: space-between; }
.badge {
  display: inline-flex; align-items: center; gap: .55rem;
  padding: .5rem 1rem;
  border-radius: 999px;
  border: 1px solid rgba(255,255,255,.16);
  background: rgba(255,255,255,.05);
  font-size: .82rem; letter-spacing: .16em;
  color: rgba(255,255,255,.72);
}
.dot { width: .42rem; height: .42rem; border-radius: 50%; background: __ACCENT__; box-shadow: 0 0 1rem __ACCENT__; }
.chapter { font-size: .9rem; letter-spacing: .28em; color: rgba(255,255,255,.5); }
.eyebrow {
  margin-top: 3rem;
  font-size: .95rem; letter-spacing: .4em;
  color: __ACCENT__;
  opacity: clamp(0, calc(var(--t) * 6), 1);
  transform: translateY(calc((1 - clamp(0, calc(var(--t) * 6), 1)) * 1.1rem));
}
.title {
  margin-top: 1.2rem;
  font-size: 5rem; line-height: 1.08; font-weight: 800;
  letter-spacing: .01em;
  max-width: 46rem;
  opacity: clamp(0, calc((var(--t) - .05) * 5), 1);
  transform: translateY(calc((1 - clamp(0, calc((var(--t) - .05) * 5), 1)) * 2rem));
}
.title .accent { color: __ACCENT__; }
.keywords {
  margin-top: 2.2rem;
  display: flex; flex-wrap: wrap; gap: .9rem;
}
.keyword {
  padding: .85rem 1.3rem;
  border-radius: 999px;
  border: 1px solid __ACCENT_MID__;
  background: __ACCENT_SOFT2__;
  font-size: 1.18rem; color: rgba(255,255,255,.86);
  opacity: clamp(0, calc((var(--t) - .24) * 4), 1);
  transform: translateY(calc((1 - clamp(0, calc((var(--t) - .24) * 4), 1)) * 1.4rem));
}
.body { flex: 1; display: flex; align-items: flex-end; gap: 3rem; padding-top: 2.4rem; min-height: 0; }
.media {
  position: relative;
  border-radius: 2rem;
  overflow: hidden;
  border: 1px solid rgba(255,255,255,.16);
  box-shadow: 0 3rem 6rem rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.04);
  background: linear-gradient(160deg, rgba(255,255,255,.1), rgba(255,255,255,.02));
  opacity: clamp(0, calc((var(--t) - .1) * 4), 1);
  transform: translateY(calc((1 - clamp(0, calc((var(--t) - .1) * 4), 1)) * 2.2rem)) scale(calc(.97 + var(--t) * .03));
}
.media img { width: 100%; height: 100%; object-fit: cover; display: block; transform: scale(calc(1.05 + var(--t) * .06)); }
.media::after {
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(200deg, rgba(255,255,255,.14), transparent 45%, rgba(0,0,0,.4));
  pointer-events: none;
}
.media-empty {
  width: 100%; height: 100%;
  display: flex; align-items: center; justify-content: center;
  font-size: 2rem; font-weight: 700; letter-spacing: .16em;
  color: rgba(255,255,255,.4);
  background: linear-gradient(150deg, __ACCENT_MID__, rgba(255,255,255,.04));
}
.wave {
  display: flex; align-items: flex-end; gap: .55rem;
  height: 6rem; padding-bottom: .6rem;
}
.wave span {
  width: .55rem; border-radius: 999px;
  background: linear-gradient(180deg, __ACCENT__, rgba(255,255,255,.18));
  animation: pulse 1.4s ease-in-out infinite;
  transform-origin: bottom;
}
.wave span:nth-child(1) { height: 32%; animation-delay: 0s; }
.wave span:nth-child(2) { height: 62%; animation-delay: .15s; }
.wave span:nth-child(3) { height: 88%; animation-delay: .3s; }
.wave span:nth-child(4) { height: 54%; animation-delay: .45s; }
.wave span:nth-child(5) { height: 76%; animation-delay: .6s; }
.wave span:nth-child(6) { height: 42%; animation-delay: .75s; }
@keyframes pulse { 0%,100% { transform: scaleY(.55); } 50% { transform: scaleY(1); } }
.footer {
  position: relative; z-index: 2;
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 4.4rem 2.4rem;
  font-size: .82rem; letter-spacing: .18em; color: rgba(255,255,255,.4);
}
.progress { flex: 1; height: 1px; background: rgba(255,255,255,.12); margin: 0 2rem; position: relative; overflow: hidden; }
.progress span { position: absolute; inset: 0; background: linear-gradient(90deg, __ACCENT__, transparent); transform-origin: left; transform: scaleX(calc(__START__ + (__END__ - __START__) * var(--t))); }
.corner { position: absolute; width: 8rem; height: 8rem; border-color: __ACCENT__; opacity: .32; }
.corner.tl { top: 2rem; left: 2rem; border-top: 1px solid; border-left: 1px solid; }
.corner.br { bottom: 2rem; right: 2rem; border-bottom: 1px solid; border-right: 1px solid; }
"""


def _card_html(shot: Dict[str, Any], image_uri: str, accent: str, ratio: str, brand_name: str, progress_start: float, progress_end: float) -> str:
    css = (
        CARD_BASE_CSS
        .replace("__ACCENT_SOFT2__", _rgba(accent, 0.18))
        .replace("__ACCENT_SOFT__", _rgba(accent, 0.28))
        .replace("__ACCENT_MID__", _rgba(accent, 0.55))
        .replace("__ACCENT__", accent)
        .replace("__START__", f"{progress_start:.4f}")
        .replace("__END__", f"{progress_end:.4f}")
    )

    title = escape(shot.get("title") or "")
    chapter = f"{int(shot.get('index') or 0) + 1:02d}"
    keywords = shot.get("keywords") or []
    keyword_block = ""
    if keywords:
        items = "".join(f'<span class="keyword">{escape(str(word))}</span>' for word in keywords)
        keyword_block = f'<div class="keywords">{items}</div>'

    if image_uri:
        media_inner = f'<img src="{image_uri}" alt="">'
    else:
        media_inner = f'<div class="media-empty">{escape(_clean_text(shot.get("title") or brand_name, 10))}</div>'

    portrait = ratio == "9:16"
    square = ratio == "1:1"
    if portrait:
        frame_padding = ' style="padding:4rem 3.2rem 3rem;"'
        title_style = ' style="font-size:4rem;"'
        media_style = "width:100%;flex:1;min-height:0;margin-top:1.6rem;"
        body_style = "flex-direction:column;align-items:stretch;justify-content:flex-end;gap:1.6rem;"
    elif square:
        frame_padding = ""
        title_style = ' style="font-size:4.4rem;"'
        media_style = "width:46%;min-height:0;"
        body_style = ""
    else:
        frame_padding = ""
        title_style = ""
        media_style = "width:52%;min-height:18rem;"
        body_style = ""

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>{css}</style>
</head>
<body>
<div class="stage">
  <div class="grid"></div>
  <div class="glow"></div>
  <div class="corner tl"></div>
  <div class="corner br"></div>
  <div class="frame"{frame_padding}>
    <div class="topbar">
      <div class="badge"><span class="dot"></span>{escape(brand_name)}</div>
      <div class="chapter">CHAPTER {chapter}</div>
    </div>
    <div class="eyebrow">口播讲解</div>
    <div class="title"{title_style}>{title}</div>
    {keyword_block}
    <div class="body" style="{body_style}">
      <div class="media" style="{media_style}">{media_inner}</div>
      <div class="wave"><span></span><span></span><span></span><span></span><span></span><span></span></div>
    </div>
  </div>
  <div class="footer">
    <span>口播讲解</span>
    <div class="progress"><span></span></div>
    <span>{escape(brand_name)}</span>
  </div>
</div>
</body>
</html>"""


def preview_card(payload: Dict[str, Any]) -> str:
    """分镜编辑器单镜头预览：复用正式渲染的镜头卡模板，保证预览与成片一致。"""
    shot = payload.get("shot") if isinstance(payload.get("shot"), dict) else {}
    references = payload.get("references") or []
    if isinstance(references, str):
        references = [references]
    paths = [str(item).strip() for item in references if str(item or "").strip()]
    try:
        image_index = int(shot.get("image") or 0)
    except (TypeError, ValueError):
        image_index = 0
    image_uri = ""
    if paths:
        image_index = max(0, min(len(paths) - 1, image_index))
        image_uri = _resolve_image_uri(paths[image_index])

    accent = _normalize_accent(payload.get("accent_color"))
    ratio = _normalize_ratio(payload.get("ratio"))
    brand_name = _clean_text(payload.get("brand_name"), 30) or DEFAULT_BRAND
    try:
        start = _clamp(float(payload.get("progress_start") or 0.0), 0.0, 1.0)
        end = _clamp(float(payload.get("progress_end") or 1.0), start, 1.0)
    except (TypeError, ValueError):
        start, end = 0.0, 1.0
    return _card_html(shot, image_uri, accent, ratio, brand_name, start, end)


def image_thumbnails(paths: List[Any], max_size: int = 180) -> List[str]:
    """生成参考图缩略图 data URI，供分镜编辑器选择素材时展示。"""
    from PIL import Image

    result: List[str] = []
    for item in paths or []:
        text = str(item or "").strip()
        if not text:
            result.append("")
            continue
        if text.startswith(("data:", "http://", "https://")):
            result.append(text)
            continue
        if not os.path.exists(text):
            result.append("")
            continue
        try:
            with Image.open(text) as source:
                image = source.convert("RGB")
                image.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
                buffer = io.BytesIO()
                image.save(buffer, format="JPEG", quality=82)
            encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
            result.append(f"data:image/jpeg;base64,{encoded}")
        except Exception:
            logger.warning("Failed to build talk reference thumbnail: %s", text, exc_info=True)
            result.append("")
    return result


# --------------------------------------------------------------------------- #
# 渲染与合成
# --------------------------------------------------------------------------- #
def _render_shot_clip(
    html: str,
    output_path: str,
    poster_path: str,
    width: int,
    height: int,
    duration: float,
    fps: int = FPS,
) -> str:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未找到 ffmpeg，无法渲染口播讲解视频。请先安装 ffmpeg。")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError("缺少 playwright 依赖，无法渲染镜头卡。") from exc

    duration = max(1.0, float(duration))
    frame_count = max(1, int(math.ceil(duration * fps)))
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    frame_dir = tempfile.mkdtemp(prefix="talk_frames_", dir=os.path.dirname(output_path))
    frame_pattern = os.path.join(frame_dir, "frame_%05d.jpg")

    try:
        with sync_playwright() as playwright:
            browser = utils._launch_playwright_chromium(playwright)
            try:
                page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
                page.set_content(html, wait_until="networkidle", timeout=30000)
                for frame_index in range(frame_count):
                    progress = frame_index / max(1, frame_count - 1)
                    page.evaluate(
                        "(t) => document.body.style.setProperty('--t', String(t))",
                        progress,
                    )
                    page.screenshot(
                        path=os.path.join(frame_dir, f"frame_{frame_index + 1:05d}.jpg"),
                        full_page=False,
                        type="jpeg",
                        quality=92,
                    )
                if poster_path:
                    poster_index = min(frame_count - 1, max(0, int(round((frame_count - 1) * 0.7))))
                    shutil.copy2(os.path.join(frame_dir, f"frame_{poster_index + 1:05d}.jpg"), poster_path)
            finally:
                browser.close()

        fade = max(0.18, min(0.4, duration * 0.12))
        vf = f"format=yuv420p,fade=t=in:st=0:d={fade:.2f},fade=t=out:st={max(0.0, duration - fade):.2f}:d={fade:.2f}"
        cmd = [
            ffmpeg, "-y",
            "-framerate", str(fps),
            "-i", frame_pattern,
            "-t", f"{duration:.3f}",
            "-vf", vf,
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "18",
            "-pix_fmt", "yuv420p",
            "-movflags", "+faststart",
            output_path,
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    finally:
        shutil.rmtree(frame_dir, ignore_errors=True)
    return output_path


def _render_video_clip(
    video_path: str,
    output_path: str,
    poster_path: str,
    width: int,
    height: int,
    duration: float,
    fps: int = FPS,
) -> str:
    """把用户上传的视频素材裁切成固定画幅、固定时长的分镜画面。"""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未找到 ffmpeg，无法渲染视频素材。请先安装 ffmpeg。")

    duration = max(1.0, float(duration))
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    fade = max(0.18, min(0.4, duration * 0.12))
    vf = (
        f"scale={width}:{height}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height},fps={fps},"
        f"format=yuv420p,"
        f"fade=t=in:st=0:d={fade:.2f},"
        f"fade=t=out:st={max(0.0, duration - fade):.2f}:d={fade:.2f}"
    )
    cmd = [
        ffmpeg, "-y",
        "-stream_loop", "-1",
        "-i", video_path,
        "-t", f"{duration:.3f}",
        "-vf", vf,
        "-an",
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        output_path,
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    if poster_path:
        os.makedirs(os.path.dirname(poster_path), exist_ok=True)
        poster_cmd = [
            ffmpeg, "-y",
            "-i", output_path,
            "-frames:v", "1",
            "-q:v", "2",
            poster_path,
        ]
        subprocess.run(poster_cmd, check=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return output_path


def _attach_narration(video_path: str, audio_path: str, output_path: str, duration: float) -> str:
    """把旁白音轨挂到镜头视频上，并用静音补齐到分镜时长。"""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return video_path
    cmd = [
        ffmpeg, "-y",
        "-i", video_path,
        "-i", audio_path,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-af", "apad",
        "-t", f"{max(0.5, duration):.3f}",
        output_path,
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return output_path


def _mix_bgm(video_path: str, bgm_path: str, output_path: str, bgm_volume: float = 0.22) -> str:
    """把背景音乐以较低音量混入成片；失败时回落到只保留背景音乐。"""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未找到 ffmpeg，无法添加背景音乐。")
    cmd = [
        ffmpeg, "-y",
        "-i", video_path,
        "-stream_loop", "-1",
        "-i", bgm_path,
        "-filter_complex",
        f"[1:a]volume={bgm_volume:.2f}[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=0[a]",
        "-map", "0:v:0",
        "-map", "[a]",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-shortest",
        output_path,
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return output_path


def _attach_bgm_only(video_path: str, bgm_path: str, output_path: str) -> str:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未找到 ffmpeg，无法添加背景音乐。")
    cmd = [
        ffmpeg, "-y",
        "-i", video_path,
        "-stream_loop", "-1",
        "-i", bgm_path,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-shortest",
        output_path,
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return output_path


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #
async def run(task_id: str, params: Dict[str, Any]) -> tuple[Dict[str, Any], List[Dict[str, Any]]]:
    topic = _clean_text(params.get("topic"), 80)
    if not topic:
        raise ValueError("请填写讲解主题。")
    audience = _clean_text(params.get("audience"), 200)
    tone = _clean_text(params.get("tone"), 120)
    user_script = _clean_text(params.get("narration"), 4000)
    source_text = _clean_text(params.get("source_text"), 6000)
    source_text = _merge_attachments(source_text, params.get("attachment_files"))
    raw_accent = _clean_text(params.get("accent_color"), 20)
    accent = ""
    ratio = _normalize_ratio(params.get("ratio"))
    width, height = SIZE_PRESETS[ratio]

    try:
        raw_duration = params.get("duration")
        duration = int(_clamp(float(raw_duration), 15, 300)) if raw_duration not in (None, "") else None
    except (TypeError, ValueError):
        duration = None

    raw_refs = params.get("references") or []
    if isinstance(raw_refs, str):
        raw_refs = [raw_refs]
    reference_paths = [str(item).strip() for item in raw_refs if str(item or "").strip()][:6]
    raw_videos = params.get("videos") or []
    if isinstance(raw_videos, str):
        raw_videos = [raw_videos]
    video_paths = [str(item).strip() for item in raw_videos if str(item or "").strip()][:6]
    bgm_path = str(params.get("bgm_path") or "").strip()
    brand_name = _clean_text(params.get("brand_name"), 30) or DEFAULT_BRAND

    tts_provider = str(params.get("tts_provider") or "mimo").strip() or "mimo"
    tts_voice = str(params.get("tts_voice") or DEFAULT_VOICE).strip() or DEFAULT_VOICE
    tts_model = str(params.get("tts_model") or "").strip() or None
    try:
        tts_speed = float(params.get("tts_speed") or 1.0)
    except (TypeError, ValueError):
        tts_speed = 1.0
    tts_speed = _clamp(tts_speed, 0.5, 2.0)
    burn_subtitles = bool(params.get("subtitle", True))

    output_dir = str(params.get("_output_dir") or "")
    if not output_dir:
        from .storage import task_output_dir

        output_dir = task_output_dir(task_id)
    os.makedirs(output_dir, exist_ok=True)

    # 1. 素材准备
    update_task(task_id, progress=5, message="正在整理参考素材")
    local_refs: List[str] = []
    for index, path in enumerate(reference_paths):
        if path.startswith(("http://", "https://", "data:")):
            local_refs.append(path)
            continue
        if not os.path.exists(path):
            logger.warning("Skip missing talk reference image: %s", path)
            continue
        local_refs.append(utils.copy_input_file(path, output_dir, f"reference_{index + 1}_"))
    local_videos: List[str] = []
    for index, path in enumerate(video_paths):
        if path.startswith(("http://", "https://")):
            local_videos.append(path)
            continue
        if not os.path.exists(path):
            logger.warning("Skip missing talk material video: %s", path)
            continue
        local_videos.append(utils.copy_input_file(path, output_dir, f"material_{index + 1}_"))
    local_bgm = ""
    if bgm_path and os.path.exists(bgm_path):
        local_bgm = utils.copy_input_file(bgm_path, output_dir, "bgm_")
    image_uris = [_resolve_image_uri(path) for path in local_refs]
    image_uris = [uri for uri in image_uris if uri]

    # 2. 生成口播稿与分镜
    incoming = params.get("storyboard")
    use_incoming = isinstance(incoming, dict) and isinstance(incoming.get("shots"), list) and bool(incoming["shots"])
    llm_warning = ""
    if use_incoming:
        update_task(task_id, progress=12, message="正在应用分镜编辑器中的方案")
        storyboard_raw = incoming
    elif user_script:
        update_task(task_id, progress=12, message="正在按口播稿拆分分镜")
        storyboard_raw = _script_to_storyboard(user_script, topic)
    else:
        update_task(
            task_id,
            progress=12,
            message="智能体正在把文章改写成口播稿与分镜" if source_text else "智能体正在撰写口播稿与分镜",
        )
        prompt = _build_prompt(
            {
                "topic": topic,
                "audience": audience,
                "tone": tone,
                "narration": user_script,
                "source_text": source_text,
                "brand_name": brand_name,
                "accent_color": raw_accent,
            },
            duration,
            ratio,
            len(image_uris),
        )
        try:
            raw_text = await utils.run_blocking(_chat, prompt, params, image_uris)
            storyboard_raw = _parse_storyboard(raw_text)
        except Exception as exc:
            logger.exception("Talk explainer agent failed; falling back to built-in script")
            llm_warning = f"智能体生成分镜失败，已退回内置口播稿：{exc}"
            update_task(task_id, message=llm_warning)
            if source_text:
                storyboard_raw = _script_to_storyboard(source_text, topic)
            else:
                storyboard_raw = _fallback_storyboard(
                    {"topic": topic, "audience": audience},
                    duration or 60,
                )

    storyboard = _normalize_storyboard(
        storyboard_raw,
        {"topic": topic},
        duration,
        len(image_uris),
    )
    accent = _resolve_accent_color(raw_accent, storyboard.get("accent_color"), topic)
    shots = storyboard["shots"]
    planned_total = sum(max(1.5, float(shot.get("duration") or 0)) for shot in shots) or float(duration or 60)
    duration = round(planned_total, 2) if duration is None else duration
    source_label = (
        "分镜编辑器"
        if use_incoming
        else (
            "用户口播稿"
            if user_script
            else (
                "文章改写"
                if source_text
                else (f"智能体 {params.get('_llm_model')}" if params.get("_llm_model") else "内置模板")
            )
        )
    )

    brief_path = os.path.join(output_dir, "brief.md")
    brief_lines = [
        f"# {storyboard.get('title') or topic}",
        "",
        f"- 主题：{topic}",
        f"- 画幅：{ratio}（{width}x{height}）",
        f"- 时长：{duration}s",
        f"- 目标受众：{audience or '未设置'}",
        f"- 讲解语气：{tone or '未设置'}",
        f"- 配音：{tts_provider} / {tts_voice}（{tts_speed}x）",
        f"- 视频素材：{len(local_videos)} 段",
        f"- 分镜来源：{source_label}",
        "",
        "## 简介",
        "",
        storyboard.get("summary") or "—",
    ]
    utils.write_text(brief_path, "\n".join(brief_lines) + "\n")

    # 3. 逐镜头：配音 → 渲染 → 挂音轨
    clips: List[str] = []
    shot_records: List[Dict[str, Any]] = []
    subtitle_lines: List[tuple[str, float]] = []
    progress_start = 0.0
    total_chars = sum(len(shot["narration"]) for shot in shots) or 1
    total_shots = len(shots)

    for index, shot in enumerate(shots, start=1):
        progress = 18 + int((index - 1) / max(1, total_shots) * 58)
        update_task(task_id, progress=progress, message=f"正在制作分镜 {index}/{total_shots}：{shot['title']}")

        voice_path = os.path.join(output_dir, f"shot_{index:02d}_voice.mp3")
        voiced = True
        try:
            await generate_tts(
                shot["narration"],
                voice_path,
                provider=tts_provider,
                voice=tts_voice,
                speed=tts_speed,
                model=tts_model,
            )
        except Exception:
            voiced = False
            logger.warning("Talk shot TTS failed: shot=%d", index, exc_info=True)

        audio_duration = utils.media_duration_seconds(voice_path) if voiced else None
        if audio_duration and audio_duration > 0:
            shot_duration = round(audio_duration + SHOT_TAIL, 2)
        else:
            shot_duration = round(
                max(1.5, planned_total * (len(shot["narration"]) / total_chars)),
                2,
            )

        image_uri = image_uris[shot["image"]] if image_uris else ""
        progress_end = progress_start + shot_duration / max(1.0, planned_total)
        html = _card_html(shot, image_uri, accent, ratio, brand_name, progress_start, min(1.0, progress_end))
        progress_start = min(1.0, progress_end)

        clip_path = os.path.join(output_dir, f"shot_{index:02d}.mp4")
        poster_path = os.path.join(output_dir, f"shot_{index:02d}.jpg")

        # 有视频素材的分镜优先用素材画面，渲染失败时回退到镜头卡
        material_video = local_videos[index - 1] if index - 1 < len(local_videos) else ""
        rendered_material = False
        if material_video:
            try:
                await utils.run_blocking(
                    _render_video_clip,
                    material_video,
                    clip_path,
                    poster_path,
                    width,
                    height,
                    shot_duration,
                    FPS,
                )
                rendered_material = True
            except Exception:
                logger.warning(
                    "Render uploaded video material failed: shot=%d path=%s",
                    index,
                    material_video,
                    exc_info=True,
                )
        if not rendered_material:
            await utils.run_blocking(
                _render_shot_clip,
                html,
                clip_path,
                poster_path,
                width,
                height,
                shot_duration,
                FPS,
            )

        final_clip = clip_path
        if voiced and os.path.exists(voice_path):
            voiced_clip = os.path.join(output_dir, f"shot_{index:02d}_voiced.mp4")
            try:
                final_clip = await utils.run_blocking(
                    _attach_narration,
                    clip_path,
                    voice_path,
                    voiced_clip,
                    shot_duration,
                )
            except Exception:
                logger.warning("Attach narration failed: shot=%d", index, exc_info=True)
                final_clip = clip_path

        clips.append(final_clip)
        if burn_subtitles and shot["narration"]:
            subtitle_lines.append((shot["narration"], shot_duration))

        shot_records.append({
            "index": index,
            "title": shot["title"],
            "narration": shot["narration"],
            "keywords": shot["keywords"],
            "duration": shot_duration,
            "image": shot["image"],
            "poster": poster_path,
            "video": final_clip,
            "voiced": bool(voiced),
            "source_video": material_video if rendered_material else "",
        })
        append_artifact(task_id, utils.artifact(final_clip, "video", f"分镜{index:02d}_{shot['title']}"))
        append_artifact(task_id, utils.artifact(poster_path, "image", f"分镜{index:02d}_预览图"))

    # 4. 合成、字幕与配乐
    update_task(task_id, progress=80, message="正在合成口播讲解成片")
    merged_path = os.path.join(output_dir, "_merged.mp4")
    result = utils.concat_videos(clips, merged_path)
    if not result or not os.path.exists(result):
        raise RuntimeError("分镜合成失败，请检查 ffmpeg 环境。")
    final_path = result

    if burn_subtitles and subtitle_lines:
        update_task(task_id, progress=86, message="正在烧录讲解字幕")
        subtitle_path = os.path.join(output_dir, "subtitles.ass")
        utils.write_ass_subtitles(
            subtitle_path,
            subtitles=subtitle_lines,
            video_ratio=ratio,
        )
        burned_path = os.path.join(output_dir, "talk_explainer_subtitled.mp4")
        try:
            final_path = await utils.run_blocking(
                utils.burn_ass_subtitles,
                final_path,
                subtitle_path,
                burned_path,
            )
        except Exception:
            logger.warning("Burn subtitles failed; keeping clean video", exc_info=True)

    if local_bgm:
        update_task(task_id, progress=92, message="正在混入背景音乐")
        with_bgm = os.path.join(output_dir, "talk_explainer_bgm.mp4")
        try:
            final_path = await utils.run_blocking(_mix_bgm, final_path, local_bgm, with_bgm)
        except Exception:
            logger.warning("Mix BGM failed; trying BGM-only soundtrack", exc_info=True)
            try:
                final_path = await utils.run_blocking(_attach_bgm_only, final_path, local_bgm, with_bgm)
            except Exception:
                logger.warning("Attach BGM failed; keeping narration only", exc_info=True)

    cover_path = shot_records[0]["poster"] if shot_records else ""
    final_duration = utils.media_duration_seconds(final_path) or sum(
        record["duration"] for record in shot_records
    )

    storyboard_path = os.path.join(output_dir, "storyboard.json")
    utils.write_json(
        storyboard_path,
        {
            "title": storyboard.get("title") or topic,
            "summary": storyboard.get("summary") or "",
            "topic": topic,
            "brand_color": accent,
            "ratio": ratio,
            "resolution": f"{width}x{height}",
            "duration": round(float(final_duration or duration), 2),
            "tts": {"provider": tts_provider, "voice": tts_voice, "speed": tts_speed},
            "shots": shot_records,
            "video": final_path,
            "cover": cover_path,
        },
    )

    output = {
        "title": storyboard.get("title") or f"{topic}口播讲解",
        "summary": storyboard.get("summary") or "",
        "topic": topic,
        "brand_color": accent,
        "ratio": ratio,
        "resolution": f"{width}x{height}",
        "duration": round(float(final_duration or duration), 2),
        "video": final_path,
        "cover": cover_path,
        "storyboard": storyboard_path,
        "brief": brief_path,
        "shots": shot_records,
        "has_voice": any(record["voiced"] for record in shot_records),
        "bgm": bool(local_bgm),
        "storyboard_source": source_label,
        "warning": llm_warning,
    }

    artifacts = [
        utils.artifact(final_path, "video", f"{topic}_口播讲解"),
        utils.artifact(storyboard_path, "json", "分镜脚本"),
        utils.artifact(brief_path, "text", "讲解简报"),
    ]
    if cover_path:
        artifacts.append(utils.artifact(cover_path, "image", "成片封面"))

    update_task(task_id, progress=98, message="正在整理产物")
    return output, artifacts