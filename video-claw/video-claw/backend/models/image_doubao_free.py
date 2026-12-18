"""豆包免费版图片客户端：文生图 / 图生图，返回已去水印的本地文件。

走本机逆向服务的 OpenAI 兼容接口：
- 文生图 → ``POST /v1/images/generations``
- 图生图 → ``POST /v1/images/edits``（参考图以 data URI 提交，由服务端上传豆包 TOS）

服务端在解析上游响应时已优先选取无水印地址（``image_ori_raw`` 或 aispace ``main_url``），
本模块只负责下载、落盘与「未去水印」降级告警，绝不改写豆包 CDN 的签名 URL。
"""

from __future__ import annotations

import logging
import re
from typing import List, Optional

from .doubao_free_common import DoubaoFreeAPI, to_data_uri

logger = logging.getLogger(__name__)

# 豆包出图支持的画幅，按宽高比就近吸附。
_SUPPORTED_RATIOS = ["1:1", "3:4", "4:3", "9:16", "16:9", "21:9"]


def _size_to_ratio(size: Optional[str]) -> str:
    """``1024*1024`` / ``1024x1024`` → 最接近的支持画幅。"""
    match = re.findall(r"\d+", str(size or ""))
    if len(match) < 2:
        return ""
    try:
        width, height = int(match[0]), int(match[1])
    except (TypeError, ValueError):
        return ""
    if width <= 0 or height <= 0:
        return ""
    target = width / height
    best, best_gap = "", None
    for item in _SUPPORTED_RATIOS:
        left, right = (int(part) for part in item.split(":"))
        gap = abs(target - left / right)
        if best_gap is None or gap < best_gap:
            best, best_gap = item, gap
    return best


class DoubaoFreeImageClient:
    def __init__(self, base_url: str = "", api_key: str = "", timeout: Optional[int] = None):
        self._api = DoubaoFreeAPI("image")
        if timeout:
            self._api.timeout = int(timeout)

    def generate_image(
        self,
        prompt: str,
        model: str = "doubao-image",
        size: Optional[str] = None,
        save_dir: Optional[str] = None,
        image_paths: Optional[List[str]] = None,
        n: int = 1,
    ) -> List[str]:
        references = [to_data_uri(path) for path in (image_paths or []) if str(path).strip()]
        ratio = _size_to_ratio(size)
        payload: dict = {
            "model": model or self._api.default_model or "doubao-image",
            "prompt": prompt,
            "n": max(1, int(n or 1)),
        }
        if ratio:
            payload["ratio"] = ratio
        if size:
            payload["size"] = str(size).replace("*", "x")

        if references:
            payload["images"] = references[:4]
            data = self._api.post("/v1/images/edits", payload)
        else:
            data = self._api.post("/v1/images/generations", payload)

        items = [entry for entry in (data.get("data") or []) if isinstance(entry, dict)]
        self._api.report_watermark("图片", items)

        paths: List[str] = []
        for entry in items:
            url = str(entry.get("url") or "").strip()
            if not url:
                continue
            saved = self._api.download(url, save_dir, "doubao_free", "png")
            if saved:
                paths.append(saved)
        if not paths:
            raise RuntimeError(f"豆包免费版未返回图片：{data}")
        logger.info("豆包免费版图片完成：%d 张（%s）", len(paths), ratio or size or "默认画幅")
        return paths
