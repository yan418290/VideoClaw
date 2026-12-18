"""产品宣传片创作智能体。

流程：产品解析 → 创意文案与分镜 → 镜头卡渲染 → 合成成片 / 封面 / 分镜脚本。

画面使用 HTML/CSS 镜头卡，通过 Playwright 逐帧截图后交给 ffmpeg 合成，
不依赖任何额外前端工程，也不引入原始参考项目的名称。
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
from core.cost_tracker import record_llm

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
DEFAULT_BRAND = "#4a7dff"
FPS = 20


# --------------------------------------------------------------------------- #
# 参数与工具
# --------------------------------------------------------------------------- #
def _normalize_ratio(value: Any) -> str:
    text = str(value or "").strip()
    return RATIO_ALIASES.get(text, "16:9")


def _normalize_brand(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return DEFAULT_BRAND
    if not text.startswith("#"):
        text = "#" + text
    if len(text) not in (4, 7):
        return DEFAULT_BRAND
    try:
        int(text[1:], 16)
    except ValueError:
        return DEFAULT_BRAND
    return text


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


def _resolve_image_uri(path: str) -> str:
    """把上传的本地图片转成 data URI，供镜头卡 HTML 直接引用。"""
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
def _build_prompt(params: Dict[str, Any], duration: int, ratio: str, image_count: int) -> str:
    return f"""你是资深产品广告导演与文案，请为下面的产品创作一支 {duration} 秒的竖屏/横屏产品宣传片分镜方案。

产品名称：{params.get("product_name") or "未命名产品"}
产品描述 / 卖点：{params.get("product_description") or "无"}
目标人群：{params.get("target_audience") or "大众消费者"}
语气风格：{params.get("tone") or "高级、克制、有质感"}
品牌主色：{params.get("brand_color") or DEFAULT_BRAND}
行动号召：{params.get("cta") or "立即了解"}
画幅：{ratio}
可用产品素材图数量：{image_count}

创作要求：
1. 镜头数量 4-6 个，总时长约 {duration} 秒；第一个镜头必须是 "hero" 开场，最后一个镜头必须是 "cta" 收尾。
2. 每个镜头给出画面主文案（不超过 12 个字）、辅助文案（不超过 26 个字）、可选 0-3 条卖点短句。
3. 文案必须中文、精炼、有冲击力，不要出现引号包裹的台词格式，不要空话套话。
4. 镜头类型只能是：hero（开场主视觉）、feature（卖点聚焦）、statement（观点强调）、cta（行动号召）。
5. image 字段为素材图下标，从 0 开始；没有素材图时统一填 0。

只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释：
{{
  "title": "短片标题（不超过 16 字）",
  "tagline": "一句话主张（不超过 18 字）",
  "shots": [
    {{
      "type": "hero",
      "title": "画面主文案",
      "subtitle": "辅助文案",
      "bullets": ["卖点短句"],
      "image": 0,
      "duration": 4.0
    }}
  ]
}}"""


def _chat(prompt: str, params: Dict[str, Any]) -> str:
    api_key = (Config.PRODUCT_PROMO_API_KEY or "").strip()
    if not api_key:
        raise RuntimeError("尚未配置产品宣传片的 API Key，请前往「设置 → 创作智能体 API 配置 → 产品宣传片」填写后重试。")
    base_url = (Config.PRODUCT_PROMO_BASE_URL or "").strip()
    model = (Config.PRODUCT_PROMO_MODEL or "").strip() or "gpt-4o-mini"

    try:
        import httpx
        from openai import OpenAI
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError("缺少 openai 依赖，无法调用产品宣传片智能体。") from exc

    kwargs: Dict[str, Any] = {"api_key": api_key, "timeout": 180}
    if base_url:
        kwargs["base_url"] = base_url
    proxy = Config.provider_proxy("openai")
    if proxy:
        kwargs["http_client"] = httpx.Client(proxy=proxy, timeout=180)

    client = OpenAI(**kwargs)
    response = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": "你是专业的产品广告导演，只输出严格 JSON。"},
            {"role": "user", "content": prompt},
        ],
        temperature=0.8,
    )
    content = (response.choices[0].message.content or "").strip()
    if not content:
        raise RuntimeError("产品宣传片智能体返回了空内容，请稍后重试。")

    record_llm(model, prompt, content)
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
            {"type": "hero", "title": name, "subtitle": "重新定义你的日常体验", "bullets": [], "image": 0, "duration": duration * 0.3},
            {"type": "feature", "title": "为体验而生", "subtitle": "每一处细节，都经过反复打磨", "bullets": ["轻巧机身", "持久续航", "一键上手"], "image": 0, "duration": duration * 0.35},
            {"type": "statement", "title": "不止于此", "subtitle": "把更好的选择，交给更懂你的它", "bullets": [], "image": 1, "duration": duration * 0.2},
            {"type": "cta", "title": _clean_text(params.get("cta") or "立即了解", 12), "subtitle": name, "bullets": [], "image": 0, "duration": duration * 0.15},
        ],
    }


def _normalize_storyboard(raw: Dict[str, Any], params: Dict[str, Any], duration: int, image_count: int) -> Dict[str, Any]:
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
            "image": image_index,
            "duration": shot_duration,
            "index": index,
        })

    if not shots:
        shots = _normalize_storyboard(_fallback_storyboard(params, duration), params, duration, image_count)["shots"]

    # 首尾镜头类型兜底
    shots[0]["type"] = "hero"
    shots[-1]["type"] = "cta"

    # 时长归一化：保证总时长与用户设定一致
    weights = [max(1.2, shot["duration"] or 1.2) for shot in shots]
    total_weight = sum(weights)
    for shot, weight in zip(shots, weights):
        shot["duration"] = round(duration * weight / total_weight, 2)
    # 修正四舍五入误差
    diff = round(duration - sum(shot["duration"] for shot in shots), 2)
    shots[-1]["duration"] = round(shots[-1]["duration"] + diff, 2)

    return {
        "title": _clean_text(raw.get("title"), 20) or f"{name} 产品宣传片",
        "tagline": _clean_text(raw.get("tagline"), 24),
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
    radial-gradient(120% 90% at 18% 12%, __ACCENT_SOFT__, transparent 62%),
    radial-gradient(110% 100% at 88% 92%, __ACCENT_SOFT2__, transparent 60%),
    linear-gradient(155deg, #0a0d16 0%, #05060a 55%, #0b0f18 100%);
}
.grid {
  position: absolute; inset: 0;
  background-image:
    linear-gradient(rgba(255,255,255,.045) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,.045) 1px, transparent 1px);
  background-size: 7rem 7rem;
  mask-image: radial-gradient(90% 80% at 50% 40%, #000 30%, transparent 100%);
  opacity: .55;
}
.glow {
  position: absolute;
  width: 46rem; height: 46rem;
  right: -14rem; top: -16rem;
  border-radius: 50%;
  background: radial-gradient(circle, __ACCENT_MID__, transparent 65%);
  filter: blur(1rem);
  opacity: .7;
  transform: translate3d(calc(var(--t) * -2.5rem), calc(var(--t) * 2rem), 0);
}
.frame {
  position: relative;
  z-index: 2;
  height: 100%;
  padding: 5.2rem 4.6rem 4.2rem;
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
  text-transform: uppercase;
}
.dot { width: .42rem; height: .42rem; border-radius: 50%; background: __ACCENT__; box-shadow: 0 0 1rem __ACCENT__; }
.brandmark { font-size: .88rem; letter-spacing: .2em; color: rgba(255,255,255,.5); }
.eyebrow {
  margin-top: 2.6rem;
  font-size: .95rem; letter-spacing: .42em;
  color: __ACCENT__;
  opacity: clamp(0, calc(var(--t) * 6), 1);
  transform: translateY(calc((1 - clamp(0, calc(var(--t) * 6), 1)) * 1.2rem));
}
.title {
  margin-top: 1.1rem;
  font-size: 5.6rem; line-height: 1.05; font-weight: 800;
  letter-spacing: .01em;
  opacity: clamp(0, calc((var(--t) - .05) * 5), 1);
  transform: translateY(calc((1 - clamp(0, calc((var(--t) - .05) * 5), 1)) * 2.2rem));
}
.title .accent { color: __ACCENT__; }
.subtitle {
  margin-top: 1.4rem;
  font-size: 1.55rem; line-height: 1.6; font-weight: 400;
  color: rgba(255,255,255,.72);
  max-width: 34rem;
  opacity: clamp(0, calc((var(--t) - .16) * 5), 1);
  transform: translateY(calc((1 - clamp(0, calc((var(--t) - .16) * 5), 1)) * 1.4rem));
}
.body { flex: 1; display: flex; align-items: flex-end; gap: 3rem; padding-bottom: 1rem; }
.media {
  position: relative;
  border-radius: 2.2rem;
  overflow: hidden;
  border: 1px solid rgba(255,255,255,.16);
  box-shadow: 0 3rem 6rem rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.04);
  background: linear-gradient(160deg, rgba(255,255,255,.1), rgba(255,255,255,.02));
  opacity: clamp(0, calc((var(--t) - .08) * 4), 1);
  transform: translateY(calc((1 - clamp(0, calc((var(--t) - .08) * 4), 1)) * 2.6rem)) scale(calc(.97 + var(--t) * .03));
}
.media img { width: 100%; height: 100%; object-fit: cover; display: block; transform: scale(calc(1.06 + var(--t) * .06)); }
.media::after {
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(200deg, rgba(255,255,255,.16), transparent 45%, rgba(0,0,0,.35));
  pointer-events: none;
}
.media-empty {
  width: 100%; height: 100%;
  display: flex; align-items: center; justify-content: center;
  font-size: 2.2rem; font-weight: 700; letter-spacing: .18em;
  color: rgba(255,255,255,.4);
  background: linear-gradient(150deg, __ACCENT_MID__, rgba(255,255,255,.04));
}
.bullets { display: flex; flex-direction: column; gap: 1rem; padding-bottom: 1rem; min-width: 18rem; }
.bullet {
  display: flex; align-items: flex-start; gap: .9rem;
  font-size: 1.28rem; color: rgba(255,255,255,.82);
  opacity: clamp(0, calc((var(--t) - .3) * 4), 1);
  transform: translateX(calc((1 - clamp(0, calc((var(--t) - .3) * 4), 1)) * 1.6rem));
}
.bullet i {
  flex: 0 0 auto;
  width: .55rem; height: .55rem; margin-top: .55rem;
  border-radius: 50%;
  background: __ACCENT__;
  box-shadow: 0 0 1rem __ACCENT__;
}
.footer {
  position: relative; z-index: 2;
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 4.6rem 2.6rem;
  font-size: .82rem; letter-spacing: .18em; color: rgba(255,255,255,.4);
}
.progress { flex: 1; height: 1px; background: rgba(255,255,255,.12); margin: 0 2rem; position: relative; overflow: hidden; }
.progress span { position: absolute; inset: 0; background: linear-gradient(90deg, __ACCENT__, transparent); transform-origin: left; transform: scaleX(calc(__START__ + (__END__ - __START__) * var(--t))); }
.corner {
  position: absolute; width: 9rem; height: 9rem; border-color: __ACCENT__; opacity: .35;
}
.corner.tl { top: 2.4rem; left: 2.4rem; border-top: 1px solid; border-left: 1px solid; }
.corner.br { bottom: 2.4rem; right: 2.4rem; border-bottom: 1px solid; border-right: 1px solid; }
"""


def _card_html(shot: Dict[str, Any], image_uri: str, brand: str, ratio: str, brand_name: str, progress_start: float, progress_end: float) -> str:
    accent = brand
    accent_soft = _rgba(brand, 0.30)
    accent_soft2 = _rgba(brand, 0.20)
    accent_mid = _rgba(brand, 0.55)
    css = (
        CARD_BASE_CSS
        .replace("__ACCENT_SOFT2__", accent_soft2)
        .replace("__ACCENT_SOFT__", accent_soft)
        .replace("__ACCENT_MID__", accent_mid)
        .replace("__ACCENT__", accent)
        .replace("__START__", f"{progress_start:.4f}")
        .replace("__END__", f"{progress_end:.4f}")
    )

    shot_type = shot.get("type") or "feature"
    title = escape(shot.get("title") or "")
    subtitle = escape(shot.get("subtitle") or "")
    bullets = shot.get("bullets") or []
    type_label = escape(TYPE_LABELS.get(shot_type, "镜头"))
    title_class = "title"

    if image_uri:
        media_inner = f'<img src="{image_uri}" alt="">'
    else:
        media_inner = f'<div class="media-empty">{escape(brand_name)}</div>'

    media_block = f'<div class="media" style="flex:1;min-height:0;">{media_inner}</div>'
    bullets_block = ""
    if bullets:
        items = "".join(f'<div class="bullet"><i></i><span>{escape(text)}</span></div>' for text in bullets)
        bullets_block = f'<div class="bullets">{items}</div>'

    if shot_type == "cta":
        layout = f"""
        <div class="body" style="align-items:center;justify-content:center;flex-direction:column;gap:2rem;text-align:center;padding-bottom:2rem;">
          <div class="media" style="width:min(52%,34rem);aspect-ratio:1/1;border-radius:50%;">{media_inner}</div>
          <div style="font-size:1.1rem;letter-spacing:.3em;color:rgba(255,255,255,.6);opacity:clamp(0,calc((var(--t) - .3) * 4),1);">{escape(brand_name)}</div>
        </div>"""
        header = f"""
          <div class="eyebrow">{type_label}</div>
          <div class="{title_class}" style="font-size:4.6rem;max-width:52rem;">{title}</div>
          <div class="subtitle" style="max-width:52rem;">{subtitle}</div>"""
    elif shot_type == "statement":
        layout = f"""
        <div class="body" style="align-items:center;justify-content:center;">
          <div class="media" style="width:100%;max-width:44rem;aspect-ratio:16/9;">{media_inner}</div>
        </div>"""
        header = f"""
          <div class="eyebrow">{type_label}</div>
          <div class="{title_class}" style="font-size:6.4rem;">{title}</div>
          <div class="subtitle">{subtitle}</div>"""
    elif shot_type == "hero":
        layout = f"""
        <div class="body" style="align-items:stretch;">
          {media_block}
        </div>"""
        header = f"""
          <div class="eyebrow">{type_label}</div>
          <div class="{title_class}">{title}</div>
          <div class="subtitle">{subtitle}</div>"""
    else:
        layout = f"""
        <div class="body">
          <div class="media" style="width:58%;max-width:40rem;min-height:22rem;">{media_inner}</div>
          {bullets_block}
        </div>"""
        header = f"""
          <div class="eyebrow">{type_label}</div>
          <div class="{title_class}">{title}</div>
          <div class="subtitle">{subtitle}</div>"""

    portrait = ratio == "9:16"
    compact = ' style="padding:4.4rem 3.4rem 3.6rem;"' if portrait else ""
    title_scale = ' style="font-size:4.6rem;"' if portrait else ""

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
  <div class="frame"{compact}>
    <div class="topbar">
      <div class="badge"><span class="dot"></span>{escape(brand_name)}</div>
      <div class="brandmark">{type_label}</div>
    </div>
    {header.replace('class="title"', f'class="title"{title_scale}') if portrait else header}
    {layout}
  </div>
  <div class="footer">
    <span>{escape(shot.get("footer_left") or "PRODUCT FILM")}</span>
    <div class="progress"><span></span></div>
    <span>{escape(shot.get("footer_right") or brand_name)}</span>
  </div>
</div>
</body>
</html>"""


def preview_card(payload: Dict[str, Any]) -> str:
    """分镜编辑器单镜头预览：复用正式渲染的镜头卡模板，保证预览与成片一致。"""
    shot = payload.get("shot") if isinstance(payload.get("shot"), dict) else {}
    images = payload.get("product_images") or []
    if isinstance(images, str):
        images = [images]
    paths = [str(item).strip() for item in images if str(item or "").strip()]
    try:
        image_index = int(shot.get("image") or 0)
    except (TypeError, ValueError):
        image_index = 0
    image_uri = ""
    if paths:
        image_index = max(0, min(len(paths) - 1, image_index))
        image_uri = _resolve_image_uri(paths[image_index])

    brand = _normalize_brand(payload.get("brand_color"))
    ratio = _normalize_ratio(payload.get("ratio"))
    brand_name = _clean_text(payload.get("brand_name"), 30) or "黑虎AI创作台"
    try:
        start = _clamp(float(payload.get("progress_start") or 0.0), 0.0, 1.0)
        end = _clamp(float(payload.get("progress_end") or 1.0), start, 1.0)
    except (TypeError, ValueError):
        start, end = 0.0, 1.0
    return _card_html(shot, image_uri, brand, ratio, brand_name, start, end)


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
        raise RuntimeError("未找到 ffmpeg，无法渲染产品宣传片。请先安装 ffmpeg。")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError("缺少 playwright 依赖，无法渲染镜头卡。") from exc

    duration = max(1.0, float(duration))
    frame_count = max(1, int(math.ceil(duration * fps)))
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    frame_dir = tempfile.mkdtemp(prefix="promo_frames_", dir=os.path.dirname(output_path))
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
                        "(t) => document.documentElement.style.setProperty('--t', String(t))",
                        progress,
                    )
                    page.screenshot(
                        path=os.path.join(frame_dir, f"frame_{frame_index + 1:05d}.jpg"),
                        full_page=False,
                        type="jpeg",
                        quality=92,
                    )
                if poster_path:
                    shutil.copy2(os.path.join(frame_dir, "frame_00001.jpg"), poster_path)
            finally:
                browser.close()

        fade = max(0.18, min(0.4, duration * 0.12))
        vf = f"format=yuv420p,fade=t=in:st=0:d={fade:.2f},fade=t=out:st={max(0.0, duration - fade):.2f}:d={fade:.2f}"
        cmd = [
            ffmpeg,
            "-y",
            "-framerate",
            str(fps),
            "-i",
            frame_pattern,
            "-t",
            f"{duration:.3f}",
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            output_path,
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=1800)
    finally:
        shutil.rmtree(frame_dir, ignore_errors=True)
    return output_path


def _attach_bgm(video_path: str, bgm_path: str, output_path: str) -> str:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未找到 ffmpeg，无法添加背景音乐。")
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        video_path,
        "-stream_loop",
        "-1",
        "-i",
        bgm_path,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-shortest",
        output_path,
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600)
    return output_path


def _concat_clips(clips: List[str], output_path: str) -> str:
    result = utils.concat_videos(clips, output_path)
    if not result or not os.path.exists(result):
        raise RuntimeError("镜头合成失败，请检查 ffmpeg 环境。")
    return result


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #
async def run(task_id: str, params: Dict[str, Any]) -> tuple[Dict[str, Any], List[Dict[str, Any]]]:
    product_name = _clean_text(params.get("product_name"), 60)
    if not product_name:
        raise ValueError("请填写产品名称。")
    product_description = _clean_text(params.get("product_description"), 4000)
    target_audience = _clean_text(params.get("target_audience"), 200)
    tone = _clean_text(params.get("tone"), 120) or "高级、克制、有质感"
    cta = _clean_text(params.get("cta"), 60) or "立即了解"
    brand = _normalize_brand(params.get("brand_color"))
    ratio = _normalize_ratio(params.get("ratio"))
    width, height = SIZE_PRESETS[ratio]

    try:
        duration = int(float(params.get("duration") or 24))
    except (TypeError, ValueError):
        duration = 24
    duration = int(_clamp(duration, 10, 60))

    raw_images = params.get("product_images") or []
    if isinstance(raw_images, str):
        raw_images = [raw_images]
    image_paths = [str(item).strip() for item in raw_images if str(item or "").strip()][:6]
    bgm_path = str(params.get("bgm_path") or "").strip()
    brand_name = _clean_text(params.get("brand_name"), 30) or "黑虎AI创作台"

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
    incoming = params.get("storyboard")
    use_incoming = isinstance(incoming, dict) and isinstance(incoming.get("shots"), list) and bool(incoming["shots"])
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
                "brand_color": brand,
                "cta": cta,
            },
            duration,
            ratio,
            len(image_uris),
        )
        try:
            raw_text = await utils.run_blocking(_chat, prompt, params)
            storyboard_raw = _parse_storyboard(raw_text)
        except Exception as exc:
            logger.exception("Product promo agent failed; falling back to built-in storyboard")
            update_task(task_id, message=f"智能体调用失败，使用内置分镜模板：{exc}")
            storyboard_raw = _fallback_storyboard(
                {
                    "product_name": product_name,
                    "product_description": product_description,
                    "cta": cta,
                },
                duration,
            )

    storyboard = _normalize_storyboard(storyboard_raw, {"product_name": product_name, "cta": cta}, duration, len(image_uris))
    shots = storyboard["shots"]

    brief_path = os.path.join(output_dir, "brief.md")
    brief_lines = [
        f"# {storyboard.get('title') or product_name}",
        "",
        f"- 产品：{product_name}",
        f"- 画幅：{ratio}（{width}x{height}）",
        f"- 时长：{duration}s",
        f"- 目标人群：{target_audience or '大众消费者'}",
        f"- 语气风格：{tone}",
        f"- 品牌色：{brand}",
        f"- 行动号召：{cta}",
        f"- 分镜来源：{'分镜编辑器' if use_incoming else ('智能体 ' + str(params.get('_llm_model')) if params.get('_llm_model') else '内置模板')}",
        "",
        "## 创意主张",
        "",
        storyboard.get("tagline") or "—",
    ]
    if product_description:
        brief_lines.extend(["", "## 产品描述", "", product_description])
    utils.write_text(brief_path, "\n".join(brief_lines) + "\n")

    # 3. 逐镜头渲染
    clips: List[str] = []
    shot_records: List[Dict[str, Any]] = []
    progress_start = 0.0
    total_shots = len(shots)
    for index, shot in enumerate(shots, start=1):
        progress = 20 + int((index - 1) / max(1, total_shots) * 62)
        update_task(task_id, progress=progress, message=f"正在渲染镜头 {index}/{total_shots}：{shot['title']}")
        image_uri = image_uris[shot["image"]] if image_uris else ""
        progress_end = progress_start + shot["duration"] / duration
        html = _card_html(shot, image_uri, brand, ratio, brand_name, progress_start, progress_end)
        progress_start = progress_end

        clip_path = os.path.join(output_dir, f"shot_{index:02d}.mp4")
        poster_path = os.path.join(output_dir, f"shot_{index:02d}.jpg")
        await utils.run_blocking(
            _render_shot_clip,
            html,
            clip_path,
            poster_path,
            width,
            height,
            shot["duration"],
            FPS,
        )
        clips.append(clip_path)
        type_label = TYPE_LABELS.get(shot["type"], "镜头")
        shot_record = {
            "index": index,
            "type": shot["type"],
            "type_label": type_label,
            "title": shot["title"],
            "subtitle": shot["subtitle"],
            "bullets": shot["bullets"],
            "duration": shot["duration"],
            "image": shot["image"],
            "poster": poster_path,
            "video": clip_path,
        }
        shot_records.append(shot_record)
        append_artifact(task_id, utils.artifact(clip_path, "video", f"镜头{index:02d}_{type_label}"))
        append_artifact(task_id, utils.artifact(poster_path, "image", f"镜头{index:02d}_预览图"))

    # 4. 合成与配乐
    update_task(task_id, progress=86, message="正在合成成片")
    final_path = os.path.join(output_dir, "product_promo.mp4")
    _concat_clips(clips, final_path)
    if local_bgm:
        update_task(task_id, progress=91, message="正在混入背景音乐")
        with_bgm = os.path.join(output_dir, "product_promo_bgm.mp4")
        try:
            _attach_bgm(final_path, local_bgm, with_bgm)
            final_path = with_bgm
        except Exception:
            logger.warning("Failed to attach BGM, keeping silent video", exc_info=True)

    cover_path = shot_records[0]["poster"] if shot_records else ""
    final_duration = utils.media_duration_seconds(final_path) or duration

    storyboard_path = os.path.join(output_dir, "storyboard.json")
    utils.write_json(
        storyboard_path,
        {
            "title": storyboard.get("title") or product_name,
            "tagline": storyboard.get("tagline") or "",
            "product_name": product_name,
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
        "ratio": ratio,
        "resolution": f"{width}x{height}",
        "duration": round(float(final_duration or duration), 2),
        "video": final_path,
        "cover": cover_path,
        "storyboard": storyboard_path,
        "brief": brief_path,
        "shots": shot_records,
        "bgm": bool(local_bgm),
    }

    artifacts = [
        utils.artifact(final_path, "video", f"{product_name}_产品宣传片"),
        utils.artifact(storyboard_path, "json", "分镜脚本"),
        utils.artifact(brief_path, "text", "创意简报"),
    ]
    if cover_path:
        artifacts.append(utils.artifact(cover_path, "image", "成片封面"))

    update_task(task_id, progress=98, message="正在整理产物")
    return output, artifacts
