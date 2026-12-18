"""豆包免费版视频客户端：文生视频 / 图生视频，返回已去水印的本地文件。

上游 ``POST /v1/video/generations`` 是同步阻塞接口（服务端内部轮询到出片为止），
因此这里的超时取「配置里的请求超时 + 60s 余量」。

去水印发生在上游解析阶段：服务端丢弃带水印的 ``download_url``，改用
aispace ``get_download_info`` 返回的 ``main_url`` 原片直链；本模块只下载与标注，
不尝试用正则改写豆包 CDN 地址（签名绑定整条路径，改写必然 403）。
"""

from __future__ import annotations

import logging
import os
from typing import List, Optional

from .doubao_free_common import DoubaoFreeAPI, to_data_uri

logger = logging.getLogger(__name__)

_FALLBACK_RATIO = "16:9"


class DoubaoFreeVideoClient:
    def __init__(self, base_url: str = "", api_key: str = "", timeout: Optional[int] = None):
        self._api = DoubaoFreeAPI("video")
        # 同步出片，留出轮询余量。
        self._api.timeout = int(timeout or (self._api.timeout + 60))

    def generate_video(
        self,
        prompt: str,
        image_path: str = "",
        save_path: str = "",
        duration: int = 5,
        model: str = "doubao-video",
        ratio: str = "",
        resolution: str = "",
        urls: Optional[List[str]] = None,
    ) -> str:
        references: List[str] = []
        for item in [image_path] + list(urls or []):
            value = str(item or "").strip()
            if not value:
                continue
            references.append(to_data_uri(value) if _looks_like_image(value) else value)

        payload: dict = {
            "model": model or self._api.default_model or "doubao-video",
            "prompt": prompt,
            "ratio": _normalize_ratio(ratio),
            "duration": int(duration or 5),
        }
        if references:
            payload["images"] = references[:4]
            payload["first_frame"] = references[0]

        data = self._api.post("/v1/video/generations", payload)
        items = [entry for entry in (data.get("data") or []) if isinstance(entry, dict)]
        if not items:
            raise RuntimeError(f"豆包免费版未返回视频：{data}")
        self._api.report_watermark("视频", items)

        first = items[0]
        video_url = str(first.get("video_url") or first.get("url") or "").strip()
        if not video_url:
            raise RuntimeError(f"豆包免费版视频地址为空：{first}")

        if not save_path:
            return video_url
        save_dir = os.path.dirname(save_path) or None
        downloaded = self._api.download(video_url, save_dir, "doubao_free", "mp4")
        if downloaded and downloaded != save_path:
            os.replace(downloaded, save_path)
        logger.info(
            "豆包免费版视频完成：%s（%ss / %s）",
            save_path,
            payload["duration"],
            payload["ratio"],
        )
        return save_path


def _looks_like_image(value: str) -> bool:
    if value.startswith("data:image"):
        return True
    return os.path.splitext(value.split("?")[0])[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".bmp")


def _normalize_ratio(ratio: str) -> str:
    value = str(ratio or "").strip().replace("：", ":")
    return value if value in ("1:1", "3:4", "4:3", "16:9", "9:16", "21:9", "adaptive") else _FALLBACK_RATIO
