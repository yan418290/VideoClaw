import logging
import os
import re
from typing import Dict, List, Any, Optional

from .config_bridge import build_text_config
from .style_prompts import DEFAULT_STYLE_PROMPTS
from .utils.text_client import get_text_chat_client

logger = logging.getLogger(__name__)

PROMPTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts")

# 页数不符时最多重新生成的次数（含首次），之后按结构裁切到用户选择的页数。
MAX_OUTLINE_ATTEMPTS = 3
# 未显式配置温度时使用的默认值：偏低的温度能显著提高分页格式的稳定性。
DEFAULT_OUTLINE_TEMPERATURE = 0.7


class OutlineService:
    """图文创作大纲生成服务（自 RedInk 移植，按智能体独立配置调用）。"""

    def __init__(self):
        logger.debug("初始化 OutlineService...")
        self.text_config = build_text_config()
        self.client = self._get_client()
        self.prompt_template = self._load_prompt_template()
        logger.info("OutlineService 初始化完成，使用模型: %s", self.text_config.get("model"))

    def _get_client(self):
        if not self.text_config.get("api_key"):
            raise ValueError(
                "图文创作文本模型未配置 API Key。\n"
                "解决方案：在「设置 - 图文创作」中填写文本服务商的 API Key。"
            )
        return get_text_chat_client(self.text_config)

    def _load_prompt_template(self) -> str:
        prompt_path = os.path.join(PROMPTS_DIR, "outline_prompt.txt")
        with open(prompt_path, "r", encoding="utf-8") as f:
            return f.read()

    def _parse_outline(self, outline_text: str) -> List[Dict[str, Any]]:
        # 按 <page> 分割页面（兼容旧的 --- 分隔符）
        if "<page>" in outline_text:
            pages_raw = re.split(r"<page>", outline_text, flags=re.IGNORECASE)
        else:
            pages_raw = outline_text.split("---")

        pages: List[Dict[str, Any]] = []
        for page_text in pages_raw:
            page_text = page_text.strip()
            if not page_text:
                continue

            page_type = "content"
            type_match = re.match(r"\[(\S+)\]", page_text)
            if type_match:
                type_cn = type_match.group(1)
                type_mapping = {"封面": "cover", "内容": "content", "总结": "summary"}
                page_type = type_mapping.get(type_cn, "content")

            # index 用压缩后的连续下标（前端以它作为 React key 和进度状态键，
            # 一旦跳空段导致下标断裂，页面状态就会与 SSE 事件错位）。
            pages.append({"index": len(pages), "type": page_type, "content": page_text})

        return pages

    @staticmethod
    def _fit_page_count(pages: List[Dict[str, Any]], page_count: int) -> List[Dict[str, Any]]:
        """把页数对齐到 page_count：多了按「封面 + 内容 + 总结」的结构裁掉，少了不编造。"""
        if page_count <= 0 or len(pages) <= page_count:
            fitted = list(pages)
        elif page_count == 1:
            fitted = pages[:1]
        elif (pages[-1].get("type") or "") == "summary":
            # 首尾（封面/总结）必须保留，多余的从中间内容页裁掉
            fitted = [pages[0]] + pages[1:-1][: page_count - 2] + [pages[-1]]
        else:
            fitted = pages[:page_count]
        return [{**page, "index": i} for i, page in enumerate(fitted)]

    def _build_prompt(
        self,
        topic: str,
        platform: str,
        page_count: int,
        style_id: str,
        images: Optional[List[bytes]],
    ) -> str:
        prompt = self.prompt_template.format(
            topic=topic,
            platform=platform,
            page_count=page_count,
            page_divider_count=max(0, page_count - 1),
        )

        if platform == "douyin":
            prompt += (
                "\n\n平台要求：用户选择了抖音平台，请生成符合抖音风格的内容，包括标题、正文和标签。"
                "抖音风格通常更加活泼、动感，标题要吸引人，正文要简洁有力，标签要热门。"
            )
        elif platform == "xiaohongshu":
            prompt += (
                "\n\n平台要求：用户选择了小红书平台，请生成符合小红书风格的内容，包括标题、正文和标签。"
                "小红书风格通常更加精致、详细，标题要有吸引力，正文要有故事性，标签要精准。"
            )

        if page_count == 1:
            prompt += "\n\n【本次页数要求】封面图模式：只输出 1 页 [封面]，不要输出任何 <page> 分隔符。"
        elif page_count == 2:
            prompt += "\n\n【本次页数要求】正好 2 页：第 1 页 [封面] + 第 2 页 [总结]，只用 1 个 <page> 分隔符。"
        else:
            prompt += (
                f"\n\n【本次页数要求】正好 {page_count} 页："
                f"第 1 页 [封面] + 中间 {page_count - 2} 页 [内容] + 最后 1 页 [总结]，"
                f"一共只能出现 {page_count - 1} 个 <page> 分隔符。"
            )

        style_cfg = DEFAULT_STYLE_PROMPTS.get(style_id) or {}
        style_name = str(style_cfg.get("name") or "").strip()
        style_desc = str(style_cfg.get("description") or "").strip()
        if style_name:
            prompt += (
                f"\n\n【视觉风格】用户选择了「{style_name}」风格"
                + (f"：{style_desc}" if style_desc else "。")
                + " 请在每页的配图建议中体现该风格的构图、配色与质感特征。"
            )

        if images:
            prompt += (
                f"\n\n注意：用户提供了 {len(images)} 张参考图片，请在生成大纲时考虑这些图片的内容和风格。"
                "这些图片可能是产品图、个人照片或场景图，请根据图片内容来优化大纲，使生成的内容与图片相关联。"
            )

        return prompt

    @staticmethod
    def _correction_note(actual: int, page_count: int) -> str:
        tail = "，最后一页标注 [总结]" if page_count >= 2 else ""
        return (
            f"\n\n【纠正指令】你上一次输出了 {actual} 页，与要求的 {page_count} 页不一致，不合格。"
            f"请重新生成，总页数必须正好为 {page_count} 页，只出现 {max(0, page_count - 1)} 个 <page> 分隔符："
            f"第 1 页标注 [封面]{tail}，其余各页标注 [内容]。直接输出大纲，不要任何解释。"
        )

    def generate_outline(
        self,
        topic: str,
        images: Optional[List[bytes]] = None,
        page_count: int = 3,
        style_id: str = "xiaohongshu",
        platform: str = "douyin",
    ) -> Dict[str, Any]:
        try:
            page_count = max(1, int(page_count or 1))
            logger.info(
                "开始生成大纲: topic=%s..., images=%s, page_count=%s, style=%s, platform=%s",
                (topic or "")[:50],
                len(images) if images else 0,
                page_count,
                style_id,
                platform,
            )
            prompt = self._build_prompt(
                topic=topic,
                platform=platform,
                page_count=page_count,
                style_id=style_id,
                images=images,
            )

            model = self.text_config.get("model", "gpt-4o")
            temperature = self.text_config.get("temperature")
            if temperature is None:
                temperature = DEFAULT_OUTLINE_TEMPERATURE
            max_output_tokens = self.text_config.get("max_output_tokens", 8000)

            best_pages: List[Dict[str, Any]] = []
            for attempt in range(1, MAX_OUTLINE_ATTEMPTS + 1):
                call_prompt = prompt
                if best_pages:
                    call_prompt += self._correction_note(len(best_pages), page_count)
                logger.info(
                    "调用文本生成 API: model=%s, temperature=%s, attempt=%s/%s",
                    model,
                    temperature,
                    attempt,
                    MAX_OUTLINE_ATTEMPTS,
                )
                outline_text = self.client.generate_text(
                    prompt=call_prompt,
                    model=model,
                    temperature=temperature,
                    max_output_tokens=max_output_tokens,
                    images=images,
                )
                pages = self._parse_outline(outline_text)
                if not pages:
                    logger.warning("大纲解析为空，attempt=%s", attempt)
                    continue
                if len(pages) == page_count:
                    logger.info("大纲生成完成，页数 %s 与要求一致", len(pages))
                    return {
                        "success": True,
                        "outline": outline_text,
                        "pages": pages,
                        "requested_page_count": page_count,
                        "page_count": len(pages),
                        "count_warning": "",
                        "has_images": bool(images),
                    }
                logger.warning(
                    "大纲页数 %s 与要求的 %s 不符（attempt=%s）",
                    len(pages),
                    page_count,
                    attempt,
                )
                if not best_pages or abs(len(pages) - page_count) < abs(
                    len(best_pages) - page_count
                ):
                    best_pages = pages

            if not best_pages:
                return {
                    "success": False,
                    "error": (
                        "模型未能输出可解析的分页大纲。\n"
                        "建议：换用指令遵循更好的文本模型（如 gpt-4o / gemini-3-flash-preview），"
                        "或简化创作主题后重试"
                    ),
                }

            # 重试后仍不符：按结构裁切，确保绝不超过用户选择的页数。
            pages = self._fit_page_count(best_pages, page_count)
            outline_text = "\n\n<page>\n\n".join(str(p.get("content") or "") for p in pages)
            warning = ""
            if len(pages) < page_count:
                warning = (
                    f"模型只输出了 {len(pages)} 页（要求 {page_count} 页），"
                    "已保留可用内容，你可手动补充后再生成图片。"
                )
            logger.warning(
                "大纲页数经重试后仍不符，已对齐为 %s 页（要求 %s 页）",
                len(pages),
                page_count,
            )
            return {
                "success": True,
                "outline": outline_text,
                "pages": pages,
                "requested_page_count": page_count,
                "page_count": len(pages),
                "count_warning": warning,
                "has_images": bool(images),
            }
        except Exception as e:  # noqa: BLE001
            error_msg = str(e)
            logger.error("大纲生成失败: %s", error_msg)
            return {"success": False, "error": self._friendly_error(error_msg)}

    @staticmethod
    def _friendly_error(error_msg: str) -> str:
        low = error_msg.lower()
        if "api_key" in low or "unauthorized" in low or "401" in low:
            return (
                f"API 认证失败。\n错误详情: {error_msg}\n"
                "可能原因：\n1. API Key 无效或已过期\n2. API Key 没有访问该模型的权限\n"
                "解决方案：在「设置 - 图文创作」中检查并更新文本模型 API Key"
            )
        if "model" in low or "404" in low:
            return (
                f"模型访问失败。\n错误详情: {error_msg}\n"
                "可能原因：\n1. 模型名称不正确\n2. 没有访问该模型的权限\n"
                "解决方案：在「设置 - 图文创作」中检查模型名称"
            )
        if "timeout" in low or "连接" in error_msg:
            return (
                f"网络连接失败。\n错误详情: {error_msg}\n"
                "可能原因：\n1. 网络不稳定\n2. 服务暂时不可用\n3. Base URL 配置错误\n"
                "解决方案：检查网络与 Base URL，稍后重试"
            )
        if "rate" in low or "429" in error_msg or "quota" in low:
            return (
                f"API 配额限制。\n错误详情: {error_msg}\n"
                "可能原因：\n1. 调用次数超限\n2. 账户配额用尽\n"
                "解决方案：等待配额重置或升级套餐"
            )
        return (
            f"大纲生成失败。\n错误详情: {error_msg}\n"
            "可能原因：\n1. 文本模型配置或密钥无效\n2. 网络连接问题\n3. 模型无法访问\n"
            "建议：检查「设置 - 图文创作」中的文本模型配置"
        )


def get_outline_service() -> OutlineService:
    """每次创建新实例，确保使用最新配置。"""
    return OutlineService()