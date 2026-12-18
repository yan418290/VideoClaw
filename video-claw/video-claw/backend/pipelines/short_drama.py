import json
import logging
import os
import re

from models.config_model import parse_api_model
from models.llm_client import LLM
from prompts.loader import load_prompt

from .api_media import (
    generate_image_api,
    generate_video_api,
    resolve_video_duration_capability,
)
from .storage import append_artifact, task_output_dir, update_task
from .utils import (
    artifact,
    concat_videos,
    copy_input_file,
    extract_last_frame,
    run_blocking,
    write_json,
    write_text,
)

logger = logging.getLogger(__name__)

DRAMA_TYPES = [
    "反转逆袭",
    "霸道总裁",
    "闺蜜种草",
    "家庭伦理",
    "悬疑探案",
    "搞笑沙雕",
    "情感治愈",
    "职场爽剧",
    "测评打假",
    "夫妻婆媳",
    "古装宫斗",
]
AI_DRAMA_TYPE = "AI选择"
DEFAULT_VIDEO_RATIO = "4:3"
DEFAULT_NEGATIVE_PROMPT = (
    "字幕, 文字, 水印, logo, 低清晰度, 模糊, 变形, 多余手指, 畸形, 多人同脸, "
    "换装, 换发型, 画面撕裂, 闪烁, 卡通, 3D渲染, 塑料质感"
)

# 广告法高风险词 -> 安全替换（P1 自动改写）
BANNED_REPLACEMENTS = {
    "最好": "很好",
    "最佳": "出色",
    "最强": "很强",
    "最低": "更低",
    "最高": "更高",
    "第一": "领先",
    "顶级": "优质",
    "绝对": "相当",
    "100%": "高比例",
    "百分百": "高比例",
    "永久": "长期",
    "万能": "多用",
    "零风险": "更稳妥",
    "包治": "改善",
    "国家级": "专业级",
    "全网最低": "更实惠",
    "假一赔十": "品质保障",
    "立即见效": "更快感受",
    "根治": "改善",
}

# 「第一」避开「第一次」「第一天」等正常叙事用法，只识别排名/权威类表述
FIRST_CLAIM_PATTERN = r"第一(?!次|天|秒|步|段|时|眼|印象|反应|个|件|位|章|集|幕|场)"


def contains_banned_word(text: str, word: str) -> bool:
    if word == "第一":
        return bool(re.search(FIRST_CLAIM_PATTERN, text))
    return word in text


# 全局起承转合角色，用于分段接力
ROLE_SEQUENCE = ["起：钩子抓人", "承：矛盾升级", "转：反转爽点", "合：转化收尾"]


def required_param(params: dict, key: str) -> str:
    value = params.get(key)
    if not value:
        raise ValueError(f"short_drama pipeline requires {key}")
    return str(value)


def parse_json_object_response(text: str) -> dict:
    response = text.strip()
    try:
        return json.loads(response)
    except json.JSONDecodeError:
        match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", response, re.S)
        if not match:
            match = re.search(r"(\{.*\})", response, re.S)
        if not match:
            raise ValueError("Model response did not contain a JSON object.")
        return json.loads(match.group(1))


def normalize_drama_type(value) -> str:
    drama_type = str(value or "").strip()
    if drama_type in DRAMA_TYPES:
        return drama_type
    return AI_DRAMA_TYPE


def resolve_drama_type(proposed, requested) -> str:
    """AI选择模式下允许模型给出列表外的更贴切类型。"""
    proposed_text = str(proposed or "").strip()
    if proposed_text:
        return proposed_text
    return requested if requested else AI_DRAMA_TYPE


# ────────────────────────────── 时长 / 分段规划 ──────────────────────────────


def allowed_segment_lengths(capability: dict) -> list[int]:
    values = capability.get("values")
    if values:
        return sorted({int(item) for item in values})
    low = max(1, int(capability.get("min", 1)))
    high = max(low, int(capability.get("max", 15)))
    return list(range(low, high + 1))


def plan_segments(duration: int, capability: dict) -> list[dict]:
    """把目标总时长拆成若干「模型合法」的单段时长。

    - 不超过单段上限：直接单段（吸附到最近的合法档位）；
    - 超过上限：优先用最长合法档位铺满，最后一段吸附到最近的合法档位；
    - 离散模型（如 5/10 秒）自动使用离散档位组合。
    """
    requested = max(1, int(duration))
    lengths = allowed_segment_lengths(capability)
    max_len = lengths[-1]

    def nearest(target: int) -> int:
        return min(lengths, key=lambda item: (abs(item - target), item))

    if requested <= max_len:
        return [{"index": 1, "duration": nearest(requested)}]

    durations: list[int] = []
    remaining = requested
    while remaining > max_len:
        durations.append(max_len)
        remaining -= max_len
    if remaining > 0:
        durations.append(nearest(remaining))

    return [{"index": index + 1, "duration": value} for index, value in enumerate(durations)]


def segment_role(index: int, count: int) -> str:
    if count <= 1:
        return "完整起承转合"
    position = min(len(ROLE_SEQUENCE) - 1, int(index / count * len(ROLE_SEQUENCE)))
    return ROLE_SEQUENCE[position]


def default_beats(seconds: int) -> list[dict]:
    """时长自适应节拍模板，作为模型未给出 beats 时的兜底。"""
    seconds = max(1, int(seconds))
    if seconds <= 2:
        labels = ["钩子"]
    elif seconds <= 5:
        labels = ["钩子", "施压", "反转"]
    elif seconds <= 8:
        labels = ["钩子", "施压", "反转", "产品露出"]
    elif seconds <= 11:
        labels = ["钩子", "施压", "产品登场", "反转", "产品露出"]
    else:
        labels = ["钩子", "施压", "产品登场", "反转", "爽点", "产品露出"]

    count = len(labels)
    positions = [int(round(seconds * index / count)) for index in range(count + 1)]
    positions[0] = 0
    positions[-1] = seconds
    beats: list[dict] = []
    for index, label in enumerate(labels):
        start = positions[index]
        end = positions[index + 1]
        if end <= start:
            end = min(seconds, start + 1)
        beats.append({"start": start, "end": end, "name": label, "action": "", "dialogue": ""})
    return beats


def select_hook(proposal: dict) -> str:
    variants = proposal.get("hook_variants") or []
    for item in variants:
        text = str(item or "").strip()
        if text:
            return text
    rhythm = proposal.get("rhythm") or {}
    return str(rhythm.get("hook") or "").strip()


def extract_segment_beats(proposal: dict, index: int):
    segments = proposal.get("segments") or []
    if index < len(segments):
        beats = segments[index].get("beats")
        if isinstance(beats, list) and beats:
            return beats
    return None


# ────────────────────────────── 提示词构造 ──────────────────────────────


def apply_model_dialect(prompt: str, video_model: str = "") -> str:
    name = (video_model or "").lower()
    if "kling" in name:
        note = "Kling：镜头运动克制、主体清晰，避免复杂多人大场面；人物动作幅度适中，保持首帧构图一致。"
    elif "seedance" in name:
        note = "Seedance：强调时序连贯与稳定运镜，避免快速甩镜与画面跳变。"
    elif "wan" in name:
        note = "Wan：写实质感优先，光影自然，人物比例正常，避免夸张变形。"
    elif "veo" in name:
        note = "Veo：写实电影感，运镜平滑，避免出现文字与标识。"
    else:
        return prompt
    return f"{prompt}\n\n【模型适配】\n{note}"


def build_video_prompt(
    proposal: dict,
    video_ratio: str = DEFAULT_VIDEO_RATIO,
    segment_duration: int = 10,
    total_duration: int = None,
    segment_index: int = 0,
    segment_count: int = 1,
    role: str = "",
    beats: list[dict] = None,
    video_model: str = "",
) -> str:
    product = proposal.get("product") or {}
    characters = proposal.get("characters") or {}
    scene = proposal.get("scene") or ""
    subject = characters.get("subject") or ""
    villain = characters.get("villain") or ""
    witness = characters.get("witness") or ""
    consistency = characters.get("consistency_anchor") or ""
    product_def = product.get("visual_definition") or ""
    conversion_line = proposal.get("conversion_line") or ""

    segment_duration = max(1, int(segment_duration))
    total = int(total_duration or segment_duration)
    role_text = role or ("完整起承转合" if segment_count <= 1 else segment_role(segment_index, segment_count))

    sections: list[str] = []

    # 1. 基础设定
    sections.append(
        "【基础设定】\n"
        f"时长：{segment_duration}秒（第{segment_index + 1}/{segment_count}段，角色：{role_text}），"
        f"比例：{video_ratio}，全片总时长约{total}秒。"
        f"生成一条{video_ratio}画幅、真人实拍质感的微短剧剧情带货视频。"
    )

    # 2. 一致性与角色
    character_lines: list[str] = []
    if consistency:
        character_lines.append(f"一致性锚点（全片必须一致）：{consistency}")
    if subject:
        character_lines.append(f"主角（主体1）：{subject}")
    if villain:
        character_lines.append(f"反派/对手（反派1）：{villain}")
    if witness and witness != "无":
        character_lines.append(f"配角/见证者（配角1）：{witness}")
    if product_def:
        character_lines.append(f"产品外观（产品1）：{product_def}")
    character_lines.append("全段人物外貌、服装、发型、产品与场景必须与锚点完全一致，不换装、不换发型、不换产品。")
    sections.append("【一致性与角色】\n" + "\n".join(character_lines))

    # 3. 场景与光线
    scene_lines: list[str] = []
    if scene:
        scene_lines.append(f"场景：{scene}")
    scene_lines.append("光线：自然写实主光加环境补光，人物面部清晰，避免过曝与死黑，色调统一。")
    sections.append("【场景与光线】\n" + "\n".join(scene_lines))

    # 4. 分节拍时间轴
    if not beats:
        beats = default_beats(segment_duration)
    timing_lines: list[str] = []
    for beat in beats:
        start = int(round(float(beat.get("start") or 0)))
        end = int(round(float(beat.get("end") or segment_duration)))
        name = beat.get("name") or beat.get("label") or "节拍"
        action = beat.get("action") or beat.get("visual") or ""
        dialogue = beat.get("dialogue") or ""
        line = f"{start}-{end}秒（{name}）：{action}"
        if dialogue:
            line += f"；台词：「{dialogue}」"
        timing_lines.append(line)
    sections.append("【分节拍时间轴】\n" + "\n".join(timing_lines))

    # 5. 镜头与表演语法
    sections.append(
        "【镜头与表演】\n"
        "镜头以中近景对峙、手部特写、反应切镜为主，节奏紧凑；反转处用0.3秒定格或慢镜落地；"
        "人物主体占画面1/3以上，避免大远景导致人物过小；表演自然不浮夸，情绪递进清晰。"
    )

    # 6. 收尾与禁止项
    ending: list[str] = []
    if segment_index == segment_count - 1:
        exposure = str(proposal.get("product_exposure") or "").strip()
        if not exposure:
            product_label = product_def or product.get("name") or "产品1"
            exposure = (
                f"产品hero shot：{product_label}主体完整、居中或与主角同框，占画面显著比例，"
                "品牌名/品牌标识清晰可辨，最后1-2秒定格收尾。"
            )
        ending.append(f"结尾品牌/产品明显露出（硬性要求，不可省略）：{exposure}")
        if conversion_line:
            ending.append(f"结尾口播（可选，由角色自然说出，非旁白）：{conversion_line}")
    if segment_index < segment_count - 1:
        ending.append("本段是连续剧情的中段，结尾停在动作或情绪的连贯瞬间，方便下一段用末帧无缝续接。")
    ending.append(
        "禁止项：不要生成字幕、logo、水印、无关同类产品；不要出现画面撕裂、人物变形、多人同脸；段末不要留半句台词。"
    )
    sections.append("【收尾与禁止项】\n" + "\n".join(ending))

    insight = build_creative_insight(proposal)
    if insight:
        sections.append("【创作要点】\n" + insight)

    return apply_model_dialect("\n\n".join(sections), video_model)


def build_creative_insight(proposal: dict) -> str:
    lines: list[str] = []
    hot = proposal.get("hot_breakdown") or {}
    if hot.get("pain_point"):
        lines.append(f"用户痛点：{hot['pain_point']}")
    if hot.get("hook_reason"):
        lines.append(f"开场抓人理由：{hot['hook_reason']}")
    plan = proposal.get("creative_plan") or {}
    if plan.get("core_conflict"):
        lines.append(f"核心冲突：{plan['core_conflict']}")
    if plan.get("twist"):
        lines.append(f"反转设计：{plan['twist']}")
    if plan.get("payoff"):
        lines.append(f"爽点兑现：{plan['payoff']}")
    return "\n".join(lines)


def build_cover_prompt(proposal: dict, video_ratio: str = DEFAULT_VIDEO_RATIO, hook_text: str = "") -> str:
    rhythm = proposal.get("rhythm") or {}
    characters = proposal.get("characters") or {}
    scene = proposal.get("scene") or ""
    product = proposal.get("product") or {}
    product_def = product.get("visual_definition") or ""
    subject = characters.get("subject") or ""
    villain = characters.get("villain") or ""

    parts = [
        f"微短剧带货视频封面图，{video_ratio}画幅，真人实拍质感，画面有张力、能吸引点击。",
        f"定格最有冲击力的开场钩子瞬间：{hook_text or rhythm.get('reversal') or rhythm.get('hook') or ''}",
    ]
    if subject:
        parts.append(f"主角形象：{subject}")
    if villain:
        parts.append(f"关键人物：{villain}")
    if scene:
        parts.append(f"场景：{scene}")
    if product_def:
        parts.append(f"产品：{product_def}")
    parts.append("不要生成字幕、logo、水印。")
    return " ".join(part for part in parts if part)


# ────────────────────────────── 质检 / 改写 ──────────────────────────────


def collect_texts(value) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        texts: list[str] = []
        for item in value.values():
            texts.extend(collect_texts(item))
        return texts
    if isinstance(value, list):
        texts = []
        for item in value:
            texts.extend(collect_texts(item))
        return texts
    return []


def sanitize_proposal(proposal: dict) -> list[str]:
    """自动改写广告法高风险词，返回实际替换记录。"""
    replaced: list[str] = []

    def walk(value):
        if isinstance(value, str):
            updated = value
            # 长词优先，避免「全网最低」先被「最低」拆掉
            for banned, safe in sorted(BANNED_REPLACEMENTS.items(), key=lambda item: len(item[0]), reverse=True):
                if not contains_banned_word(updated, banned):
                    continue
                if banned == "第一":
                    updated = re.sub(FIRST_CLAIM_PATTERN, safe, updated)
                else:
                    updated = updated.replace(banned, safe)
                replaced.append(f"{banned}->{safe}")
            return updated
        if isinstance(value, dict):
            return {key: walk(item) for key, item in value.items()}
        if isinstance(value, list):
            return [walk(item) for item in value]
        return value

    sanitized = walk(proposal)
    proposal.clear()
    proposal.update(sanitized)
    return sorted(set(replaced))


def validate_proposal(proposal: dict, total_duration: int, segment_lengths: list[int]) -> tuple[list[str], list[str]]:
    fatal: list[str] = []
    warnings: list[str] = []

    if not proposal.get("product_exposure") and not (proposal.get("product") or {}).get("visual_definition"):
        warnings.append("缺少结尾品牌/产品露出描述 product_exposure，将使用产品外观兜底")
    if not proposal.get("titles"):
        warnings.append("缺少标题")
    if not proposal.get("tags"):
        warnings.append("缺少话题标签")
    if not select_hook(proposal):
        warnings.append("缺少开场钩子")

    segments = proposal.get("segments") or []
    if segments:
        covered = 0.0
        for index, segment in enumerate(segments):
            expected = segment_lengths[index] if index < len(segment_lengths) else None
            seg_duration = float(segment.get("duration") or 0)
            covered += seg_duration
            if expected and abs(seg_duration - expected) > 1:
                warnings.append(f"第{index + 1}段时长 {seg_duration:.0f}s 与规划 {expected}s 不一致")
            beats = segment.get("beats") or []
            cursor = 0.0
            for beat in beats:
                start = float(beat.get("start") or 0)
                end = float(beat.get("end") or 0)
                if end <= start:
                    fatal.append(f"第{index + 1}段存在非法时间轴（{start}-{end}）")
                if start > cursor + 0.6:
                    warnings.append(f"第{index + 1}段节拍存在空档（{cursor:.1f}-{start:.1f}s）")
                cursor = max(cursor, end)
                dialogue = str(beat.get("dialogue") or "")
                if dialogue and end > start:
                    rate = len(dialogue) / (end - start)
                    if rate > 4.5:
                        warnings.append(f"第{index + 1}段台词语速偏快（{rate:.1f}字/秒）")
                    if re.search(r"[，,、；;：:]$", dialogue.strip()):
                        warnings.append(f"第{index + 1}段节拍以半句台词结尾")
        if covered and abs(covered - total_duration) > max(2, total_duration * 0.15):
            warnings.append(f"分段总时长 {covered:.0f}s 与目标 {total_duration}s 偏差较大")

        first_text = " ".join(collect_texts(segments[0]))
        product_name = str((proposal.get("product") or {}).get("name") or "").strip()
        if product_name and product_name not in first_text:
            warnings.append("前3秒未出现产品")

    all_text = " ".join(collect_texts(proposal))
    residual = [word for word in BANNED_REPLACEMENTS if contains_banned_word(all_text, word)]
    if residual:
        fatal.append("仍含高风险词：" + "、".join(residual))

    titles = [str(item).strip() for item in (proposal.get("titles") or []) if str(item).strip()]
    if len(titles) > 3:
        warnings.append("标题超过3条")
    tags = [str(item).strip() for item in (proposal.get("tags") or []) if str(item).strip()]
    if len(tags) > 12:
        warnings.append("话题标签超过12个")

    return fatal, warnings


async def repair_proposal(llm: LLM, llm_model: str, proposal: dict, errors: list[str]) -> dict:
    prompt = (
        "下面这份微短剧带货方案未通过质检，问题如下：\n- "
        + "\n- ".join(errors)
        + "\n\n请修复所有问题，保持结构不变，只返回修复后的完整 JSON，不要输出任何解释：\n"
        + json.dumps(proposal, ensure_ascii=False)
    )
    try:
        text = await run_blocking(llm.query, prompt, model=llm_model)
        repaired = parse_json_object_response(text)
        return repaired if isinstance(repaired, dict) else proposal
    except Exception as exc:  # pragma: no cover - 尽力修复
        logger.warning("Proposal repair pass failed: %s", exc)
        return proposal


async def research_product(llm: LLM, llm_model: str, product_name: str, extra_requirements: str) -> dict:
    """P2 资料调研：让模型先拆解产品真相、人群与核心顾虑。"""
    prompt = (
        "你是电商选品与短视频投放研究员。请针对下面的产品做一次扎实的资料型分析，"
        "不要编造无法验证的功效，只输出 JSON：\n"
        "{\n"
        '  "product_truth": "产品真实属性/材质/规格",\n'
        '  "target_audience": "核心目标人群",\n'
        '  "core_concern": "用户购买前最大的顾虑",\n'
        '  "use_scene": "最典型的使用场景",\n'
        '  "selling_points": ["卖点1", "卖点2", "卖点3"],\n'
        '  "verification_notes": "需要用户自行核实的点"\n'
        "}\n"
        f"产品名称：{product_name}\n"
        f"补充要求：{extra_requirements or '无'}"
    )
    try:
        text = await run_blocking(llm.query, prompt, model=llm_model)
        data = parse_json_object_response(text)
        return data if isinstance(data, dict) else {}
    except Exception as exc:  # pragma: no cover - 调研失败不阻塞主流程
        logger.warning("Research pass failed: %s", exc)
        return {}


def merge_research(proposal: dict, research: dict) -> None:
    if not research:
        return
    product = proposal.setdefault("product", {})
    analysis = proposal.setdefault("analysis", {})
    mapping = {
        "product_truth": "product_truth",
        "target_audience": "target_audience",
        "core_concern": "core_concern",
        "use_scene": "use_scene",
    }
    for source_key, target_key in mapping.items():
        value = research.get(source_key)
        if value and not product.get(target_key):
            product[target_key] = value
        if value and not analysis.get(target_key):
            analysis[target_key] = value
    points = research.get("selling_points") or research.get("sell_points")
    if points and not product.get("selling_points"):
        product["selling_points"] = points
    if points and not analysis.get("sell_points"):
        analysis["sell_points"] = points


# ────────────────────────────── 图像生成 ──────────────────────────────


async def generate_product_reference_image(
    proposal: dict,
    output_dir: str,
    task_id: str,
    image_model: str,
    video_ratio: str,
    image_resolution: str,
) -> str:
    product = proposal.get("product") or {}
    product_def = product.get("visual_definition") or ""
    prompt = (
        f"商品展示图，{video_ratio}画幅，真人实拍质感，白底/干净商业背景。"
        f"产品外观：{product_def or '按产品名生成其标准外观'}。"
        "主体清晰居中，不要生成字幕、logo、水印。"
    )
    return await run_blocking(
        generate_image_api,
        prompt=prompt,
        model=image_model,
        output_dir=output_dir,
        task_id=task_id,
        video_ratio=video_ratio,
        resolution=image_resolution,
    )


async def generate_hook_first_frame(
    proposal: dict,
    output_dir: str,
    task_id: str,
    image_model: str,
    video_ratio: str,
    image_resolution: str,
    hook_text: str,
) -> str:
    characters = proposal.get("characters") or {}
    scene = proposal.get("scene") or ""
    product_def = (proposal.get("product") or {}).get("visual_definition") or ""
    parts = [
        f"微短剧首帧视频参考图，{video_ratio}画幅，真人实拍电影感。",
        f"定格开场钩子瞬间：{hook_text or '强冲突开场'}。",
        f"主角：{characters.get('subject') or '按剧情设定'}。",
    ]
    if characters.get("villain"):
        parts.append(f"关键人物：{characters['villain']}。")
    if scene:
        parts.append(f"场景：{scene}。")
    if product_def:
        parts.append(f"产品：{product_def}。")
    parts.append("构图有张力，人物居中偏侧，留出表演空间，不要生成字幕、logo、水印。")
    return await run_blocking(
        generate_image_api,
        prompt="".join(parts),
        model=image_model,
        output_dir=output_dir,
        task_id=task_id,
        video_ratio=video_ratio,
        resolution=image_resolution,
    )


# ────────────────────────────── 生产清单 ──────────────────────────────


def build_production_plan(proposal: dict, plans: list[dict], total_duration: int) -> str:
    product = proposal.get("product") or {}
    titles = [str(item) for item in (proposal.get("titles") or []) if str(item).strip()]
    tags = [str(item) for item in (proposal.get("tags") or []) if str(item).strip()]
    lines = [
        "# 微短剧带货生产清单",
        "",
        f"- 产品：{proposal.get('_product_name') or product.get('name') or '-'}",
        f"- 短剧类型：{proposal.get('drama_type') or AI_DRAMA_TYPE}",
        f"- 总时长：约 {total_duration} 秒（{len(plans)} 段）",
        f"- 结尾品牌/产品露出：{proposal.get('product_exposure') or '结尾 hero shot 定格（产品主体与品牌标识清晰）'}",
        f"- 转化口播（可选）：{proposal.get('conversion_line') or '无（以画面露出为主）'}",
        "",
        "## 分段与分镜",
    ]
    segments = proposal.get("segments") or []
    for index, plan in enumerate(plans):
        duration = plan["duration"]
        role = plan.get("role") or segment_role(index, len(plans))
        lines.append("")
        lines.append(f"### 第 {index + 1} 段 · {role} · {duration} 秒")
        beats = []
        if index < len(segments):
            beats = segments[index].get("beats") or []
        if not beats:
            beats = default_beats(duration)
        for beat in beats:
            start = int(round(float(beat.get("start") or 0)))
            end = int(round(float(beat.get("end") or duration)))
            name = beat.get("name") or beat.get("label") or "节拍"
            action = beat.get("action") or beat.get("visual") or ""
            dialogue = beat.get("dialogue") or ""
            shot = f"- {start}-{end}s · {name}：{action}"
            if dialogue:
                shot += f"（台词：{dialogue}）"
            lines.append(shot)

    lines.extend(["", "## 标题与话题"])
    for index, title in enumerate(titles, 1):
        lines.append(f"{index}. {title}")
    if tags:
        lines.append("")
        lines.append("话题：" + " ".join(f"#{tag}" for tag in tags))

    characters = proposal.get("characters") or {}
    if characters:
        lines.extend(["", "## 人物设定"])
        for key, label in (("subject", "主角"), ("villain", "反派"), ("witness", "配角")):
            if characters.get(key):
                lines.append(f"- {label}：{characters[key]}")
        if characters.get("consistency_anchor"):
            lines.append(f"- 一致性锚点：{characters['consistency_anchor']}")

    return "\n".join(lines)


# ────────────────────────────── 主流程 ──────────────────────────────


async def run(task_id: str, params: dict) -> tuple[dict, list[dict]]:
    output_dir = task_output_dir(task_id)
    os.makedirs(output_dir, exist_ok=True)

    product_name = (params.get("product_name") or "").strip()
    if not product_name:
        raise ValueError("short_drama pipeline requires product_name")

    llm_model = required_param(params, "llm_model")
    image_model = required_param(params, "image_model")
    video_model = required_param(params, "video_model")
    video_ratio = params.get("video_ratio") or DEFAULT_VIDEO_RATIO
    image_resolution = params.get("image_resolution") or "1080P"
    video_resolution = params.get("video_resolution") or params.get("resolution")
    requested_duration = max(1, int(params.get("duration") or 10))
    drama_type = normalize_drama_type(params.get("drama_type"))
    extra_requirements = (params.get("extra_requirements") or "").strip()
    segment_on_overflow = bool(params.get("segment_on_overflow", True))
    enable_research = params.get("enable_research")
    if enable_research is None:
        enable_research = True
    enable_hook_ab = params.get("enable_hook_ab")
    if enable_hook_ab is None:
        enable_hook_ab = True
    negative_prompt = params.get("negative_prompt") or DEFAULT_NEGATIVE_PROMPT

    product_image = params.get("product_image_path") or params.get("product_asset")
    if product_image:
        product_image = copy_input_file(product_image, output_dir, "product")

    material_note = (
        "用户已上传产品/店铺素材图片，请参考素材中的产品外观、颜色、招牌、包装等特征进行创作。"
        if product_image
        else "用户未上传素材，请根据产品名称设计其标准外观。"
    )

    # P0-A：统一解析模型时长能力 + 分段规划
    provider, model_id = parse_api_model(video_model, "video")
    capability = resolve_video_duration_capability(provider, model_id)
    plans = plan_segments(requested_duration, capability)
    if len(plans) > 1 and not segment_on_overflow:
        plans = plans[:1]
    effective_duration = sum(item["duration"] for item in plans)
    for index, plan in enumerate(plans):
        plan["role"] = segment_role(index, len(plans))
    segment_lengths = [item["duration"] for item in plans]

    # P2：资料调研
    research: dict = {}
    llm = LLM()
    if enable_research:
        update_task(task_id, progress=5, message="拆解产品与目标人群")
        research = await research_product(llm, llm_model, product_name, extra_requirements)

    update_task(task_id, progress=8, message="分析产品并生成微短剧创意方案")
    template = load_prompt("pipelines", "short_drama_proposal", "zh")
    # 提示词里的目标时长必须与实际生成时长一致，避免模板内部自相矛盾
    duration_note = str(effective_duration)
    if effective_duration != requested_duration:
        duration_note = f"{effective_duration}（用户期望 {requested_duration} 秒，受模型单段上限/档位约束后按 {effective_duration} 秒生成）"
    prompt = (
        template
        .replace("__PRODUCT_NAME__", product_name)
        .replace("__DRAMA_TYPE__", drama_type)
        .replace("__MATERIAL_NOTE__", material_note)
        .replace("__EXTRA_REQUIREMENTS__", extra_requirements or "无")
        .replace("__DURATION__", duration_note)
        .replace("__VIDEO_RATIO__", video_ratio)
        .replace("__SEGMENT_PLAN__", json.dumps(plans, ensure_ascii=False))
        .replace("__RESEARCH__", json.dumps(research, ensure_ascii=False) if research else "无")
    )
    response = await run_blocking(llm.query, prompt, model=llm_model)
    proposal = parse_json_object_response(response)
    if not isinstance(proposal, dict):
        raise ValueError("Model proposal is not a JSON object.")
    merge_research(proposal, research)
    replacements = sanitize_proposal(proposal)

    # 质检门 + 低分重试
    fatal, warnings = validate_proposal(proposal, effective_duration, segment_lengths)
    if fatal:
        logger.warning("Short-drama proposal failed QA, repairing: %s", fatal)
        repaired = await repair_proposal(llm, llm_model, proposal, fatal)
        if isinstance(repaired, dict):
            proposal = repaired
            replacements += sanitize_proposal(proposal)
            fatal, warnings = validate_proposal(proposal, effective_duration, segment_lengths)

    resolved_drama_type = resolve_drama_type(proposal.get("drama_type"), drama_type)
    proposal["drama_type"] = resolved_drama_type
    proposal["_product_name"] = product_name

    proposal_path = write_json(os.path.join(output_dir, "proposal.json"), proposal)
    append_artifact(task_id, artifact(proposal_path, "text", "proposal"))

    if research:
        research_path = write_json(os.path.join(output_dir, "research.json"), research)
        append_artifact(task_id, artifact(research_path, "text", "research"))

    review_path = write_json(os.path.join(output_dir, "review.json"), {
        "requested_duration": requested_duration,
        "effective_duration": effective_duration,
        "duration_capability": capability,
        "segment_plan": plans,
        "drama_type_requested": drama_type,
        "drama_type_resolved": resolved_drama_type,
        "banned_word_replacements": replacements,
        "fatal_errors": fatal,
        "warnings": warnings,
    })
    append_artifact(task_id, artifact(review_path, "text", "review"))

    # 产品参考图
    first_frame_path = product_image
    if not first_frame_path:
        update_task(task_id, progress=35, message="生成产品参考图")
        first_frame_path = await generate_product_reference_image(
            proposal,
            output_dir,
            task_id,
            image_model,
            video_ratio,
            image_resolution,
        )
        append_artifact(task_id, artifact(first_frame_path, "image", "product_reference"))

    # P1：钩子 A/B + 按钩子生成首帧
    hook_text = select_hook(proposal)
    if enable_hook_ab:
        hook_variants_path = write_json(
            os.path.join(output_dir, "hook_variants.json"),
            {"hook_variants": proposal.get("hook_variants") or ([hook_text] if hook_text else [])},
        )
        append_artifact(task_id, artifact(hook_variants_path, "text", "hook_variants"))

    segment_first_frame = first_frame_path
    if hook_text:
        update_task(task_id, progress=45, message="按开场钩子生成首帧")
        try:
            segment_first_frame = await generate_hook_first_frame(
                proposal,
                output_dir,
                task_id,
                image_model,
                video_ratio,
                image_resolution,
                hook_text,
            )
            append_artifact(task_id, artifact(segment_first_frame, "image", "hook_first_frame"))
        except Exception as exc:  # 首帧失败回退到产品图
            logger.warning("Hook first-frame generation failed, fallback to product image: %s", exc)
            segment_first_frame = first_frame_path

    # 封面图
    update_task(task_id, progress=50, message="生成封面图")
    cover_prompt = build_cover_prompt(proposal, video_ratio, hook_text)
    cover_path = await run_blocking(
        generate_image_api,
        prompt=cover_prompt,
        model=image_model,
        output_dir=output_dir,
        task_id=task_id,
        video_ratio=video_ratio,
        resolution=image_resolution,
    )
    append_artifact(task_id, artifact(cover_path, "image", "cover"))

    # P0-C：分段接力生成
    current_image = segment_first_frame
    segment_paths: list[str] = []
    multi_segment = len(plans) > 1
    for index, plan in enumerate(plans):
        seg_duration = plan["duration"]
        seg_index = index + 1
        update_task(
            task_id,
            progress=60 + int(15 * index / max(1, len(plans))),
            message=f"生成第{seg_index}/{len(plans)}段微短剧（{seg_duration}秒）",
        )
        seg_beats = extract_segment_beats(proposal, index)
        seg_prompt = build_video_prompt(
            proposal,
            video_ratio,
            seg_duration,
            effective_duration,
            index,
            len(plans),
            plan.get("role", ""),
            seg_beats,
            video_model,
        )
        seg_prompt_path = write_text(
            os.path.join(output_dir, "video_prompt.txt" if not multi_segment else f"video_prompt_seg{seg_index}.txt"),
            seg_prompt,
        )
        append_artifact(task_id, artifact(seg_prompt_path, "text", "video_prompt" if not multi_segment else f"video_prompt_seg{seg_index}"))

        seg_path = os.path.join(output_dir, "final.mp4" if not multi_segment else f"segment_{seg_index}.mp4")
        video_kwargs = dict(
            prompt=seg_prompt,
            model=video_model,
            output_path=seg_path,
            image_path=current_image,
            duration=seg_duration,
            video_ratio=video_ratio,
            video_resolution=video_resolution,
            negative_prompt=negative_prompt,
            watermark=params.get("watermark"),
            prompt_extend=params.get("prompt_extend"),
        )
        try:
            await run_blocking(generate_video_api, **video_kwargs)
        except Exception as exc:
            logger.warning(
                "Short-drama segment %d failed, retrying once: task_id=%s error=%s",
                seg_index,
                task_id,
                exc,
            )
            await run_blocking(generate_video_api, **video_kwargs)

        segment_paths.append(seg_path)
        if multi_segment:
            append_artifact(task_id, artifact(seg_path, "video", f"segment_{seg_index}"))

        if index < len(plans) - 1:
            tail_path = os.path.join(output_dir, f"segment_{seg_index}_last.jpg")
            try:
                current_image = await run_blocking(extract_last_frame, seg_path, tail_path)
                append_artifact(task_id, artifact(current_image, "image", f"segment_{seg_index}_last_frame"))
            except Exception as exc:  # 末帧失败则沿用上一张图
                logger.warning("Extract tail frame failed for segment %d: %s", seg_index, exc)

    if multi_segment:
        final_video_path = os.path.join(output_dir, "final.mp4")
        merged = await run_blocking(concat_videos, segment_paths, final_video_path)
        if not merged:
            warnings.append("ffmpeg 拼接失败，已回退为第一段成片")
            final_video_path = segment_paths[0]
    else:
        final_video_path = segment_paths[0]
    append_artifact(task_id, artifact(final_video_path, "video", "final"))

    titles = [str(item).strip() for item in (proposal.get("titles") or []) if str(item).strip()][:3]
    tags = [str(item).strip() for item in (proposal.get("tags") or []) if str(item).strip()][:12]
    titles_tags_path = write_json(
        os.path.join(output_dir, "titles_tags.json"),
        {"titles": titles, "tags": tags, "conversion_line": proposal.get("conversion_line"), "product_exposure": proposal.get("product_exposure")},
    )
    append_artifact(task_id, artifact(titles_tags_path, "text", "titles_tags"))

    # P2：生产清单导出
    production_plan = build_production_plan(proposal, plans, effective_duration)
    production_plan_path = write_text(os.path.join(output_dir, "production_plan.md"), production_plan)
    append_artifact(task_id, artifact(production_plan_path, "text", "production_plan"))

    # 复核结果回写（拼接回退等运行时警告）
    write_json(os.path.join(output_dir, "review.json"), {
        "requested_duration": requested_duration,
        "effective_duration": effective_duration,
        "duration_capability": capability,
        "segment_plan": plans,
        "drama_type_requested": drama_type,
        "drama_type_resolved": resolved_drama_type,
        "banned_word_replacements": replacements,
        "fatal_errors": fatal,
        "warnings": warnings,
    })

    request_path = write_json(os.path.join(output_dir, "request.json"), {
        "product_name": product_name,
        "drama_type": drama_type,
        "resolved_drama_type": resolved_drama_type,
        "extra_requirements": extra_requirements,
        "product_image": product_image,
        "video_ratio": video_ratio,
        "requested_duration": requested_duration,
        "effective_duration": effective_duration,
        "duration_capability": capability,
        "segment_plan": plans,
        "segment_on_overflow": segment_on_overflow,
        "enable_research": bool(enable_research),
        "enable_hook_ab": bool(enable_hook_ab),
        "video_model": video_model,
        "image_model": image_model,
        "llm_model": llm_model,
    })
    append_artifact(task_id, artifact(request_path, "text", "request"))

    artifacts = [
        artifact(request_path, "text", "request"),
        artifact(proposal_path, "text", "proposal"),
        artifact(review_path, "text", "review"),
        artifact(cover_path, "image", "cover"),
        artifact(final_video_path, "video", "final"),
        artifact(titles_tags_path, "text", "titles_tags"),
        artifact(production_plan_path, "text", "production_plan"),
    ]
    if research:
        artifacts.append(artifact(os.path.join(output_dir, "research.json"), "text", "research"))
    if product_image:
        artifacts.append(artifact(product_image, "image", "product"))
    else:
        artifacts.append(artifact(first_frame_path, "image", "product_reference"))

    output = {
        "product_name": product_name,
        "drama_type": resolved_drama_type,
        "conversion_line": proposal.get("conversion_line"),
        "product_exposure": proposal.get("product_exposure"),
        "titles": titles,
        "tags": tags,
        "requested_duration": requested_duration,
        "effective_duration": effective_duration,
        "segment_count": len(plans),
        "segment_plan": plans,
        "proposal_path": proposal_path,
        "review_path": review_path,
        "production_plan_path": production_plan_path,
        "cover_path": cover_path,
        "product_image": product_image,
        "video_path": final_video_path,
    }
    return output, artifacts
