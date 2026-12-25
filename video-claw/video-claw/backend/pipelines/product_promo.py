"""产品宣传片创作智能体（huashu-motion 渲染引擎）。

流程：产品解析 → 创意文案与分镜 → 生成 huashu-motion 影片工程（单文件 index.html + GSAP 时间轴）
→ `om render` 在本机 Chrome 渲染并按场景配乐/音效合成成片 → 封面 / 分镜脚本。
"""

import base64
import io
import json
import logging
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from html import escape
from typing import Any, Dict, List, Optional

from config import Config, settings
from models.file_reader import FileReader
from models.llm_client import LLM

from . import utils
from .storage import append_artifact, update_task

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
SHOT_TYPES = {"hero", "feature", "statement", "cta"}
TYPE_LABELS = {
    "hero": "开场主视觉",
    "feature": "卖点聚焦",
    "statement": "观点强调",
    "cta": "结尾行动号召",
}
DEFAULT_BRAND = "#e0453a"
FALLBACK_BRAND_PALETTE = ["#e0453a", "#d9480f", "#c2255c", "#6741d9", "#0b7285", "#2b8a3e", "#b45309"]
FPS = 30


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


def _normalize_brand(value: Any) -> str:
    return _parse_hex_color(value) or DEFAULT_BRAND


def _resolve_brand_color(user_color: Any, ai_color: Any, params: Dict[str, Any]) -> str:
    explicit = _parse_hex_color(user_color)
    if explicit:
        return explicit
    picked = _parse_hex_color(ai_color)
    if picked:
        return picked
    seed = f"{params.get('product_name') or ''} {params.get('product_description') or ''}".strip()
    return FALLBACK_BRAND_PALETTE[sum(ord(ch) for ch in seed) % len(FALLBACK_BRAND_PALETTE)]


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


def _merge_attachments(text: str, files: Any) -> str:
    """把上传附件（Word/TXT/MD/PDF）的正文并入产品描述；只接受 TEMP_DIR 下的文件名。"""
    if isinstance(files, str):
        files = [files]
    for raw in files or []:
        name = os.path.basename(str(raw or "").strip())
        full_path = os.path.join(settings.TEMP_DIR, name)
        if not name or not os.path.isfile(full_path):
            logger.warning("Skip missing attachment: %s", raw)
            continue
        content = FileReader.extract_text(full_path)[:6000]
        if not content:
            continue
        display_name = name.split("_", 1)[-1] if "_" in name else name
        fragment = FileReader.format_as_prompt(display_name, content)
        text = f"{text}\n\n{fragment}" if text else fragment
    return text


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


MAX_DURATION = 120


def _parse_duration_hint(text: str) -> Optional[int]:
    """从用户描述里读取明确的时长要求，如「60~90s」「60秒」「1分钟」。"""
    raw = str(text or "")
    if not raw:
        return None

    def _to_seconds(value: str, unit: str) -> float:
        seconds = float(value)
        return seconds * 60 if unit and unit.lower() in ("分钟", "min") else seconds

    range_match = re.search(
        r"(\d+(?:\.\d+)?)\s*(?:秒|s|sec|分钟|min)?\s*[~～\-—–至到]\s*(\d+(?:\.\d+)?)\s*(秒|s|sec|分钟|min)",
        raw,
        re.I,
    )
    if range_match:
        low = _to_seconds(range_match.group(1), range_match.group(3))
        high = _to_seconds(range_match.group(2), range_match.group(3))
        if high > 0 and low <= high:
            return int(_clamp(round((low + high) / 2), 10, MAX_DURATION))

    single_match = re.search(
        r"(?:时长|总时长|长度)?\s*[:：]?\s*(?:约|大约)?\s*(\d+(?:\.\d+)?)\s*(秒|s|sec|分钟|min)",
        raw,
        re.I,
    )
    if single_match:
        seconds = _to_seconds(single_match.group(1), single_match.group(2))
        return int(_clamp(round(seconds), 10, MAX_DURATION))
    return None


def _resolve_image_uri(path: str) -> str:
    """把上传的本地图片转成 data URI，供智能体识图 prompt 使用。"""
    text = str(path or "").strip()
    if not text:
        return ""
    if text.startswith(("data:", "http://", "https://")):
        return text
    if not os.path.exists(text):
        logger.warning("Product image not found: %s", text)
        return ""
    try:
        return utils._image_data_uri(text)
    except Exception:
        logger.warning("Failed to load product image: %s", text, exc_info=True)
        return ""


# --------------------------------------------------------------------------- #
# 文案与分镜
# --------------------------------------------------------------------------- #
def _template_prompt_lines() -> str:
    return "\n".join(
        f"- {tid}（{meta['title']}）：{meta['summary']} 适合：{meta['best_for']}。"
        for tid, meta in OM_TEMPLATES.items()
    )


def _music_prompt_lines(music_tracks: List[Dict[str, Any]]) -> str:
    if not music_tracks:
        return "- （曲库暂不可用，music_track 返回空字符串）"
    return "\n".join(f"- {track['id']}（{track['name']}｜{track['mood']}）" for track in music_tracks)


def _shot_count_hint(duration: Optional[int]) -> str:
    if not duration:
        return "镜头数量 4-6 个"
    count = max(4, min(10, int(round(duration / 8))))
    return f"镜头数量 {count} 个左右"


def _build_prompt(
    params: Dict[str, Any],
    duration: Optional[int],
    ratio: str,
    image_count: int,
    template: str = "auto",
    music_tracks: Optional[List[Dict[str, Any]]] = None,
) -> str:
    duration_line = f"总时长：{duration} 秒" if duration else "总时长：请遵守产品描述中的时长要求；若未提及则由你根据内容决定（建议 20–30 秒），每个镜头给出 duration"
    template_line = (
        f"已指定 huashu-motion 视觉模板：{template}（必须原样返回该值）"
        if template in OM_TEMPLATES
        else "自动：由你根据产品、描述与素材选择最合适的 huashu-motion 视觉模板"
    )
    shot_count = _shot_count_hint(duration)
    return f"""你是 huashu-motion 动画影片的资深产品广告导演与文案，请为下面的产品创作一支产品宣传片的节奏表（分镜方案）。

产品名称：{params.get("product_name") or "未命名产品"}
产品描述 / 卖点：{params.get("product_description") or "无"}
目标人群：{_clean_text(params.get("target_audience")) or "未设置（请根据产品自行判断）"}
语气风格：{_clean_text(params.get("tone")) or "未设置（请根据产品调性自行选择）"}
品牌主色：{_clean_text(params.get("brand_color")) or "未设置（请根据产品调性、描述和画面风格，自行选择最贴合的品牌主色）"}
行动号召：{_clean_text(params.get("cta")) or "未设置（请根据产品自行拟定）"}
画幅：{ratio}
可用真实素材图数量：{image_count}
{duration_line}
{template_line}

创作要求：
1. {shot_count}{'' if duration else '，总时长由你决定'}；第一个镜头必须是 "hero" 开场，最后一个镜头必须是 "cta" 收尾。
2. 每个镜头给出画面主文案（不超过 12 个字）、辅助文案（不超过 26 个字）、可选 0-3 条卖点短句；主文案会直接作为模板里的标题/大字。
3. 文案必须中文、精炼、有冲击力，不要出现引号包裹的台词格式，不要空话套话。
4. 镜头类型只能是：hero（开场主视觉）、feature（卖点聚焦）、statement（观点强调）、cta（行动号召）。
5. image 字段为真实素材图下标，从 0 开始；有素材图时优先把真实产品图/界面截图分配给 feature、statement 镜头，没有素材图时统一填 0。
6. brand_color 返回 6 位十六进制颜色（如 #e0453a）；用户未指定品牌主色时，由你根据产品调性自行决定最合适的主色；用户已指定时必须原样返回。
7. music 为未声明曲库时的合成配乐方向，从以下选一个最贴合产品调性与描述的：devtool（开发者工具/效率SaaS）、ai（AI/重磅发布）、hardware（硬件/数码设备）、consumer（消费App/生活方式）、cute（可爱/萌宠/玩具）、creative（创作/设计工具）、game（游戏/娱乐）、data（金融/数据/企业）、explainer（教育/科普讲解）、calm（健康/冥想/安静）、guofeng（国风/中国品牌）、hype（潮流/运动/高能量）。
8. template 从 huashu-motion 以下视觉模板 id 中选一个最适配的：
{_template_prompt_lines()}
9. music_track 从 huashu-motion 真实曲库中选一首最贴合气质与节奏的曲目 id（节奏快可选 forward-drive / bright-step，发布会可选 forward-motion / grand-reveal，科技冷静选 calm-tech，浅色讲解选 focus-minimal / bright-step，温暖叙事选 warm-luminance / gentle-story）；都不合适时返回空字符串：
{_music_prompt_lines(music_tracks or [])}
10. 每个镜头再给一句 voice 旁白台词：中文口语化、单句、以句号结尾，长度不超过「该场景时长秒数 × 4.5」个字（会调用语音合成播出，语速约每秒 4-5 字）；首句抛钩子，末句呼应行动号召，不要引号。

只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释：
{{
  "title": "短片标题（不超过 16 字）",
  "tagline": "一句话主张（不超过 18 字）",
  "brand_color": "#RRGGBB",
  "template": "keynote-ui",
  "music_track": "",
  "music": "devtool",
  "shots": [
    {{
      "type": "hero",
      "title": "画面主文案",
      "subtitle": "辅助文案",
      "bullets": ["卖点短句"],
      "voice": "旁白台词",
      "image": 0,
      "duration": 4.0
    }}
  ]
}}"""


def _chat(prompt: str, params: Dict[str, Any], image_urls: Optional[List[str]] = None) -> str:
    """走全项目统一的模型路由（免费版 > 全局 API > 智能体单独配置），并支持传入产品图。"""
    model = Config.resolve_model((Config.PRODUCT_PROMO_MODEL or "").strip() or "deepseek-v4-pro", "text")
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
            "尚未配置可用的文本模型 API Key，请前往「设置 → 全局 API 配置」或「产品宣传片单独配置」填写后重试，也可启用免费版。"
        )
    content = (LLM().query(prompt, image_urls=list(image_urls or []), model=model) or "").strip()
    if not content:
        raise RuntimeError("产品宣传片智能体返回了空内容，请稍后重试。")
    params["_llm_model"] = model
    return content


def _extract_json_object(text: str) -> Dict[str, Any]:
    """从模型返回中提取 JSON 对象，兼容代码块与前后缀说明文字。"""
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


def _fallback_storyboard(params: Dict[str, Any], duration: int) -> Dict[str, Any]:
    name = params.get("product_name") or "产品"
    return {
        "title": f"{name} 全新登场",
        "tagline": _clean_text(params.get("cta") or "现在，就出发", 18),
        "shots": [
            {"type": "hero", "title": name, "subtitle": "重新定义你的日常体验", "bullets": [], "voice": f"{name}，重新定义你的日常体验。", "image": 0, "duration": duration * 0.3},
            {"type": "feature", "title": "为体验而生", "subtitle": "每一处细节，都经过反复打磨", "bullets": ["轻巧机身", "持久续航", "一键上手"], "voice": "更轻，更快，每一处细节都反复打磨。", "image": 0, "duration": duration * 0.35},
            {"type": "statement", "title": "不止于此", "subtitle": "把更好的选择，交给更懂你的它", "bullets": [], "voice": "把更好的选择，交给更懂你的它。", "image": 1, "duration": duration * 0.2},
            {"type": "cta", "title": _clean_text(params.get("cta") or "立即了解", 12), "subtitle": name, "bullets": [], "voice": f"{_clean_text(params.get('cta') or '立即了解', 12)}，现在就开始。", "image": 0, "duration": duration * 0.15},
        ],
    }


def _normalize_storyboard(raw: Dict[str, Any], params: Dict[str, Any], duration: Optional[int], image_count: int) -> Dict[str, Any]:
    name = params.get("product_name") or "产品"
    shots_raw = raw.get("shots") if isinstance(raw.get("shots"), list) else []
    shots: List[Dict[str, Any]] = []
    for index, item in enumerate(shots_raw):
        if not isinstance(item, dict):
            continue
        shot_type = str(item.get("type") or "").strip().lower()
        if shot_type not in SHOT_TYPES:
            shot_type = "feature" if shots else "hero"
        bullets = item.get("bullets") if isinstance(item.get("bullets"), list) else []
        title = _clean_text(item.get("title"), 14) or name
        subtitle = _clean_text(item.get("subtitle"), 30)
        try:
            shot_duration = float(item.get("duration") or 0)
        except (TypeError, ValueError):
            shot_duration = 0.0
        try:
            image_index = int(item.get("image") or 0)
        except (TypeError, ValueError):
            image_index = 0
        if image_count:
            image_index = max(0, min(image_count - 1, image_index))
        else:
            image_index = 0
        shots.append({
            "type": shot_type,
            "title": title,
            "subtitle": subtitle,
            "bullets": [_clean_text(text, 20) for text in bullets[:3] if _clean_text(text)],
            "voice": _clean_text(item.get("voice"), 60),
            "image": image_index,
            "duration": shot_duration,
            "index": index,
        })

    if not shots:
        shots = _normalize_storyboard(_fallback_storyboard(params, duration or 24), params, duration or 24, image_count)["shots"]
        duration = duration or 24

    # 首尾镜头类型兜底
    shots[0]["type"] = "hero"
    shots[-1]["type"] = "cta"

    # 时长：用户未设置时按模型给出的镜头时长求和，限制在 10–120 秒
    target = duration
    if target is None:
        raw_total = sum(float(shot["duration"] or 0) for shot in shots)
        target = int(_clamp(round(raw_total) if raw_total > 0 else 24, 10, MAX_DURATION))

    # 时长归一化：保证总时长与目标时长一致
    weights = [max(1.2, shot["duration"] or 1.2) for shot in shots]
    total_weight = sum(weights)
    for shot, weight in zip(shots, weights):
        shot["duration"] = round(target * weight / total_weight, 2)
    # 修正四舍五入误差
    diff = round(target - sum(shot["duration"] for shot in shots), 2)
    shots[-1]["duration"] = round(shots[-1]["duration"] + diff, 2)

    template = str(raw.get("template") or "").strip().lower()
    return {
        "title": _clean_text(raw.get("title"), 20) or f"{name} 产品宣传片",
        "tagline": _clean_text(raw.get("tagline"), 24),
        "brand_color": _clean_text(raw.get("brand_color"), 20),
        "template": template if template in OM_TEMPLATES else "",
        "music_track": str(raw.get("music_track") or "").strip().lower(),
        "music": _clean_text(raw.get("music"), 30),
        "shots": shots,
    }


def _build_revise_prompt(
    payload: Dict[str, Any],
    duration: Optional[int],
    ratio: str,
    image_count: int,
    template: str = "auto",
    music_tracks: Optional[List[Dict[str, Any]]] = None,
) -> str:
    duration_line = f"总时长：{duration} 秒" if duration else "总时长：保持当前分镜总时长或由你根据内容决定"
    template_line = (
        f"当前 huashu-motion 视觉模板：{template}（用户未要求换模板时保持原样返回）"
        if template in OM_TEMPLATES
        else "视觉模板：保持当前分镜中的 template 与 music_track"
    )
    return f"""你是 huashu-motion 动画影片的资深产品广告导演与文案。用户对当前产品宣传片节奏表不满意，请按修改要求重写完整分镜方案。

产品名称：{payload.get("product_name") or "未命名产品"}
产品描述 / 卖点：{payload.get("product_description") or "无"}
目标人群：{_clean_text(payload.get("target_audience")) or "未设置（请根据产品自行判断）"}
语气风格：{_clean_text(payload.get("tone")) or "未设置（请根据产品调性自行选择）"}
行动号召：{_clean_text(payload.get("cta")) or "未设置（请根据产品自行拟定）"}
品牌主色：{_clean_text(payload.get("brand_color")) or "未设置（请根据产品调性与修改要求自行选择最合适的主色）"}
画幅：{ratio}
{duration_line}
可用真实素材图数量：{image_count}
{template_line}

当前分镜 JSON：
{json.dumps(payload.get("storyboard") or {}, ensure_ascii=False)}

用户修改要求（最高优先级，必须落实）：
{payload.get("instruction") or ""}

创作要求：
1. {_shot_count_hint(duration)}{'' if duration else '，总时长由你决定'}；第一个镜头必须是 "hero" 开场，最后一个镜头必须是 "cta" 收尾。
2. 每个镜头给出画面主文案（不超过 12 个字）、辅助文案（不超过 26 个字）、可选 0-3 条卖点短句，并保留或重写 voice 旁白台词（单句、句号结尾、不超过场景时长×4.5 个字）。
3. 文案必须中文、精炼、有冲击力，不要出现引号包裹的台词格式，不要空话套话。
4. 镜头类型只能是：hero（开场主视觉）、feature（卖点聚焦）、statement（观点强调）、cta（行动号召）。
5. image 字段为真实素材图下标，从 0 开始；没有素材图时统一填 0。
6. brand_color 返回 6 位十六进制颜色；用户未指定品牌主色时按需求自行决定，用户已指定时原样返回。
7. template 可选值：{", ".join(OM_TEMPLATES.keys())}；music_track 可选曲目：{", ".join(track["id"] for track in (music_tracks or [])) or "（无）"}。

只输出一个完整的 JSON 对象，不要 markdown 代码块，不要任何解释：
{{
  "title": "短片标题（不超过 16 字）",
  "tagline": "一句话主张（不超过 18 字）",
  "brand_color": "#RRGGBB",
  "template": "{template if template in OM_TEMPLATES else 'keynote-ui'}",
  "music_track": "",
  "shots": [
    {{
      "type": "hero",
      "title": "画面主文案",
      "subtitle": "辅助文案",
      "bullets": ["卖点短句"],
      "voice": "旁白台词",
      "image": 0,
      "duration": 4.0
    }}
  ]
}}"""


def revise_storyboard(payload: Dict[str, Any]) -> Dict[str, Any]:
    """按自然语言需求二次修改分镜，返回规范化后的分镜。"""
    instruction = str(payload.get("instruction") or "").strip()
    if not instruction:
        raise ValueError("请填写修改需求。")
    raw_images = payload.get("product_images") or []
    if isinstance(raw_images, str):
        raw_images = [raw_images]
    image_uris = [_resolve_image_uri(str(item).strip()) for item in raw_images if str(item or "").strip()][:6]
    image_uris = [uri for uri in image_uris if uri]
    duration = payload.get("duration")
    if duration:
        duration = int(_clamp(float(duration), 10, MAX_DURATION))
    else:
        duration = _parse_duration_hint(f"{payload.get('instruction') or ''} {payload.get('product_description') or ''}")
    ratio = _normalize_ratio(payload.get("ratio"))
    try:
        music_tracks = _skill_music_tracks(_find_om_skill())
    except Exception:
        music_tracks = []
    template = str(payload.get("template") or "").strip().lower()
    prompt = _build_revise_prompt(payload, duration, ratio, len(image_uris), template, music_tracks)
    raw_text = _chat(prompt, {}, image_uris)
    raw = _parse_storyboard(raw_text)
    merged = dict(payload.get("storyboard") or {})
    merged.update(raw)
    return _normalize_storyboard(
        merged,
        {"product_name": payload.get("product_name"), "cta": payload.get("cta")},
        duration,
        len(image_uris),
    )


def image_thumbnails(paths: List[Any], max_size: int = 180) -> List[str]:
    """生成产品图缩略图 data URI，供分镜编辑器选择产品图时展示。"""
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
            logger.warning("Failed to build product image thumbnail: %s", text, exc_info=True)
            result.append("")
    return result



# --------------------------------------------------------------------------- #
# huashu-motion 影片工程：整片 index.html（GSAP 时间轴）+ om render
# --------------------------------------------------------------------------- #
# huashu-motion 配乐方向（cli/lib/score.js PRODUCTS）
OM_PRODUCTS = {"devtool", "ai", "hardware", "consumer", "cute", "creative", "game", "data", "explainer", "calm", "guofeng", "hype"}
# 旧曲库提示词 → huashu-motion 配乐方向（历史任务重跑兼容）
OM_PRODUCT_ALIASES = {
    "tech-house": "devtool", "house-vibez": "consumer", "tonight-hiphop": "hype",
    "g-eazy-nba-type": "hype", "cat-walk": "cute",
}


OM_TEMPLATES = {
    "keynote-ui": {
        "title": "发布会界面",
        "summary": "深色光斑底、毛玻璃卡片，一屏一件事；主标题从模糊里浮出，真实截图按比例放进卡片，功能卡可并排。",
        "best_for": "新品发布、功能展示",
    },
    "kinetic-type": {
        "title": "动态文字",
        "summary": "字是演员：一个卖点一页大字砸进画面，色带擦除换页，底部进度轨跟着走。",
        "best_for": "快节奏卖点清单、品牌口号",
    },
    "whiteboard": {
        "title": "白板手绘",
        "summary": "马克笔边写边画：一条要点配一个手绘图标，相机跟随，最后圈出重点并拉远看全图。",
        "best_for": "功能拆解、流程讲解、浅色知识感",
    },
    "vox-collage": {
        "title": "剪贴拼贴",
        "summary": "真实截图贴在桌面上，线绳串起每一屏，相机平滑推近；没有截图的要点用横线索引卡代替。",
        "best_for": "有产品截图、界面演示",
    },
}
OM_MUSIC_LABELS = {
    "warm-luminance": "温暖明亮",
    "forward-motion": "推进向前",
    "forward-drive": "强劲快切",
    "calm-tech": "冷静科技",
    "bright-step": "明快轻快",
    "grand-reveal": "宏大揭幕",
    "gentle-story": "温柔叙事",
    "city-groove": "都市律动",
    "focus-minimal": "极简专注",
    "playful-spark": "俏皮灵动",
    "wide-horizon": "开阔憧憬",
}


def _resolve_om_product(storyboard: Dict[str, Any], params: Dict[str, Any]) -> str:
    hint = str(storyboard.get("music") or "").strip().lower().replace("_", "-")
    if hint in OM_PRODUCTS:
        return hint
    if hint in OM_PRODUCT_ALIASES:
        return OM_PRODUCT_ALIASES[hint]
    text = f"{params.get('product_description') or ''} {params.get('tone') or ''}".lower()
    for keyword, product in (("国风", "guofeng"), ("游戏", "game"), ("宠物", "cute"), ("萌", "cute"),
                             ("运动", "hype"), ("潮流", "hype"), ("ai", "ai"), ("智能", "ai")):
        if keyword in text:
            return product
    return "devtool"


def _find_om_skill() -> Path:
    for parent in Path(__file__).resolve().parents:
        candidate = parent / "skill" / "huashu-motion"
        if (candidate / "cli" / "om.js").exists():
            return candidate
    raise RuntimeError("未找到 huashu-motion skill（skill/huashu-motion/cli/om.js）。")


def _om_env() -> Dict[str, str]:
    """om 通过 PATH 找 ffmpeg/ffprobe；Windows 常见安装位置不在 PATH 时补上。"""
    env = dict(os.environ)
    if not shutil.which("ffmpeg", path=env.get("PATH")):
        for base in (r"D:\OTHER\tools", r"C:\ffmpeg"):
            for bin_dir in Path(base).glob("ffmpeg*/bin"):
                if (bin_dir / "ffmpeg.exe").exists() and (bin_dir / "ffprobe.exe").exists():
                    env["PATH"] = str(bin_dir) + os.pathsep + env.get("PATH", "")
                    break
    return env


def _run_om(skill: Path, args: List[str], cwd: str, timeout: int = 1800) -> str:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("未找到 Node.js（huashu-motion 需要 Node 22+），请先安装。")
    cmd = [node, str(skill / "cli" / "om.js"), *args]
    proc = subprocess.run(
        cmd, cwd=cwd, env=_om_env(), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=timeout,
    )
    output = (proc.stdout or "") + (proc.stderr or "")
    if proc.returncode != 0:
        tail = "\n".join(output.strip().splitlines()[-8:])
        raise RuntimeError(f"huashu-motion 命令失败（om {' '.join(args[:2])}）：{tail}")
    return output


def _tts_config(params: Dict[str, Any]) -> Dict[str, Any]:
    """旁白使用「设置 → 语音合成」的 TTS 配置（params 可显式覆盖）。"""
    from config import load_config

    section = load_config().get("tts") or {}
    try:
        speed = float(params.get("tts_speed") or section.get("speed") or 1.0)
    except (TypeError, ValueError):
        speed = 1.0
    return {
        "provider": str(params.get("tts_provider") or section.get("provider") or "mimo").strip() or "mimo",
        "model": str(params.get("tts_model") or section.get("model") or "").strip(),
        "voice": str(params.get("tts_voice") or section.get("voice") or "").strip(),
        "speed": max(0.5, min(2.0, speed)),
    }


async def _synthesize_narration(shots: List[Dict[str, Any]], params: Dict[str, Any], output_dir: str) -> Dict[str, Any]:
    """逐场景合成旁白并拼接为一条音频（句间 0.35s 静音），供 `om voice --asr off` 按静音对齐打点。"""
    from .tts import DEFAULT_TTS_VOICE, generate_tts

    lines = [str(shot.get("voice") or "").strip() for shot in shots]
    if not any(lines):
        return {"enabled": False, "audio": "", "script": "", "provider": "", "voice": ""}
    cfg = _tts_config(params)
    narration_dir = os.path.join(output_dir, "narration")
    os.makedirs(narration_dir, exist_ok=True)
    ffmpeg = shutil.which("ffmpeg", path=_om_env().get("PATH")) or "ffmpeg"

    def _ffmpeg(args: List[str]) -> None:
        subprocess.run([ffmpeg, *args], check=True, capture_output=True, timeout=120, env=_om_env())

    wav_parts: List[str] = []
    for index, text in enumerate(lines, start=1):
        if not text:
            continue
        voice = cfg["voice"] or DEFAULT_TTS_VOICE
        path = await generate_tts(
            text,
            os.path.join(narration_dir, f"vo_{index:02d}.mp3"),
            provider=cfg["provider"],
            voice=voice,
            speed=cfg["speed"],
            model=cfg["model"] or None,
        )
        wav = os.path.join(narration_dir, f"vo_{index:02d}.wav")
        await utils.run_blocking(_ffmpeg, ["-y", "-i", path, "-ar", "48000", "-ac", "1", wav])
        wav_parts.append(wav)

    gap = os.path.join(narration_dir, "gap.wav")
    await utils.run_blocking(_ffmpeg, ["-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "0.35", gap])
    entries: List[str] = []
    for wav in wav_parts:
        if entries:
            entries.append(gap)
        entries.append(wav)
    concat_list = os.path.join(narration_dir, "list.txt")
    utils.write_text(concat_list, "\n".join(f"file '{p.replace(os.sep, '/')}'" for p in entries) + "\n")
    audio = os.path.join(narration_dir, "narration.wav")
    await utils.run_blocking(_ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", concat_list, "-c", "copy", audio])

    script = os.path.join(narration_dir, "script.txt")
    utils.write_text(script, "\n".join(text for text in lines if text) + "\n")

    total = sum(float(shot.get("duration") or 0) for shot in shots)
    audio_duration = utils.media_duration_seconds(audio) or 0
    if audio_duration > total:
        logger.warning("旁白总长 %.1fs 超出成片时长 %.1fs，尾部可能被截断", audio_duration, total)
    return {
        "enabled": True,
        "audio": audio,
        "script": script,
        "provider": cfg["provider"],
        "voice": cfg["voice"] or DEFAULT_TTS_VOICE,
        "duration": round(float(audio_duration or 0), 2),
    }


def _template_meta(skill: Path, template_id: str) -> Dict[str, Any]:
    path = skill / "templates" / template_id / "template.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _skill_music_tracks(skill: Path) -> List[Dict[str, Any]]:
    path = skill / "music" / "catalog.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    tracks = data.get("tracks") if isinstance(data, dict) else data
    result: List[Dict[str, Any]] = []
    for item in tracks or []:
        if not isinstance(item, dict):
            continue
        track_id = str(item.get("id") or "").strip()
        if not track_id:
            continue
        name = str(item.get("name") or track_id)
        result.append({
            "id": track_id,
            "name": name,
            "label": OM_MUSIC_LABELS.get(track_id, name),
            "mood": " / ".join(str(m) for m in (item.get("mood") or []) if m),
            "bpm": item.get("bpm"),
            "duration": item.get("duration"),
        })
    return result


def skill_options() -> Dict[str, Any]:
    """产品宣传片可选能力：huashu-motion 的视觉模板与曲库。"""
    music: List[Dict[str, Any]] = []
    try:
        music = _skill_music_tracks(_find_om_skill())
    except Exception:
        logger.warning("Failed to load huashu-motion music catalog", exc_info=True)
    templates = [{"id": template_id, **meta} for template_id, meta in OM_TEMPLATES.items()]
    return {"templates": templates, "music": music}


def _resolve_template(storyboard: Dict[str, Any], params: Dict[str, Any]) -> str:
    explicit = str(params.get("template") or "").strip().lower()
    if explicit in OM_TEMPLATES:
        return explicit
    picked = str(storyboard.get("template") or "").strip().lower()
    if picked in OM_TEMPLATES:
        return picked
    text = f"{params.get('product_description') or ''} {params.get('tone') or ''}".lower()
    for keywords, template_id in (
        (("白板", "手绘", "板书", "讲解", "教程", "流程", "科普", "原理"), "whiteboard"),
        (("快节奏", "不要慢", "卡点", "冲击", "口号", "热血", "潮流", "燃"), "kinetic-type"),
        (("截图", "界面", "页面", "客户端", "桌面", "app", "软件", "网页"), "vox-collage"),
    ):
        if any(keyword in text for keyword in keywords):
            return template_id
    return "keynote-ui"


def _resolve_music_track(storyboard: Dict[str, Any], params: Dict[str, Any], skill: Path) -> str:
    valid = {track["id"] for track in _skill_music_tracks(skill)}
    for value in (params.get("music_track"), storyboard.get("music_track")):
        key = str(value or "").strip().lower()
        if key in valid:
            return key
    return ""


def _clean_inline(text: Any, limit: int) -> str:
    return _clean_text(text, limit)


def _icon_text(shot: Dict[str, Any]) -> str:
    bullets = " ".join(str(b) for b in (shot.get("bullets") or []))
    return f"{shot.get('title') or ''} {shot.get('subtitle') or ''} {bullets}".lower()


def _keynote_icon(shot: Dict[str, Any]) -> str:
    if shot.get("type") == "cta":
        return "play"
    text = _icon_text(shot)
    for keywords, icon in (
        (("手机", "移动端", "移动版", "app", "扫码", "随身"), "phone"),
        (("数据", "增长", "统计", "分析", "报表", "矩阵"), "chart"),
        (("快", "秒", "即时", "实时", "加速"), "bolt"),
        (("安全", "隐私", "合规", "加密"), "lock"),
        (("代码", "开发", "api", "sdk", "接口", "集成"), "code"),
        (("ai", "智能", "自动", "助手", "模型", "算法"), "agent"),
        (("记忆", "知识", "检索", "档案"), "memory"),
        (("语音", "音频", "声音", "对话"), "wave"),
        (("多端", "融合", "协同", "一体", "多个", "平台"), "layers"),
        (("时间", "效率", "省时", "日程", "管理"), "clock"),
    ):
        if any(keyword in text for keyword in keywords):
            return icon
    return "check"


def _whiteboard_icon(shot: Dict[str, Any]) -> str:
    if shot.get("type") == "cta":
        return "target"
    text = _icon_text(shot)
    for keywords, icon in (
        (("手机", "电脑", "多端", "融合", "屏幕", "界面", "app", "客户端"), "screen"),
        (("网络", "连接", "协同", "矩阵", "平台", "集成"), "network"),
        (("数据", "增长", "统计", "分析", "报表", "图表"), "chart"),
        (("聊天", "对话", "客服", "消息", "沟通"), "chat"),
        (("文档", "资料", "知识", "记忆", "内容", "写作"), "doc"),
        (("目标", "行动", "落地", "结果"), "target"),
        (("时间", "效率", "省时", "日程", "管理"), "clock"),
        (("智能", "自动", "ai", "模型", "算法", "引擎", "功能"), "gear"),
        (("用户", "团队", "客户", "成员", "组织"), "person"),
        (("想法", "灵感", "创作", "设计", "方案", "创意"), "bulb"),
        (("功能", "模块", "系统", "工具"), "stack"),
    ):
        if any(keyword in text for keyword in keywords):
            return icon
    return "bulb"


def _assign_image(shot: Dict[str, Any], refs: List[str], used: set) -> str:
    if not refs:
        return ""
    try:
        index = int(shot.get("image") or 0)
    except (TypeError, ValueError):
        index = 0
    if index < 0 or index >= len(refs):
        index = 0
    if index in used or not refs[index]:
        return ""
    used.add(index)
    return refs[index]


def _contrast_text(color: str) -> str:
    red, green, blue = _hex_to_rgb(color)
    luminance = 0.299 * red + 0.587 * green + 0.114 * blue
    return "#14151A" if luminance > 165 else "#FFFFFF"


def _keynote_spec(shots, refs, brand, brand_name, tagline, total) -> Dict[str, Any]:
    hero = shots[0]
    cues: List[Dict[str, Any]] = [{
        "at": 0,
        "kind": "title",
        "text": hero["title"],
        "sub": hero.get("subtitle") or tagline,
    }]
    used: set = set()
    cursor = float(hero["duration"])
    for shot in shots[1:]:
        cue: Dict[str, Any] = {
            "at": round(cursor, 3),
            "kind": "card",
            "text": shot["title"],
            "sub": shot.get("subtitle") or "",
        }
        image = _assign_image(shot, refs, used)
        if image:
            cue["image"] = image
        else:
            cue["data"] = {"icon": _keynote_icon(shot)}
        cues.append(cue)
        cursor += float(shot["duration"])
    return {
        "grammar": "t2_keynote_ui",
        "duration": round(total, 3),
        "pace": 1,
        "fps": FPS,
        "data": {
            "eyebrow": brand_name,
            "title": hero["title"],
            "subtitle": hero.get("subtitle") or tagline,
            "accent": brand,
        },
        "cues": cues,
    }


def _kinetic_spec(shots, brand, tagline, total) -> Dict[str, Any]:
    hero = shots[0]
    cues: List[Dict[str, Any]] = [{
        "at": 0,
        "kind": "title",
        "text": hero["title"],
        "sub": hero.get("subtitle") or tagline,
    }]
    cursor = float(hero["duration"])
    for number, shot in enumerate(shots[1:], start=1):
        subtitle = shot.get("subtitle") or ""
        data: Dict[str, Any] = {"label": f"{number:02d}"}
        key = next((b for b in (shot.get("bullets") or []) if b and b in subtitle), "")
        if key:
            data["key"] = key
        cues.append({
            "at": round(cursor, 3),
            "kind": "point",
            "text": shot["title"],
            "sub": subtitle,
            "data": data,
        })
        cursor += float(shot["duration"])
    palette = [
        ["#14151A", "#FFFFFF"],
        [brand, _contrast_text(brand)],
        ["#F4EFE6", "#14151A"],
        ["#1B2438", "#FFFFFF"],
    ]
    return {
        "grammar": "y5_kinetic_type",
        "duration": round(total, 3),
        "pace": 1,
        "fps": FPS,
        "data": {"palette": palette},
        "cues": cues,
    }


def _whiteboard_spec(shots, refs, brand, total) -> Dict[str, Any]:
    hero = shots[0]
    cues: List[Dict[str, Any]] = [{"at": 0, "kind": "title", "text": hero["title"]}]
    used: set = set()
    cursor = float(hero["duration"])
    point_count = 0
    last_point_at = 0.0
    last_point_dur = 0.0
    for shot in shots[1:]:
        shot_duration = float(shot["duration"])
        cues.append({"at": round(cursor, 3), "kind": "point", "text": shot["title"]})
        point_count += 1
        last_point_at, last_point_dur = cursor, shot_duration
        image = _assign_image(shot, refs, used)
        if image:
            offset = min(1.2, max(0.4, shot_duration * 0.4))
            cues.append({"at": round(cursor + offset, 3), "kind": "image", "image": image})
        else:
            caption = shot.get("subtitle") or next((b for b in (shot.get("bullets") or []) if b), "")
            if caption:
                offset = min(1.0, max(0.35, shot_duration * 0.3))
                cues.append({
                    "at": round(cursor + offset, 3),
                    "kind": "draw",
                    "text": _clean_inline(caption, 18),
                    "data": {"icon": _whiteboard_icon(shot)},
                })
        cursor += shot_duration
    if point_count:
        highlight_at = min(total - 0.6, last_point_at + max(1.6, last_point_dur * 0.55))
        if highlight_at >= last_point_at + 0.5:
            cues.append({
                "at": round(highlight_at, 3),
                "kind": "highlight",
                "data": {"index": point_count - 1, "style": "circle"},
            })
    cues.sort(key=lambda cue: cue["at"])
    return {
        "grammar": "y3_whiteboard",
        "duration": round(total, 3),
        "pace": 1,
        "fps": FPS,
        "data": {"accent": brand},
        "cues": cues,
    }


def _vox_spec(shots, refs, brand, title, total) -> Dict[str, Any]:
    cues: List[Dict[str, Any]] = [{"at": 0, "kind": "title", "text": title}]
    used: set = set()
    cursor = float(shots[0]["duration"])
    for shot in shots[1:]:
        image = _assign_image(shot, refs, used)
        if image:
            cues.append({"at": round(cursor, 3), "kind": "image", "image": image, "text": shot["title"]})
        else:
            cues.append({
                "at": round(cursor, 3),
                "kind": "point",
                "text": shot.get("subtitle") or shot["title"],
            })
        cursor += float(shot["duration"])
    return {
        "grammar": "y2_vox",
        "duration": round(total, 3),
        "pace": 1,
        "fps": FPS,
        "data": {"accent": brand},
        "cues": cues,
    }


def _build_template_spec(
    template_id: str,
    shots: List[Dict[str, Any]],
    refs: List[str],
    brand: str,
    brand_name: str,
    storyboard: Dict[str, Any],
    total: float,
) -> Dict[str, Any]:
    tagline = storyboard.get("tagline") or ""
    title = storyboard.get("title") or brand_name
    if template_id == "kinetic-type":
        return _kinetic_spec(shots, brand, tagline, total)
    if template_id == "whiteboard":
        return _whiteboard_spec(shots, refs, brand, total)
    if template_id == "vox-collage":
        return _vox_spec(shots, refs, brand, title, total)
    return _keynote_spec(shots, refs, brand, brand_name, tagline, total)


def _prepare_images(image_paths: List[str], film_dir: str) -> List[str]:
    """把真实产品图复制进影片工程 assets/images/，返回 cue 可用的相对路径。"""
    images_dir = Path(film_dir) / "assets" / "images"
    refs: List[str] = []
    for index, path in enumerate(image_paths):
        text = str(path or "").strip()
        if not text:
            refs.append("")
            continue
        if os.path.isfile(text):
            ext = os.path.splitext(text)[1].lower()
            if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"):
                ext = ".png"
            images_dir.mkdir(parents=True, exist_ok=True)
            rel = f"assets/images/img_{index + 1}{ext}"
            shutil.copy2(text, Path(film_dir) / rel)
            refs.append(rel)
        else:
            refs.append(_resolve_image_uri(text))
    return refs


_CLIP_SPEC_RE = re.compile(r'(<script[^>]*id=["\']clip-spec["\'][^>]*>).*?(</script>)', re.S)


def _build_template_html(
    skill: Path,
    template_id: str,
    spec: Dict[str, Any],
    ratio: str,
    brand_name: str,
    music_decl: Optional[Dict[str, Any]] = None,
    preview: bool = False,
) -> str:
    """以 huashu-motion 模板为底：设置画幅/替换 clip-spec/声明配乐；preview 时内嵌引擎。"""
    template_dir = skill / "templates" / template_id
    html = (template_dir / "index.html").read_text(encoding="utf-8")
    width, height = SIZE_PRESETS[ratio]
    html = re.sub(r'data-width="\d+"', f'data-width="{width}"', html, count=1)
    html = re.sub(r'data-height="\d+"', f'data-height="{height}"', html, count=1)
    html = re.sub(r'(<canvas[^>]*?\b)width="\d+"', rf'\g<1>width="{width}"', html, count=1)
    html = re.sub(r'(<canvas[^>]*?\b)height="\d+"', rf'\g<1>height="{height}"', html, count=1)
    payload = json.dumps(spec, ensure_ascii=False).replace("</", "<\\/")
    html = _CLIP_SPEC_RE.sub(lambda match: match.group(1) + "\n" + payload + "\n" + match.group(2), html, count=1)
    html = re.sub(r"<title>.*?</title>", lambda _: f"<title>{escape(brand_name)} · 产品宣传片</title>", html, count=1, flags=re.S)
    if music_decl:
        music_script = "<script>OM.music(" + json.dumps(music_decl, ensure_ascii=False) + ");</script>\n"
        html = html.replace("</body>", music_script + "</body>", 1)
    if preview:
        head = '<head><script>window.__omConfig={video:"live",lenient:true};</script><script src="vendor/om-engine.js"></script>'
        html = html.replace("<head>", head, 1)
    return html


def _prepare_template_project(skill: Path, template_id: str, film_dir: str, html: str, preview: bool = False) -> None:
    """按模板 template.json 的 copy 映射落盘工程（gsap/clip/grammar/字体 + om.js）。"""
    os.makedirs(film_dir, exist_ok=True)
    meta = _template_meta(skill, template_id)
    for src_rel, dest_rel in (meta.get("copy") or {}).items():
        src = skill / src_rel
        dest = Path(film_dir) / dest_rel
        if src.is_dir():
            shutil.copytree(src, dest, dirs_exist_ok=True)
        elif src.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
    vendor_dir = Path(film_dir) / "vendor"
    vendor_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(skill / "runtime" / "om.js", vendor_dir / "om.js")
    if preview:
        shutil.copy2(skill / "runtime" / "om-engine.js", vendor_dir / "om-engine.js")
    utils.write_text(os.path.join(film_dir, "index.html"), html)


def _render_film(skill: Path, film_dir: str, final_path: str, poster_path: str) -> None:
    _run_om(skill, ["render", film_dir, "--fps", str(FPS)], cwd=film_dir, timeout=3600)
    out_dir = Path(film_dir) / "out"
    rendered = sorted(out_dir.glob("*.mp4"), key=lambda p: p.stat().st_mtime)
    if not rendered or rendered[-1].stat().st_size == 0:
        raise RuntimeError("huashu-motion 渲染未产出成片文件。")
    shutil.move(str(rendered[-1]), final_path)
    # 封面：开场镜头完成入场的时刻（约 1.5s）
    ffmpeg = shutil.which("ffmpeg", path=_om_env().get("PATH"))
    if ffmpeg and poster_path:
        subprocess.run(
            [ffmpeg, "-y", "-ss", "1.5", "-i", final_path, "-frames:v", "1", "-q:v", "2", poster_path],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120,
        )


def _preview_root() -> Path:
    root = Path(settings.CODE_DIR) / "result" / "_preview"
    root.mkdir(parents=True, exist_ok=True)
    stale = sorted((p for p in root.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in stale[24:]:
        shutil.rmtree(old, ignore_errors=True)
    return root


def preview_film(payload: Dict[str, Any]) -> str:
    """编辑器整片预览：把 huashu-motion 模板工程写入可访问目录，返回预览 URL。"""
    storyboard = payload.get("storyboard") if isinstance(payload.get("storyboard"), dict) else {}
    raw_images = payload.get("product_images") or []
    if isinstance(raw_images, str):
        raw_images = [raw_images]
    image_paths = [str(item).strip() for item in raw_images if str(item or "").strip()][:6]
    params = {"product_name": payload.get("product_name"), "cta": payload.get("cta")}
    normalized = _normalize_storyboard(storyboard, params, payload.get("duration"), len(image_paths))
    brand = _normalize_brand(payload.get("brand_color")) or _resolve_brand_color("", normalized.get("brand_color"), params)
    ratio = _normalize_ratio(payload.get("ratio"))
    brand_name = _clean_text(payload.get("brand_name"), 30) or _clean_text(payload.get("product_name"), 30) or "产品"
    skill = _find_om_skill()
    template_id = _resolve_template(normalized, payload)
    shots = normalized["shots"]
    total = max(sum(float(s["duration"]) for s in shots), 0.1)

    token = uuid.uuid4().hex[:12]
    film_dir = str(_preview_root() / token)
    refs = _prepare_images(image_paths, film_dir)
    spec = _build_template_spec(template_id, shots, refs, brand, brand_name, normalized, total)
    html = _build_template_html(skill, template_id, spec, ratio, brand_name, preview=True)
    _prepare_template_project(skill, template_id, film_dir, html, preview=True)
    return f"/code/result/_preview/{token}/index.html"


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #
async def run(task_id: str, params: Dict[str, Any]) -> tuple[Dict[str, Any], List[Dict[str, Any]]]:
    product_name = _clean_text(params.get("product_name"), 60)
    if not product_name:
        raise ValueError("请填写产品名称。")
    product_description = _clean_text(params.get("product_description"), 4000)
    product_description = _merge_attachments(product_description, params.get("attachment_files"))
    target_audience = _clean_text(params.get("target_audience"), 200)
    tone = _clean_text(params.get("tone"), 120)
    cta = _clean_text(params.get("cta"), 60)
    raw_brand_color = _clean_text(params.get("brand_color"), 20)
    ratio = _normalize_ratio(params.get("ratio"))
    width, height = SIZE_PRESETS[ratio]

    try:
        raw_duration = params.get("duration")
        duration = int(_clamp(float(raw_duration), 10, MAX_DURATION)) if raw_duration not in (None, "") else None
    except (TypeError, ValueError):
        duration = None
    if duration is None:
        duration = _parse_duration_hint(product_description) or _parse_duration_hint(tone)

    raw_images = params.get("product_images") or []
    if isinstance(raw_images, str):
        raw_images = [raw_images]
    image_paths = [str(item).strip() for item in raw_images if str(item or "").strip()][:6]
    bgm_path = str(params.get("bgm_path") or "").strip()
    brand_name = _clean_text(params.get("brand_name"), 30) or _clean_text(product_name, 30)

    output_dir = str(params.get("_output_dir") or "")
    if not output_dir:
        from .storage import task_output_dir

        output_dir = task_output_dir(task_id)
    os.makedirs(output_dir, exist_ok=True)

    # 1. 素材准备：复制到任务目录，避免后续源文件被移动
    update_task(task_id, progress=5, message="正在整理产品素材")
    local_images: List[str] = []
    for index, path in enumerate(image_paths):
        if path.startswith(("http://", "https://", "data:")):
            local_images.append(path)
            continue
        if not os.path.exists(path):
            logger.warning("Skip missing product image: %s", path)
            continue
        local_images.append(utils.copy_input_file(path, output_dir, f"product_{index + 1}_"))
    local_bgm = ""
    if bgm_path and os.path.exists(bgm_path):
        local_bgm = utils.copy_input_file(bgm_path, output_dir, "bgm_")
    image_uris = [_resolve_image_uri(path) for path in local_images]
    image_uris = [uri for uri in image_uris if uri]

    # 2. 生成分镜：编辑器回传的分镜直接使用，否则调用智能体
    skill = _find_om_skill()
    music_tracks = _skill_music_tracks(skill)
    picked_template = str(params.get("template") or "").strip().lower()
    incoming = params.get("storyboard")
    use_incoming = isinstance(incoming, dict) and isinstance(incoming.get("shots"), list) and bool(incoming["shots"])
    llm_warning = ""
    if use_incoming:
        update_task(task_id, progress=15, message="正在应用分镜编辑器中的方案")
        storyboard_raw = incoming
    else:
        update_task(task_id, progress=15, message="智能体正在解析产品与创意方向")
        prompt = _build_prompt(
            {
                "product_name": product_name,
                "product_description": product_description,
                "target_audience": target_audience,
                "tone": tone,
                "brand_color": raw_brand_color,
                "cta": cta,
            },
            duration,
            ratio,
            len(image_uris),
            picked_template,
            music_tracks,
        )
        try:
            raw_text = await utils.run_blocking(_chat, prompt, params, image_uris)
            storyboard_raw = _parse_storyboard(raw_text)
        except Exception as exc:
            logger.exception("Product promo agent failed; falling back to built-in storyboard")
            llm_warning = f"智能体分镜生成失败，已退回内置 4 镜头模板：{exc}"
            update_task(task_id, message=llm_warning)
            storyboard_raw = _fallback_storyboard(
                {
                    "product_name": product_name,
                    "product_description": product_description,
                    "cta": cta,
                },
                duration or 24,
            )

    storyboard = _normalize_storyboard(storyboard_raw, {"product_name": product_name, "cta": cta}, duration, len(image_uris))
    brand = _resolve_brand_color(
        raw_brand_color,
        storyboard.get("brand_color"),
        {"product_name": product_name, "product_description": product_description},
    )
    shots = storyboard["shots"]
    duration = round(sum(item["duration"] for item in shots), 2)
    storyboard_source = (
        "分镜编辑器"
        if use_incoming
        else (f"智能体 {params.get('_llm_model')}" if params.get("_llm_model") else "内置模板")
    )

    template_id = _resolve_template(
        storyboard,
        {"template": picked_template, "product_description": product_description, "tone": tone},
    )
    template_meta = OM_TEMPLATES[template_id]
    music_track = (
        _resolve_music_track(storyboard, {"music_track": params.get("music_track")}, skill)
        if not local_bgm
        else ""
    )

    brief_path = os.path.join(output_dir, "brief.md")
    brief_lines = [
        f"# {storyboard.get('title') or product_name}",
        "",
        f"- 产品：{product_name}",
        f"- 画幅：{ratio}（{width}x{height}）",
        f"- 时长：{duration:g}s",
        f"- 目标人群：{target_audience or '未设置'}",
        f"- 语气风格：{tone or '未设置'}",
        f"- 品牌色：{brand}",
        f"- 视觉模板：{template_meta['title']}（{template_id}）",
        f"- 配乐：{music_track or ('上传音乐' if local_bgm else '自动合成')}",
        f"- 旁白：{'启用（设置页语音合成）' if params.get('narration') is not False else '关闭'}",
        f"- 行动号召：{cta or '未设置'}",
        f"- 分镜来源：{storyboard_source}",
        "",
        "## 创意主张",
        "",
        storyboard.get("tagline") or "—",
    ]
    if product_description:
        brief_lines.extend(["", "## 产品描述", "", product_description])
    utils.write_text(brief_path, "\n".join(brief_lines) + "\n")

    # 3. 生成 huashu-motion 模板影片工程并整片渲染（模板 clip-spec + GSAP 由 om render 出片）
    update_task(task_id, progress=25, message=f"正在生成 huashu-motion 影片工程（{template_meta['title']}）")
    product = _resolve_om_product(storyboard, {"product_description": product_description, "tone": tone})
    film_dir = os.path.join(output_dir, "film")
    image_refs = _prepare_images(local_images, film_dir)
    total_duration = max(sum(float(item["duration"]) for item in shots), 0.1)
    spec = _build_template_spec(template_id, shots, image_refs, brand, brand_name, storyboard, total_duration)
    music_decl = None if (local_bgm or music_track) else {"product": product, "seed": brand_name}
    film_html = _build_template_html(skill, template_id, spec, ratio, brand_name, music_decl=music_decl)
    _prepare_template_project(skill, template_id, film_dir, film_html)
    bgm_source = f"huashu-motion:曲库 {music_track}" if music_track else f"huashu-motion:{product}"
    if local_bgm:
        # om sound --music 自行把音频复制进 assets/music/ 并声明 OM.music({ src })
        await utils.run_blocking(_run_om, skill, ["sound", film_dir, "--music", local_bgm], cwd=film_dir, timeout=600)
        bgm_source = os.path.basename(local_bgm)
    elif music_track:
        try:
            await utils.run_blocking(_run_om, skill, ["music", "use", music_track, film_dir], cwd=film_dir, timeout=600)
        except Exception as exc:
            logger.warning("huashu-motion 曲库曲目不可用，回退为合成配乐：%s", exc)
            music_track = ""
            bgm_source = f"huashu-motion:{product}"
            fallback_decl = (
                "<script>OM.music("
                + json.dumps({"product": product, "seed": brand_name}, ensure_ascii=False)
                + ");</script>\n"
            )
            utils.write_text(
                os.path.join(film_dir, "index.html"),
                film_html.replace("</body>", fallback_decl + "</body>", 1),
            )

    # 4. 旁白配音：设置页 TTS 配置合成整条旁白，om voice 按静音对齐注入工程（失败降级为无旁白）
    narration: Dict[str, Any] = {"enabled": False, "audio": "", "script": "", "provider": "", "voice": ""}
    if params.get("narration") is not False:
        update_task(task_id, progress=32, message="正在按设置页的语音合成配置生成旁白")
        try:
            narration = await _synthesize_narration(shots, params, output_dir)
            if narration.get("audio"):
                await utils.run_blocking(
                    _run_om,
                    skill,
                    ["voice", film_dir, "--audio", narration["audio"], "--text", narration["script"], "--asr", "off"],
                    cwd=film_dir,
                    timeout=300,
                )
        except Exception as exc:
            logger.warning("旁白生成失败，跳过配音继续渲染：%s", exc)
            narration = {"enabled": False, "audio": "", "script": "", "provider": "", "voice": ""}

    update_task(task_id, progress=40, message="huashu-motion 正在渲染成片并合成配乐/旁白/音效")
    final_path = os.path.join(output_dir, "product_promo.mp4")
    cover_path = os.path.join(output_dir, "cover.jpg")
    await utils.run_blocking(_render_film, skill, film_dir, final_path, cover_path)
    if not os.path.exists(cover_path):
        cover_path = ""

    update_task(task_id, progress=90, message="正在生成分镜预览图")
    shot_records: List[Dict[str, Any]] = []
    cursor = 0.0
    ffmpeg = shutil.which("ffmpeg", path=_om_env().get("PATH"))
    for index, shot in enumerate(shots, start=1):
        poster_path = os.path.join(output_dir, f"shot_{index:02d}.jpg")
        if ffmpeg:
            # 每个镜头入场完成后的代表帧
            at = cursor + min(1.5, shot["duration"] * 0.6)
            try:
                subprocess.run(
                    [ffmpeg, "-y", "-ss", f"{at:.3f}", "-i", final_path, "-frames:v", "1", "-q:v", "3", poster_path],
                    check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120,
                )
            except Exception:
                logger.warning("Failed to extract shot poster at %.2fs", at, exc_info=True)
                poster_path = ""
        else:
            poster_path = ""
        cursor += shot["duration"]
        type_label = TYPE_LABELS.get(shot["type"], "镜头")
        shot_records.append({
            "index": index,
            "type": shot["type"],
            "type_label": type_label,
            "title": shot["title"],
            "subtitle": shot["subtitle"],
            "bullets": shot["bullets"],
            "voice": shot.get("voice") or "",
            "duration": shot["duration"],
            "image": shot["image"],
            "poster": poster_path,
        })
        if poster_path:
            append_artifact(task_id, utils.artifact(poster_path, "image", f"镜头{index:02d}_预览图"))

    final_duration = utils.media_duration_seconds(final_path) or duration

    storyboard_path = os.path.join(output_dir, "storyboard.json")
    utils.write_json(
        storyboard_path,
        {
            "title": storyboard.get("title") or product_name,
            "tagline": storyboard.get("tagline") or "",
            "product_name": product_name,
            "brand_color": brand,
            "template": template_id,
            "music_track": music_track,
            "music": storyboard.get("music") or "",
            "ratio": ratio,
            "resolution": f"{width}x{height}",
            "duration": duration,
            "shots": shot_records,
            "video": final_path,
            "cover": cover_path,
        },
    )

    output = {
        "title": storyboard.get("title") or f"{product_name} 产品宣传片",
        "summary": storyboard.get("tagline") or "",
        "product_name": product_name,
        "brand_color": brand,
        "ratio": ratio,
        "resolution": f"{width}x{height}",
        "duration": round(float(final_duration or duration), 2),
        "video": final_path,
        "cover": cover_path,
        "storyboard": storyboard_path,
        "brief": brief_path,
        "shots": shot_records,
        "engine": "huashu-motion",
        "template": template_id,
        "template_title": template_meta["title"],
        "music_product": product,
        "music_track": music_track,
        "bgm": True,
        "bgm_source": bgm_source,
        "narration": bool(narration.get("enabled")),
        "narration_provider": str(narration.get("provider") or ""),
        "narration_voice": str(narration.get("voice") or ""),
        "sfx_count": len(shots),
        "film_project": film_dir,
        "storyboard_source": storyboard_source,
        "warning": llm_warning,
    }

    artifacts = [
        utils.artifact(final_path, "video", f"{product_name}_产品宣传片"),
        utils.artifact(os.path.join(film_dir, "index.html"), "html", "huashu-motion 影片工程"),
        utils.artifact(storyboard_path, "json", "分镜脚本"),
        utils.artifact(brief_path, "text", "创意简报"),
    ]
    if cover_path:
        artifacts.append(utils.artifact(cover_path, "image", "成片封面"))
    if narration.get("audio"):
        artifacts.append(utils.artifact(narration["audio"], "audio", "旁白音频"))

    update_task(task_id, progress=98, message="正在整理产物")
    return output, artifacts
