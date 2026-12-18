"""图片生成服务"""
import contextvars
import logging
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Dict, Any, Generator, List, Optional, Tuple

from .config_bridge import build_image_config
from .generators.factory import ImageGeneratorFactory
from .generators.image_provider_policy import ImageProviderPolicy
from .history_store import HISTORY_DIR, get_history_service
from .history_image_merger import HistoryImageMerger
from .outline_service import get_outline_service
from .rate_limiter import ImageRateLimiter
from .utils.image_compressor import compress_image

from .style_prompts import DEFAULT_STYLE_PROMPTS

_MODULE_DIR = os.path.dirname(os.path.abspath(__file__))
PROMPTS_DIR = os.path.join(_MODULE_DIR, "prompts")
# 图片静态服务前缀（FastAPI 路由）
IMAGE_URL_PREFIX = "/api/image-text/images"

logger = logging.getLogger(__name__)

# 任务取消标记：生成器在逐页循环里轮询，收到标记后停止后续页面
_cancelled_tasks: set = set()
_cancel_lock = threading.Lock()


def request_cancel(task_id: str) -> bool:
    """请求取消某个生成任务（幂等）。"""
    if not task_id:
        return False
    with _cancel_lock:
        _cancelled_tasks.add(str(task_id))
    return True


def is_cancelled(task_id: Optional[str]) -> bool:
    if not task_id:
        return False
    with _cancel_lock:
        return str(task_id) in _cancelled_tasks


def clear_cancel(task_id: Optional[str]) -> None:
    if not task_id:
        return
    with _cancel_lock:
        _cancelled_tasks.discard(str(task_id))


class ImageService:
    """图片生成服务类"""

    AUTO_RETRY_COUNT = 1  # 不自动重试，超时后让用户手动重试

    def __init__(self, provider_name: str = None):
        """
        初始化图片生成服务

        Args:
            provider_name: 服务商名称，如果为None则使用配置文件中的激活服务商
        """
        logger.debug("初始化 ImageService...")

        # VideoClaw 适配：服务商配置只来自 backend/config.yaml 的 agents.image_text.image
        provider_config = build_image_config()
        provider_name = provider_name or str(
            provider_config.get("provider")
            or provider_config.get("type")
            or "image_text_image"
        )
        logger.info(f"使用图片服务商: {provider_name}")

        # 创建生成器实例
        provider_type = provider_config.get('type', provider_name)
        logger.debug(f"创建生成器: type={provider_type}")
        self.generator = ImageGeneratorFactory.create(provider_type, provider_config)

        # 保存配置信息
        self.provider_name = provider_name
        self.provider_config = provider_config
        self.policy = ImageProviderPolicy.from_config(
            provider_config,
            default_model=provider_config.get('model', 'default-model'),
        )
        self.worker_count = self.policy.worker_count
        # 兼容旧配置：仅声明 high_concurrency 时沿用原 15 并发、不限间隔
        legacy_high_concurrency = (
            bool(provider_config.get('high_concurrency'))
            and self.policy.max_concurrent <= 1
        )
        if legacy_high_concurrency:
            self.worker_count = 15
        request_interval = self.policy.request_interval_seconds
        if legacy_high_concurrency and 'request_interval_seconds' not in provider_config:
            request_interval = 0.0
        self.rate_limiter = ImageRateLimiter(
            max_concurrent=self.worker_count,
            interval_seconds=request_interval,
        )
        self.history_service = get_history_service()

        # 检查是否启用短 prompt 模式
        self.use_short_prompt = provider_config.get('short_prompt', False)

        # 单张图自动补尝试次数：默认沿用 RedInk 的 AUTO_RETRY_COUNT，
        # 可在 config.yaml 的 agents.image_text.image.auto_retry_count 覆盖
        raw_retry = provider_config.get('auto_retry_count')
        if raw_retry is not None:
            try:
                self.AUTO_RETRY_COUNT = max(0, int(raw_retry))
            except (TypeError, ValueError):
                logger.warning("auto_retry_count 配置无法解析，沿用默认值 %s", self.AUTO_RETRY_COUNT)

        # 加载提示词模板
        self.prompt_template = self._load_prompt_template()
        self.prompt_template_short = self._load_prompt_template(short=True)

        # 历史记录根目录
        self.history_root_dir = str(HISTORY_DIR)
        os.makedirs(self.history_root_dir, exist_ok=True)

        # 当前任务的输出目录（每个任务一个子文件夹）
        self.current_task_dir = None

        # 存储任务状态（用于重试）
        self._task_states: Dict[str, Dict] = {}
        
        # 存储图片描述缓存，避免重复描述相同图片
        self._image_descriptions: Dict[str, str] = {}

        logger.info(f"ImageService 初始化完成: provider={provider_name}, type={provider_type}")

    @staticmethod
    def _count_generated(generated_images: List[str]) -> int:
        return sum(1 for filename in generated_images if filename)

    @staticmethod
    def _remember_generated(generated_images: List[str], index: int, filename: str, total: int):
        target_len = max(len(generated_images), total, index + 1)
        while len(generated_images) < target_len:
            generated_images.append("")
        generated_images[index] = filename

    def _load_prompt_template(self, short: bool = False) -> str:
        """加载 Prompt 模板"""
        filename = "image_prompt_short.txt" if short else "image_prompt.txt"
        prompt_path = str(os.path.join(PROMPTS_DIR, filename))
        if not os.path.exists(prompt_path):
            # 如果短模板不存在，返回空字符串
            return ""
        with open(prompt_path, "r", encoding="utf-8") as f:
            return f.read()

    def _save_image(self, image_data: bytes, filename: str, task_dir: str = None) -> str:
        """
        保存图片到本地，同时生成缩略图

        Args:
            image_data: 图片二进制数据
            filename: 文件名
            task_dir: 任务目录（如果为None则使用当前任务目录）

        Returns:
            保存的文件路径
        """
        if task_dir is None:
            task_dir = self.current_task_dir

        if task_dir is None:
            raise ValueError("任务目录未设置")

        # 保存原图
        filepath = os.path.join(task_dir, filename)
        with open(filepath, "wb") as f:
            f.write(image_data)

        # 生成缩略图（50KB左右）
        thumbnail_data = compress_image(image_data, max_size_kb=50)
        thumbnail_filename = f"thumb_{filename}"
        thumbnail_path = os.path.join(task_dir, thumbnail_filename)
        with open(thumbnail_path, "wb") as f:
            f.write(thumbnail_data)

        return filepath
        

    def _generate_single_image_in_context(self, *args: Any, **kwargs: Any):
        """在线程池里保留 contextvars，使 core.cost_tracker 的 cost scope 生效。"""
        return contextvars.copy_context().run(self._generate_single_image, *args, **kwargs)

    def _describe_image(self, image_data: bytes) -> str:
        """
        将图片转换为详细的文字描述
        用于当API服务商不支持上传参考图时，作为文字参考

        Args:
            image_data: 图片二进制数据

        Returns:
            str: 图片的详细文字描述
        """
        try:
            # 生成图片数据的哈希值作为缓存键
            import hashlib
            image_hash = hashlib.md5(image_data).hexdigest()
            
            # 检查缓存
            if image_hash in self._image_descriptions:
                logger.debug(f"使用缓存的图片描述")
                return self._image_descriptions[image_hash]
            
            logger.debug("生成图片描述...")
            
            # 使用文本生成API来描述图片
            outline_service = get_outline_service()
            client = outline_service.client
            
            # 构建图片描述提示词，确保生成详细且有助于保持一致性的描述
            prompt = "请详细描述这张图片的内容，包括：\n"
            prompt += "1. 整体构图和布局：画面元素的排列、视角、比例等\n"
            prompt += "2. 主要内容和主题：画面中的人物、物体、场景等\n"
            prompt += "3. 色彩风格和色调：主要颜色、色彩搭配、明暗对比等\n"
            prompt += "4. 光线和阴影：光源方向、光线强度、阴影效果等\n"
            prompt += "5. 细节和纹理：表面质感、图案、材质等\n"
            prompt += "6. 整体氛围和风格：艺术风格、情绪基调、视觉效果等\n"
            prompt += "7. 风格特征：笔触、渲染方式、艺术流派等\n"
            prompt += "\n描述要非常详细、准确，以便作为生成类似风格图片的参考。\n"
            prompt += "请确保描述包含足够的细节，使后续生成的图片能够保持视觉、风格和主题的一致性。"
            
            # 调用文本生成API
            try:
                description = client.generate_text(
                    prompt=prompt,
                    images=[image_data]
                )
                
                # 清理描述文本
                description = description.strip()
                
                # 缓存描述
                self._image_descriptions[image_hash] = description
                
                logger.debug(f"图片描述生成完成，长度: {len(description)} 字符")
                return description
            except Exception as api_error:
                logger.warning(f"文本API描述图片失败: {api_error}")
                # 如果文本API不支持图片输入，返回空字符串
                return ""
            
        except Exception as e:
            logger.warning(f"图片描述生成失败: {e}")
            return ""

    def _supports_reference_images(self) -> bool:
        """
        检查当前使用的图片生成API服务商是否支持上传参考图

        Returns:
            bool: 是否支持上传参考图
        """
        # 暂时返回True，优先尝试上传参考图
        # 实际支持情况将在运行时通过尝试上传来判断
        return True

    def _generate_single_image(
        self,
        page: Dict,
        task_id: str,
        reference_image: Optional[bytes] = None,
        retry_count: int = 0,
        full_outline: str = "",
        user_images: Optional[List[bytes]] = None,
        user_topic: str = "",
        style_id: str = "",
        platform: str = "douyin",
        record_id: Optional[str] = None,
        total_count: Optional[int] = None
    ) -> Tuple[int, bool, Optional[str], Optional[str]]:
        """
        生成单张图片（带自动重试）

        Args:
            page: 页面数据
            task_id: 任务ID
            reference_image: 参考图片（封面图）
            retry_count: 当前重试次数
            full_outline: 完整的大纲文本
            user_images: 用户上传的参考图片列表
            user_topic: 用户原始输入

        Returns:
            (index, success, filename, error_message)
        """
        index = page["index"]
        page_type = page["type"]
        page_content = page["content"]

        def _generate(**kwargs):
            """统一经过限流器，避免批量和重试打爆上游。"""
            with self.rate_limiter.acquire():
                return self.generator.generate_image(**kwargs)

        try:
            logger.debug(f"生成图片 [{index}]: type={page_type}, style={style_id}")

            # 获取风格提示词
            style_prompt = ""
            if style_id in DEFAULT_STYLE_PROMPTS:
                style_info = DEFAULT_STYLE_PROMPTS[style_id]
                style_prompt = style_info.get('defaultPrompt', '')
                logger.debug(f"  使用风格: {style_info.get('name', style_id)}")
            else:
                logger.debug(f"  风格 {style_id} 未找到，使用默认风格")

            # 检查是否支持参考图
            supports_reference = self._supports_reference_images()
            logger.debug(f"  支持参考图: {supports_reference}")

            # 预先生成图片描述，以便在需要时使用
            reference_description = ""
            if reference_image:
                try:
                    reference_description = self._describe_image(reference_image)
                    if reference_description:
                        logger.debug(f"  预生成参考图片描述，长度: {len(reference_description)} 字符")
                    else:
                        logger.debug(f"  图片描述生成失败，将不使用参考图片描述")
                except Exception as e:
                    logger.warning(f"生成图片描述时出错: {e}")
                    reference_description = ""

            # 根据平台设置风格和比例
            platform_style = "小红书"
            platform_style_requirements = "- 小红书爆款图文风格\n- 清新、精致、有设计感\n- 适合年轻人审美\n- 配色温暖或清新"
            aspect_ratio = "3:4"
            
            if platform == "douyin":
                platform_style = "抖音"
                platform_style_requirements = "- 抖音爆款图文风格\n- 活泼、动感、有冲击力\n- 适合广泛用户群体\n- 配色鲜艳、对比强烈"
                aspect_ratio = "9:16"
            elif platform == "xiaohongshu":
                platform_style = "小红书"
                platform_style_requirements = "- 小红书爆款图文风格\n- 清新、精致、有设计感\n- 适合年轻人审美\n- 配色温暖或清新"
                aspect_ratio = "3:4"

            # 根据配置选择模板（短 prompt 或完整 prompt）
            if self.use_short_prompt and self.prompt_template_short:
                # 短 prompt 模式：只包含页面类型和内容
                prompt = self.prompt_template_short.format(
                    page_content=page_content,
                    page_type=page_type
                )
                logger.debug(f"  使用短 prompt 模式 ({len(prompt)} 字符)")
            else:
                # 完整 prompt 模式：包含大纲和用户需求
                prompt = self.prompt_template.format(
                    page_content=page_content,
                    page_type=page_type,
                    full_outline=full_outline,
                    user_topic=user_topic if user_topic else "未提供",
                    platform=platform,
                    platform_style=platform_style,
                    platform_style_requirements=platform_style_requirements,
                    aspect_ratio=aspect_ratio
                )

            # 添加参考图片描述（如果有）
            if reference_description:
                reference_prompt = f"\n\n【参考图片描述】\n{reference_description}\n\n请参考以上图片的风格、构图、色彩、主题和氛围来生成当前页面的图片，确保视觉、风格和主题的一致性。"
                prompt += reference_prompt
                logger.debug(f"  添加参考图片描述后长度: {len(prompt)} 字符")

            # 添加风格提示词
            if style_prompt:
                prompt = f"{style_prompt}\n\n{prompt}"
                logger.debug(f"  添加风格提示词后长度: {len(prompt)} 字符")

            # 根据平台设置图片比例
            aspect_ratio = '3:4'  # 默认比例
            if platform == 'douyin':
                aspect_ratio = '9:16'  # 抖音竖版比例
            elif platform == 'xiaohongshu':
                aspect_ratio = '3:4'  # 小红书竖版比例

            # 优先尝试使用参考图生成图片
            try:
                logger.debug(f"  优先尝试使用参考图生成图片")
                if self.provider_config.get('type') == 'google_genai':
                    logger.debug(f"  使用 Google GenAI 生成器")
                    image_data = _generate(
                        prompt=prompt,
                        aspect_ratio=aspect_ratio,
                        temperature=self.provider_config.get('temperature', 1.0),
                        model=self.provider_config.get('model', 'gemini-3-pro-image-preview'),
                        reference_image=reference_image,
                    )
                elif self.provider_config.get('type') == 'image_api':
                    logger.debug(f"  使用 Image API 生成器")
                    # Image API 支持多张参考图片
                    # 组合参考图片：用户上传的图片 + 封面图
                    reference_images = []
                    if user_images:
                        reference_images.extend(user_images)
                    if reference_image:
                        reference_images.append(reference_image)

                    image_data = _generate(
                        prompt=prompt,
                        aspect_ratio=aspect_ratio,
                        temperature=self.provider_config.get('temperature', 1.0),
                        model=self.provider_config.get('model', 'nano-banana-2'),
                        reference_images=reference_images if reference_images else None,
                    )
                else:
                    logger.debug(f"  使用 OpenAI 兼容生成器")
                    # 对于 OpenAI 兼容生成器，也尝试传递参考图片
                    # 实际是否支持将由生成器内部处理
                    # OpenAI 兼容生成器使用 size 参数而不是 aspect_ratio
                    size = self.provider_config.get('default_size', '1024x1024')
                    if platform == 'douyin':
                        size = '768x1024'  # 近似 9:16
                    elif platform == 'xiaohongshu':
                        size = '1024x1024'  # 近似 3:4
                    
                    image_data = _generate(
                        prompt=prompt,
                        size=size,
                        model=self.provider_config.get('model'),
                        quality=self.provider_config.get('quality', 'standard'),
                        reference_image=reference_image,
                    )
            except Exception as e:
                error_msg = str(e)
                logger.error(f"  上传参考图生成失败: {error_msg}")
                
                # 检查错误是否与参考图片有关
                reference_related_errors = ['reference', 'upload', 'image', '不支持', 'unsupported', 'invalid', 'error']
                is_reference_error = any(keyword in error_msg.lower() for keyword in reference_related_errors)
                
                if is_reference_error or reference_image:
                    # 如果是参考图片相关错误或有参考图片，尝试使用图片描述生成
                    logger.debug(f"  尝试使用图片描述生成图片")
                    try:
                        # 使用预生成的图片描述
                        if reference_description:
                            logger.debug(f"  使用预生成的参考图片描述，长度: {len(reference_description)} 字符")
                            # 添加参考图片描述到提示词
                            reference_prompt = f"\n\n【参考图片描述】\n{reference_description}\n\n请参考以上图片的风格、构图、色彩、主题和氛围来生成当前页面的图片，确保视觉、风格和主题的一致性。"
                            prompt_with_description = f"{style_prompt}\n\n{prompt}{reference_prompt}"
                        else:
                            logger.debug(f"  图片描述生成失败，使用原始提示词")
                            prompt_with_description = f"{style_prompt}\n\n{prompt}"
                        
                        # 不使用参考图片，使用描述文本生成
                        if self.provider_config.get('type') == 'google_genai':
                            image_data = _generate(
                                prompt=prompt_with_description,
                                aspect_ratio=aspect_ratio,
                                temperature=self.provider_config.get('temperature', 1.0),
                                model=self.provider_config.get('model', 'gemini-3-pro-image-preview'),
                                reference_image=None,  # 不使用参考图片
                            )
                        elif self.provider_config.get('type') == 'image_api':
                            image_data = _generate(
                                prompt=prompt_with_description,
                                aspect_ratio=aspect_ratio,
                                temperature=self.provider_config.get('temperature', 1.0),
                                model=self.provider_config.get('model', 'nano-banana-2'),
                                reference_images=None,  # 不使用参考图片
                            )
                        else:
                            # OpenAI 兼容生成器使用 size 参数
                            size = self.provider_config.get('default_size', '1024x1024')
                            if platform == 'douyin':
                                size = '768x1024'  # 近似 9:16
                            elif platform == 'xiaohongshu':
                                size = '1024x1024'  # 近似 3:4
                            
                            image_data = _generate(
                                prompt=prompt_with_description,
                                size=size,
                                model=self.provider_config.get('model'),
                                quality=self.provider_config.get('quality', 'standard'),
                            )
                    except Exception as e2:
                        logger.error(f"  使用图片描述生成也失败: {e2}")
                        # 最后尝试不使用任何参考信息生成
                        logger.debug(f"  尝试不使用任何参考信息生成图片")
                        if self.provider_config.get('type') == 'google_genai':
                            image_data = _generate(
                                prompt=prompt,
                                aspect_ratio=aspect_ratio,
                                temperature=self.provider_config.get('temperature', 1.0),
                                model=self.provider_config.get('model', 'gemini-3-pro-image-preview'),
                                reference_image=None,
                            )
                        elif self.provider_config.get('type') == 'image_api':
                            image_data = _generate(
                                prompt=prompt,
                                aspect_ratio=aspect_ratio,
                                temperature=self.provider_config.get('temperature', 1.0),
                                model=self.provider_config.get('model', 'nano-banana-2'),
                                reference_images=None,
                            )
                        else:
                            # OpenAI 兼容生成器使用 size 参数
                            size = self.provider_config.get('default_size', '1024x1024')
                            if platform == 'douyin':
                                size = '768x1024'  # 近似 9:16
                            elif platform == 'xiaohongshu':
                                size = '1024x1024'  # 近似 3:4
                            
                            image_data = _generate(
                                prompt=prompt,
                                size=size,
                                model=self.provider_config.get('model'),
                                quality=self.provider_config.get('quality', 'standard'),
                            )
                else:
                    # 其他错误，直接尝试不使用参考图片生成
                    logger.debug(f"  尝试不使用参考图片再次生成")
                    if self.provider_config.get('type') == 'google_genai':
                        image_data = _generate(
                            prompt=prompt,
                            aspect_ratio=aspect_ratio,
                            temperature=self.provider_config.get('temperature', 1.0),
                            model=self.provider_config.get('model', 'gemini-3-pro-image-preview'),
                            reference_image=None,
                        )
                    elif self.provider_config.get('type') == 'image_api':
                        image_data = _generate(
                            prompt=prompt,
                            aspect_ratio=aspect_ratio,
                            temperature=self.provider_config.get('temperature', 1.0),
                            model=self.provider_config.get('model', 'nano-banana-2'),
                            reference_images=None,
                        )
                    else:
                        # OpenAI 兼容生成器使用 size 参数
                        size = self.provider_config.get('default_size', '1024x1024')
                        if platform == 'douyin':
                            size = '768x1024'  # 近似 9:16
                        elif platform == 'xiaohongshu':
                            size = '1024x1024'  # 近似 3:4
                        
                        image_data = _generate(
                            prompt=prompt,
                            size=size,
                            model=self.provider_config.get('model'),
                            quality=self.provider_config.get('quality', 'standard'),
                        )

            # 保存图片（使用当前任务目录）
            filename = f"{index}.png"
            self._save_image(image_data, filename, self.current_task_dir)
            logger.info(f"✅ 图片 [{index}] 生成成功: {filename}")

            if record_id:
                self.history_service.merge_generated_image(
                    record_id,
                    task_id,
                    index,
                    filename,
                    total_count=total_count,
                )

            # VideoClaw 计费埋点：每张成功图片记一次（线程内通过 copy_context 拿到 scope）
            try:
                from core.cost_tracker import record_image

                record_image(self.provider_config.get('model') or 'unknown', 1, detail="image_text")
            except Exception as cost_exc:  # 计费失败不能影响出图
                logger.warning(f"图片计费埋点失败: {cost_exc}")

            return (index, True, filename, None)

        except Exception as e:
            error_msg = str(e)
            logger.error(f"❌ 图片 [{index}] 生成失败: {error_msg[:200]}")
            return (index, False, None, error_msg)

    def generate_images(
        self,
        pages: list,
        task_id: str = None,
        full_outline: str = "",
        user_images: Optional[List[bytes]] = None,
        user_topic: str = "",
        style_id: str = "",
        platform: str = "douyin",
        record_id: Optional[str] = None,
        force: bool = False
    ) -> Generator[Dict[str, Any], None, None]:
        """
        生成图片（生成器，支持 SSE 流式返回）
        优化版本：先生成封面，然后并发生成其他页面

        Args:
            pages: 页面列表
            task_id: 任务 ID（可选）
            full_outline: 完整的大纲文本（用于保持风格一致）
            user_images: 用户上传的参考图片列表（可选）
            user_topic: 用户原始输入（用于保持意图一致）

        Yields:
            进度事件字典
        """
        if record_id and not force:
            cached_events = self.get_cached_generation_events(record_id, pages)
            if cached_events:
                for event in cached_events:
                    yield event
                return

        if task_id is None and record_id:
            record = self.history_service.get_record(record_id, sync_images=True)
            task_id = record.get("images", {}).get("task_id") if record else None

        if task_id is None:
            task_id = f"task_{uuid.uuid4().hex[:8]}"

        logger.info(f"开始图片生成任务: task_id={task_id}, pages={len(pages)}")

        # 创建任务专属目录
        self.current_task_dir = os.path.join(self.history_root_dir, task_id)
        os.makedirs(self.current_task_dir, exist_ok=True)
        logger.debug(f"任务目录: {self.current_task_dir}")

        total = len(pages)
        generated_images = [""] * total
        failed_pages = []
        cover_image_data = None

        # 压缩用户上传的参考图到200KB以内（减少内存和传输开销）
        compressed_user_images = None
        if user_images:
            compressed_user_images = [compress_image(img, max_size_kb=200) for img in user_images]

        # 初始化任务状态
        self._task_states[task_id] = {
            "pages": pages,
            "generated": {},
            "failed": {},
            "cover_image": None,
            "full_outline": full_outline,
            "user_images": compressed_user_images,
            "user_topic": user_topic,
            "style_id": style_id,
            "platform": platform
        }

        # ==================== 第一阶段：生成封面 ====================
        cover_page = None
        other_pages = []

        for page in pages:
            if page["type"] == "cover":
                cover_page = page
            else:
                other_pages.append(page)

        # 如果没有封面，使用第一页作为封面
        if cover_page is None and len(pages) > 0:
            cover_page = pages[0]
            other_pages = pages[1:]

        if cover_page:
            # 发送封面生成进度
            yield {
                "event": "progress",
                "data": {
                    "index": cover_page["index"],
                    "status": "generating",
                    "message": "正在生成封面...",
                    "current": 1,
                    "total": total,
                    "phase": "cover"
                }
            }

            # 生成封面（使用用户上传的图片作为参考）
            index, success, filename, error = self._generate_single_image(
                cover_page, task_id, reference_image=None, full_outline=full_outline,
                user_images=compressed_user_images, user_topic=user_topic, style_id=style_id,
                platform=platform, record_id=record_id, total_count=total
            )

            if success:
                self._remember_generated(generated_images, index, filename, total)
                self._task_states[task_id]["generated"][index] = filename

                # 读取封面图片作为参考，并立即压缩到200KB以内
                cover_path = os.path.join(self.current_task_dir, filename)
                with open(cover_path, "rb") as f:
                    cover_image_data = f.read()

                # 压缩封面图（减少内存占用和后续传输开销）
                cover_image_data = compress_image(cover_image_data, max_size_kb=200)
                self._task_states[task_id]["cover_image"] = cover_image_data

                yield {
                    "event": "complete",
                    "data": {
                        "index": index,
                        "status": "done",
                        "image_url": f"{IMAGE_URL_PREFIX}/{task_id}/{filename}",
                        "phase": "cover"
                    }
                }
            else:
                failed_pages.append(cover_page)
                self._task_states[task_id]["failed"][index] = error

                yield {
                    "event": "error",
                    "data": {
                        "index": index,
                        "status": "error",
                        "message": error,
                        "retryable": True,
                        "phase": "cover"
                    }
                }

        # ==================== 第二阶段：生成其他页面 ====================
        if other_pages:
            high_concurrency = self.worker_count > 1

            if high_concurrency:
                # 高并发模式：并行生成
                yield {
                    "event": "progress",
                    "data": {
                        "status": "batch_start",
                        "message": f"开始并发生成 {len(other_pages)} 页内容...",
                        "current": self._count_generated(generated_images),
                        "total": total,
                        "phase": "content"
                    }
                }

                # 使用线程池并发生成
                executor = ThreadPoolExecutor(max_workers=self.worker_count)
                try:
                    # 提交所有任务
                    future_to_page = {
                        executor.submit(
                            self._generate_single_image_in_context,
                            page,
                            task_id,
                            cover_image_data,  # 使用封面作为参考
                            0,  # retry_count
                            full_outline,  # 传入完整大纲
                            compressed_user_images,  # 用户上传的参考图片（已压缩）
                            user_topic,  # 用户原始输入
                            style_id,  # 风格ID
                            platform,  # 平台
                            record_id,
                            total
                        ): page
                        for page in other_pages
                    }

                    # 发送每个页面的进度
                    for page in other_pages:
                        yield {
                            "event": "progress",
                            "data": {
                                "index": page["index"],
                                "status": "generating",
                                "current": self._count_generated(generated_images) + 1,
                                "total": total,
                                "phase": "content"
                            }
                        }

                    # 收集结果
                    for future in as_completed(future_to_page):
                        if is_cancelled(task_id):
                            for pending in future_to_page:
                                pending.cancel()
                            break
                        page = future_to_page[future]
                        try:
                            index, success, filename, error = future.result()

                            if success:
                                self._remember_generated(generated_images, index, filename, total)
                                self._task_states[task_id]["generated"][index] = filename

                                yield {
                                    "event": "complete",
                                    "data": {
                                        "index": index,
                                        "status": "done",
                                        "image_url": f"{IMAGE_URL_PREFIX}/{task_id}/{filename}",
                                        "phase": "content"
                                    }
                                }
                            else:
                                failed_pages.append(page)
                                self._task_states[task_id]["failed"][index] = error

                                yield {
                                    "event": "error",
                                    "data": {
                                        "index": index,
                                        "status": "error",
                                        "message": error,
                                        "retryable": True,
                                        "phase": "content"
                                    }
                                }

                        except Exception as e:
                            failed_pages.append(page)
                            error_msg = str(e)
                            self._task_states[task_id]["failed"][page["index"]] = error_msg

                            yield {
                                "event": "error",
                                "data": {
                                    "index": page["index"],
                                    "status": "error",
                                    "message": error_msg,
                                    "retryable": True,
                                    "phase": "content"
                                }
                            }
                finally:
                    executor.shutdown(wait=False, cancel_futures=True)
            else:
                # 顺序模式：逐个生成
                yield {
                    "event": "progress",
                    "data": {
                        "status": "batch_start",
                        "message": f"开始顺序生成 {len(other_pages)} 页内容...",
                        "current": self._count_generated(generated_images),
                        "total": total,
                        "phase": "content"
                    }
                }

                for page in other_pages:
                    if is_cancelled(task_id):
                        break
                    # 发送生成进度
                    yield {
                        "event": "progress",
                        "data": {
                            "index": page["index"],
                            "status": "generating",
                            "current": self._count_generated(generated_images) + 1,
                            "total": total,
                            "phase": "content"
                        }
                    }

                    # 生成单张图片
                    index, success, filename, error = self._generate_single_image(
                        page,
                        task_id,
                        cover_image_data,
                        0,
                        full_outline,
                        compressed_user_images,
                        user_topic,
                        style_id,
                        platform,
                        record_id,
                        total
                    )

                    if success:
                        self._remember_generated(generated_images, index, filename, total)
                        self._task_states[task_id]["generated"][index] = filename

                        yield {
                            "event": "complete",
                            "data": {
                                "index": index,
                                "status": "done",
                                "image_url": f"{IMAGE_URL_PREFIX}/{task_id}/{filename}",
                                "phase": "content"
                            }
                        }
                    else:
                        failed_pages.append(page)
                        self._task_states[task_id]["failed"][index] = error

                        yield {
                            "event": "error",
                            "data": {
                                "index": index,
                                "status": "error",
                                "message": error,
                                "retryable": True,
                                "phase": "content"
                            }
                        }

        # ==================== 完成 ====================
        cancelled = is_cancelled(task_id)
        clear_cancel(task_id)
        yield {
            "event": "finish",
            "data": {
                "success": len(failed_pages) == 0 and not cancelled,
                "cancelled": cancelled,
                "task_id": task_id,
                "images": generated_images,
                "total": total,
                "completed": self._count_generated(generated_images),
                "failed": len(failed_pages),
                "failed_indices": [p["index"] for p in failed_pages]
            }
        }

    def get_cached_generation_events(self, record_id: str, pages: list) -> List[Dict[str, Any]]:
        record = self.history_service.get_record(record_id, sync_images=True)
        if not record:
            return []

        images = record.get("images") or {}
        task_id = images.get("task_id")
        generated = images.get("generated") or []
        if not task_id or not HistoryImageMerger.has_images(generated):
            return []

        total = len(pages)
        completed = 0
        failed_indices = []
        events: List[Dict[str, Any]] = []

        for page in pages:
            index = page.get("index")
            filename = generated[index] if isinstance(index, int) and index < len(generated) else ""
            if filename:
                completed += 1
                events.append({
                    "event": "complete",
                    "data": {
                        "index": index,
                        "status": "done",
                        "image_url": f"{IMAGE_URL_PREFIX}/{task_id}/{filename}",
                        "phase": "cached",
                        "cached": True,
                    }
                })
            else:
                failed_indices.append(index)
                events.append({
                    "event": "error",
                    "data": {
                        "index": index,
                        "status": "error",
                        "message": "历史记录中缺少该页图片，可手动补全",
                        "retryable": True,
                        "phase": "cached",
                        "cached": True,
                    }
                })

        events.append({
            "event": "finish",
            "data": {
                "success": len(failed_indices) == 0,
                "task_id": task_id,
                "images": generated,
                "total": total,
                "completed": completed,
                "failed": len(failed_indices),
                "failed_indices": failed_indices,
                "cached": True,
            }
        })
        return events

    def retry_single_image(
        self,
        task_id: str,
        page: Dict,
        use_reference: bool = True,
        full_outline: str = "",
        user_topic: str = "",
        record_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        重试生成单张图片

        Args:
            task_id: 任务ID
            page: 页面数据
            use_reference: 是否使用封面作为参考
            full_outline: 完整大纲文本（从前端传入）
            user_topic: 用户原始输入（从前端传入）

        Returns:
            生成结果
        """
        self.current_task_dir = os.path.join(self.history_root_dir, task_id)
        os.makedirs(self.current_task_dir, exist_ok=True)

        reference_image = None
        user_images = None
        style_id = ""
        platform = "douyin"

        # 首先尝试从任务状态中获取上下文
        if task_id in self._task_states:
            task_state = self._task_states[task_id]
            if use_reference:
                reference_image = task_state.get("cover_image")
            # 如果没有传入上下文，则使用任务状态中的
            if not full_outline:
                full_outline = task_state.get("full_outline", "")
            if not user_topic:
                user_topic = task_state.get("user_topic", "")
            user_images = task_state.get("user_images")
            style_id = task_state.get("style_id", "")
            platform = task_state.get("platform", "douyin")

        # 如果任务状态中没有封面图，尝试从文件系统加载
        if use_reference and reference_image is None:
            cover_path = os.path.join(self.current_task_dir, "0.png")
            if os.path.exists(cover_path):
                with open(cover_path, "rb") as f:
                    cover_data = f.read()
                # 压缩封面图到 200KB
                reference_image = compress_image(cover_data, max_size_kb=200)

        index, success, filename, error = self._generate_single_image(
            page,
            task_id,
            reference_image,
            0,
            full_outline,
            user_images,
            user_topic,
            style_id=style_id,
            platform=platform,
            record_id=record_id,
            total_count=len(self._task_states.get(task_id, {}).get("pages", [])) or None
        )

        if success:
            if task_id in self._task_states:
                self._task_states[task_id]["generated"][index] = filename
                if index in self._task_states[task_id]["failed"]:
                    del self._task_states[task_id]["failed"][index]

            return {
                "success": True,
                "index": index,
                "image_url": f"{IMAGE_URL_PREFIX}/{task_id}/{filename}"
            }
        else:
            return {
                "success": False,
                "index": index,
                "error": error,
                "retryable": True
            }

    def retry_failed_images(
        self,
        task_id: str,
        pages: List[Dict],
        record_id: Optional[str] = None
    ) -> Generator[Dict[str, Any], None, None]:
        """
        批量重试失败的图片

        Args:
            task_id: 任务ID
            pages: 需要重试的页面列表

        Yields:
            进度事件
        """
        self.current_task_dir = os.path.join(self.history_root_dir, task_id)
        os.makedirs(self.current_task_dir, exist_ok=True)

        # 获取参考图和上下文
        reference_image = None
        user_images = None
        user_topic = ""
        style_id = ""
        platform = "douyin"
        full_outline = ""
        if task_id in self._task_states:
            task_state = self._task_states[task_id]
            reference_image = task_state.get("cover_image")
            user_images = task_state.get("user_images")
            user_topic = task_state.get("user_topic", "")
            style_id = task_state.get("style_id", "")
            platform = task_state.get("platform", "douyin")
            full_outline = task_state.get("full_outline", "")

        if reference_image is None:
            cover_path = os.path.join(self.history_root_dir, task_id, "0.png")
            if os.path.exists(cover_path):
                with open(cover_path, "rb") as f:
                    reference_image = compress_image(f.read(), max_size_kb=200)

        total = len(pages)
        success_count = 0
        failed_count = 0

        yield {
            "event": "retry_start",
            "data": {
                "total": total,
                "message": f"开始重试 {total} 张失败的图片"
            }
        }

        total_count = len(self._task_states.get(task_id, {}).get("pages", [])) or None
        if record_id:
            record = self.history_service.get_record(record_id)
            if record:
                total_count = total_count or len(record.get("outline", {}).get("pages", []))

        def handle_result(page: Dict, result: Tuple[int, bool, Optional[str], Optional[str]]):
            nonlocal success_count, failed_count
            index, success, filename, error = result
            if success:
                success_count += 1
                if task_id in self._task_states:
                    self._task_states[task_id]["generated"][index] = filename
                    if index in self._task_states[task_id]["failed"]:
                        del self._task_states[task_id]["failed"][index]
                return {
                    "event": "complete",
                    "data": {
                        "index": index,
                        "status": "done",
                        "image_url": f"{IMAGE_URL_PREFIX}/{task_id}/{filename}"
                    }
                }

            failed_count += 1
            return {
                "event": "error",
                "data": {
                    "index": index,
                    "status": "error",
                    "message": error,
                    "retryable": True
                }
            }

        if self.worker_count > 1:
            with ThreadPoolExecutor(max_workers=self.worker_count) as executor:
                future_to_page = {
                    executor.submit(
                        self._generate_single_image_in_context,
                        page,
                        task_id,
                        reference_image,
                        0,
                        full_outline,
                        user_images,
                        user_topic,
                        style_id,
                        platform,
                        record_id,
                        total_count
                    ): page
                    for page in pages
                }

                for future in as_completed(future_to_page):
                    if is_cancelled(task_id):
                        for pending in future_to_page:
                            pending.cancel()
                        break
                    page = future_to_page[future]
                    try:
                        yield handle_result(page, future.result())
                    except Exception as e:
                        failed_count += 1
                        yield {
                            "event": "error",
                            "data": {
                                "index": page["index"],
                                "status": "error",
                                "message": str(e),
                                "retryable": True
                            }
                        }
        else:
            for page in pages:
                if is_cancelled(task_id):
                    break
                result = self._generate_single_image(
                    page,
                    task_id,
                    reference_image,
                    0,
                    full_outline,
                    user_images,
                    user_topic,
                    style_id,
                    platform,
                    record_id,
                    total_count
                )
                yield handle_result(page, result)

        cancelled = is_cancelled(task_id)
        clear_cancel(task_id)
        yield {
            "event": "retry_finish",
            "data": {
                "success": failed_count == 0 and not cancelled,
                "cancelled": cancelled,
                "total": total,
                "completed": success_count,
                "failed": failed_count
            }
        }

    def regenerate_image(
        self,
        task_id: str,
        page: Dict,
        use_reference: bool = True,
        full_outline: str = "",
        user_topic: str = "",
        record_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        重新生成图片（用户手动触发，即使成功的也可以重新生成）

        Args:
            task_id: 任务ID
            page: 页面数据
            use_reference: 是否使用封面作为参考
            full_outline: 完整大纲文本
            user_topic: 用户原始输入
            record_id: 历史记录ID

        Returns:
            生成结果
        """
        return self.retry_single_image(
            task_id, page, use_reference,
            full_outline=full_outline,
            user_topic=user_topic,
            record_id=record_id
        )

    def get_image_path(self, task_id: str, filename: str) -> str:
        """
        获取图片完整路径

        Args:
            task_id: 任务ID
            filename: 文件名

        Returns:
            完整路径
        """
        task_dir = os.path.join(self.history_root_dir, task_id)
        return os.path.join(task_dir, filename)

    def get_task_state(self, task_id: str) -> Optional[Dict]:
        """获取任务状态"""
        return self._task_states.get(task_id)

    def cleanup_task(self, task_id: str):
        """清理任务状态（释放内存）"""
        if task_id in self._task_states:
            del self._task_states[task_id]


# 全局服务实例（同时记录配置指纹，config.yaml 变更后自动重建）
_service_instance = None
_service_signature = None


def _config_signature() -> str:
    """服务商配置指纹：忽略 api_key 明文，只关心会影响行为的字段。"""
    cfg = build_image_config()
    stable = {k: v for k, v in cfg.items() if k != "api_key"}
    stable["has_key"] = bool(cfg.get("api_key"))
    return repr(sorted(stable.items(), key=lambda item: item[0]))


def get_image_service() -> ImageService:
    """获取全局图片生成服务实例。

    VideoClaw 适配：配置来自 backend/config.yaml，用户可能在运行期修改，
    因此这里用配置指纹判断是否需要重建实例；实例本身保持单例，
    以便 retry / retry-failed / regenerate 能复用 _task_states 中的任务状态。
    """
    global _service_instance, _service_signature
    signature = _config_signature()
    if _service_instance is None or signature != _service_signature:
        _service_instance = ImageService()
        _service_signature = signature
    return _service_instance

def reset_image_service():
    """重置全局服务实例（配置更新后调用）"""
    global _service_instance, _service_signature
    _service_instance = None
    _service_signature = None
