import os
import sys

models_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.dirname(models_dir)
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import re
import time
import uuid
import logging
from typing import List, Optional
from config import Config

try:
    from core.cost_tracker import record_image
except Exception:  # pragma: no cover
    def record_image(*args, **kwargs):
        return None

try:
    from models.image_dashscope import DashScopeClient
    from models.image_seedream import SeedreamClient
    from models.image_gpt import ImageGPT
    from models.image_minimax import MiniMaxImageClient
    from models.image_hunyuan import HunyuanImageClient
    from models.image_processor import ImageProcessor
except ImportError:
    from .image_dashscope import DashScopeClient
    from .image_seedream import SeedreamClient
    from .image_gpt import ImageGPT
    from .image_minimax import MiniMaxImageClient
    from .image_hunyuan import HunyuanImageClient
    from .image_processor import ImageProcessor

try:
    from models.image_doubao_free import DoubaoFreeImageClient
except ImportError:  # pragma: no cover - 豆包免费版（本机逆向服务）客户端
    from .image_doubao_free import DoubaoFreeImageClient

logger = logging.getLogger(__name__)


class ImageClient:
    def __init__(self,
                 dashscope_api_key: Optional[str] = None,
                 dashscope_base_url: Optional[str] = None,
                 gpt_api_key: Optional[str] = None,
                 gpt_base_url: Optional[str] = None,
                 proxy: Optional[str] = None,
                 ark_api_key: Optional[str] = None,
                 ark_base_url: Optional[str] = None):
        """
        Unified Image Generation Client
        Routes requests to DashScope, Seedream, or GPT based on model name.
        """
        self._dashscope_api_key = dashscope_api_key
        self._dashscope_base_url = dashscope_base_url
        self._ark_api_key = ark_api_key
        self._ark_base_url = ark_base_url
        self._gpt_api_key = gpt_api_key
        self._gpt_base_url = gpt_base_url
        self._proxy = Config.provider_proxy("openai") if proxy is None else proxy

        self._dashscope_client = None
        self._seedream_client = None
        self._gpt_client = None

        # Initialize Image Processor for downloads
        self.image_processor = ImageProcessor()

        # Default save directory
        self.base_save_dir = os.path.join(Config.CODE_DIR, "result", "image_client")

    @property
    def dashscope_client(self):
        if self._dashscope_client is None:
            self._dashscope_client = DashScopeClient(
                api_key=self._dashscope_api_key,
                base_url=self._dashscope_base_url,
            )
        return self._dashscope_client

    @property
    def seedream_client(self):
        if self._seedream_client is None:
            self._seedream_client = SeedreamClient(
                api_key=self._ark_api_key,
                base_url=self._ark_base_url,
            )
        return self._seedream_client

    @property
    def gpt_client(self):
        if self._gpt_client is None:
            self._gpt_client = ImageGPT(
                api_key=self._gpt_api_key,
                base_url=self._gpt_base_url,
                proxy=self._proxy,
            )
        return self._gpt_client

    def generate_image(self,
                       prompt: str,
                       image_paths: Optional[List[str]] = None,
                       model: str = "wan2.7-image",
                       save_dir: Optional[str] = None,
                       session_id: Optional[str] = None,
                       video_ratio: Optional[str] = "16:9",
                       resolution: Optional[str] = "2K") -> List[str]:
        """
        Generate images based on prompt and optional reference images.

        Args:
            prompt: Text prompt for generation.
            image_paths: List of local file paths or URLs for reference images.
            model: Model name to determine which provider to use.
            save_dir: Custom directory to save downloaded images.
            session_id: Session ID for organizing saved files.
            video_ratio: Aspect ratio of the video, e.g., "16:9", "9:16", "4:3", "3:4", "1:1".
            resolution: Resolution string, e.g., "720P", "1080P", "2K", "4K",
                or an exact media-slot size such as "1024*1024".

        Returns:
            List of absolute file paths of the generated images.
        """
        # Determine size from video_ratio and resolution
        size_map = {
            "16:9": {
                "720P": "1280*720",
                "1080P": "1920*1080",
                "2K": "2560*1440",
                "4K": "3840*2160"
            },
            "9:16": {
                "720P": "720*1280",
                "1080P": "1080*1920",
                "2K": "1440*2560",
                "4K": "2160*3840"
            },
            "4:3": {
                "720P": "960*720",
                "1080P": "1440*1080",
                "2K": "2560*1920",
                "4K": "3840*2880"
            },
            "3:4": {
                "720P": "720*960",
                "1080P": "1080*1440",
                "2K": "1920*2560",
                "4K": "2880*3840"
            },
            "1:1": {
                "720P": "720*720",
                "1080P": "1080*1080",
                "2K": "2560*2560",
                "4K": "3840*3840"
            }
        }
        
        custom_size = None
        if isinstance(resolution, str) and re.match(r"^\d+[x*]\d+$", resolution):
            custom_size = resolution.replace("x", "*")

        # Default fallback if ratio or resolution is not found
        size = custom_size or size_map.get(video_ratio, size_map["16:9"]).get(resolution, "1920*1080")

        if not model:
            model = "wan2.7-image"
        model = Config.resolve_model(model, "image")  # Default model

        if Config.PRINT_MODEL_INPUT:
            lines = [
                "---- IMAGE GENERATION REQUEST ----",
                f"Prompt: {prompt}",
            ]
            if image_paths:
                lines.append(f"Refs: {len(image_paths)}")
                for p in image_paths:
                    lines.append(" - [Base64图片]" if str(p).startswith("data:") else f" - {p}")
            lines.extend([
                f"Model: {model}",
                f"Video Ratio: {video_ratio}",
                f"Resolution: {resolution}",
                f"Final Size: {size}",
            ])
            if session_id:
                lines.append(f"Session ID: {session_id}")
            lines.append("-" * 30)
            logger.info("\n%s", "\n".join(lines))
            
        # Determine backend provider: custom model config first, then model name
        route = Config.get_model_route(model, "image")
        if route:
            provider = route["provider"]
            if provider == "ark":
                image_client = SeedreamClient(api_key=route["api_key"], base_url=route["base_url"])
            elif provider in ("openai", "openai_compatible"):
                image_client = ImageGPT(
                    api_key=route["api_key"],
                    base_url=route["base_url"],
                    proxy=route["proxy"] or None,
                )
            elif provider == "zhipu":
                # 智谱图片接口兼容 OpenAI Images API，但不接收 quality / 参考图
                image_client = ImageGPT(
                    api_key=route["api_key"],
                    base_url=route["base_url"],
                    proxy=route["proxy"] or None,
                )
            elif provider == "minimax":
                image_client = MiniMaxImageClient(
                    api_key=route["api_key"],
                    base_url=route["base_url"],
                    proxy=route["proxy"] or None,
                )
            elif provider == "hunyuan":
                image_client = HunyuanImageClient(
                    api_key=route["api_key"],
                    base_url=route["base_url"],
                    proxy=route["proxy"] or None,
                )
            elif provider == "doubao_free":
                # 豆包免费版：本机逆向服务，图片直链已在服务端换成无水印原图
                image_client = DoubaoFreeImageClient(timeout=int(route.get("request_timeout") or 300))
            elif provider == "dashscope":
                image_client = DashScopeClient(api_key=route["api_key"], base_url=route["base_url"])
            elif provider == "stepfun":
                raise ValueError("阶跃星辰 StepFun 图像生成 API 已下线，暂不支持生图")
            else:
                raise ValueError(f"Custom image model '{model}' uses unsupported provider: {provider}")
        else:
            model_lower = model.lower()
            if "seedream" in model_lower:
                provider = "ark"
                image_client = self.seedream_client
            elif "sora" in model_lower or "gpt" in model_lower:
                provider = "openai"
                image_client = self.gpt_client
            elif model_lower.startswith(("glm", "cogview")):
                provider = "zhipu"
                image_client = ImageGPT(
                    api_key=Config.ZHIPU_API_KEY,
                    base_url=Config.ZHIPU_BASE_URL,
                    proxy=Config.provider_proxy("zhipu") or None,
                )
            elif model_lower.startswith("minimax") or "image-01" in model_lower:
                provider = "minimax"
                image_client = MiniMaxImageClient(
                    api_key=Config.MINIMAX_API_KEY,
                    base_url=Config.MINIMAX_BASE_URL,
                    proxy=Config.provider_proxy("minimax") or None,
                )
            elif model_lower.startswith(("hunyuan", "hy-image")):
                provider = "hunyuan"
                image_client = HunyuanImageClient(
                    api_key=Config.HUNYUAN_API_KEY,
                    base_url=Config.HUNYUAN_BASE_URL,
                    proxy=Config.provider_proxy("hunyuan") or None,
                )
            elif model_lower.startswith("step"):
                raise ValueError("阶跃星辰 StepFun 图像生成 API 已下线，暂不支持生图")
            else:
                provider = "dashscope"
                image_client = self.dashscope_client

        is_seedream = provider == "ark"
        is_sora = provider == "openai"
        is_zhipu = provider == "zhipu"
        is_minimax = provider == "minimax"
        is_hunyuan = provider == "hunyuan"
        is_doubao_free = provider == "doubao_free"
        
        # Prepare save directory
        if not save_dir:
            if session_id:
                save_dir = os.path.join(self.base_save_dir, session_id)
            else:
                save_dir = self.base_save_dir
        os.makedirs(save_dir, exist_ok=True)
        
        generated_local_paths = []
        provider_errors = []

        if is_seedream:
            # --- Seedream Logic ---
            try:
                logger.info("ImageClient routed to Seedream: model=%s", model)

                paths = image_client.generate_image(
                    prompt=prompt,
                    model=model,
                    session_id=session_id or "default",
                    size=size or "2048*2048",
                    image_paths=image_paths
                )

                if paths:
                    generated_local_paths.extend(paths)
                else:
                    provider_errors.append("Seedream returned no images")

            except Exception as e:
                logger.exception("Seedream generation failed: %s", e)
                provider_errors.append(f"Seedream: {e}")

        elif is_sora:
            # --- GPT/Sora Logic ---
            try:
                logger.info("ImageClient routed to GPT/Sora: model=%s", model)
                if image_paths:
                    logger.warning("GPT image model reference images are passed via extra_body; support depends on provider.")
                
                # OpenAI uses 'x' separator, e.g. 1024x1024
                # Attempt to map size if needed or just replace '*'
                gpt_size = size.replace('*', 'x') if size else "1024x1024"

                path = image_client.generate_image(
                    prompt=prompt,
                    size=gpt_size,
                    model=model,
                    save_dir=save_dir,
                    image_urls=image_paths,
                )
                
                if path and os.path.exists(path):
                    generated_local_paths.append(path)
                else:
                    logger.error("GPT/Sora returned invalid path or download failed: %s", path)
                    provider_errors.append(f"GPT/Sora returned invalid path or download failed: {path}")

            except Exception as e:
                logger.exception("GPT/Sora generation failed: %s", e)
                provider_errors.append(f"GPT/Sora: {e}")

        elif is_zhipu:
            # --- 智谱 GLM / CogView 文生图（不支持参考图与 quality） ---
            try:
                logger.info("ImageClient routed to Zhipu: model=%s", model)
                if image_paths:
                    logger.warning("智谱图片接口不支持参考图，已忽略参考图改为文生图。")
                gpt_size = size.replace('*', 'x') if size else "1024x1024"
                path = image_client.generate_image(
                    prompt=prompt,
                    size=gpt_size,
                    quality=None,
                    model=model,
                    save_dir=save_dir,
                )
                if path and os.path.exists(path):
                    generated_local_paths.append(path)
                else:
                    provider_errors.append(f"Zhipu returned invalid path: {path}")
            except Exception as e:
                logger.exception("Zhipu generation failed: %s", e)
                provider_errors.append(f"Zhipu: {e}")

        elif is_minimax:
            # --- MiniMax 图片生成 ---
            try:
                logger.info("ImageClient routed to MiniMax: model=%s", model)
                paths = image_client.generate_image(
                    prompt=prompt,
                    model=model,
                    aspect_ratio=video_ratio or "16:9",
                    save_dir=save_dir,
                    image_paths=image_paths,
                )
                generated_local_paths.extend(paths or [])
                if not paths:
                    provider_errors.append("MiniMax returned no images")
            except Exception as e:
                logger.exception("MiniMax generation failed: %s", e)
                provider_errors.append(f"MiniMax: {e}")

        elif is_hunyuan:
            # --- 腾讯混元图片生成 ---
            try:
                logger.info("ImageClient routed to Hunyuan: model=%s", model)
                paths = image_client.generate_image(
                    prompt=prompt,
                    model=model,
                    size=size,
                    save_dir=save_dir,
                    image_paths=image_paths,
                )
                generated_local_paths.extend(paths or [])
                if not paths:
                    provider_errors.append("Hunyuan returned no images")
            except Exception as e:
                logger.exception("Hunyuan generation failed: %s", e)
                provider_errors.append(f"Hunyuan: {e}")

        elif is_doubao_free:
            # --- 豆包免费版（本机逆向服务，服务端已替换为无水印原图） ---
            try:
                logger.info("ImageClient routed to DoubaoFree: model=%s", model)
                paths = image_client.generate_image(
                    prompt=prompt,
                    model=model,
                    size=size,
                    save_dir=save_dir,
                    image_paths=image_paths,
                )
                generated_local_paths.extend(paths or [])
                if not paths:
                    provider_errors.append("豆包免费版未返回图片")
            except Exception as e:
                logger.exception("DoubaoFree generation failed: %s", e)
                provider_errors.append(f"豆包免费版: {e}")

        else:
            # --- DashScope Logic ---
            try:
                logger.info("ImageClient routed to DashScope: model=%s", model)

                if image_paths and len(image_paths) > 0:
                    # Pre-process image paths for DashScope
                    # Convert local paths to file:// URIs if they aren't already URLs
                    # DashScope SDK (via MultiModalConversation) handles file://
                    formatted_urls = []
                    for p in image_paths:
                        if p.startswith("http") or p.startswith("file://"):
                            formatted_urls.append(p)
                        else:
                            abs_path = os.path.abspath(p)
                            formatted_urls.append(f"file://{abs_path}")

                    paths = []
                    try:
                        paths = image_client.edit_image(
                            prompt=prompt,
                            image_urls=formatted_urls,
                            model=model,
                            size=size,
                            session_id=session_id,
                            save_dir=save_dir
                        )
                    except Exception as edit_exc:
                        logger.warning("DashScope edit_image with references failed, falling back to text-to-image: %s", edit_exc)

                    if not paths:
                        # 参考图不可用时降级为纯文本生成，避免整个生成失败
                        paths = image_client.generate_image(
                            prompt=prompt,
                            model=model,
                            size=size,
                            session_id=session_id,
                            save_dir=save_dir
                        )
                else:
                    # Text to Image
                    # Assuming default size 1024*1024 or similar
                    paths = image_client.generate_image(
                        prompt=prompt,
                        model=model,
                        size=size,
                        session_id=session_id,
                        save_dir=save_dir
                    )
                
                if paths:
                    generated_local_paths.extend(paths)
                else:
                    provider_errors.append("DashScope returned no images")
                            
            except Exception as e:
                logger.exception("DashScope generation failed: %s", e)
                provider_errors.append(f"DashScope: {e}")

        if not generated_local_paths and provider_errors:
            raise RuntimeError("Image generation failed: " + " | ".join(provider_errors))
        try:
            record_image(model, len(generated_local_paths))
        except Exception:
            pass
        return generated_local_paths
