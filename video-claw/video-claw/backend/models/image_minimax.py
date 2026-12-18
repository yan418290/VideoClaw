"""MiniMax 图片生成客户端（https://api.minimax.cn/v1/image_generation）。"""

import os
import sys

models_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.dirname(models_dir)
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import base64
import logging
import time
import uuid
from typing import List, Optional

import requests

from config import Config

logger = logging.getLogger(__name__)


def _to_data_url(path: str) -> str:
    if str(path).startswith(("http://", "https://", "data:")):
        return path
    with open(path, "rb") as f:
        data = base64.b64encode(f.read()).decode("utf-8")
    ext = os.path.splitext(path)[1].lower().replace(".", "") or "png"
    return f"data:image/{ext};base64,{data}"


class MiniMaxImageClient:
    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None,
                 proxy: Optional[str] = None, timeout: int = 120):
        self.api_key = api_key or Config.MINIMAX_API_KEY
        self.base_url = (base_url or Config.MINIMAX_BASE_URL or "https://api.minimax.cn/v1").rstrip("/")
        self.proxy = proxy
        self.timeout = timeout

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def _proxies(self):
        if self.proxy:
            return {"http": self.proxy, "https": self.proxy}
        return Config.requests_proxies("minimax")

    def generate_image(self, prompt: str, model: str = "image-01", aspect_ratio: str = "16:9",
                       save_dir: Optional[str] = None, image_paths: Optional[List[str]] = None) -> List[str]:
        if not self.api_key:
            raise RuntimeError("MINIMAX_API_KEY not set.")

        payload = {
            "model": model,
            "prompt": prompt,
            "n": 1,
            "response_format": "url",
        }
        if aspect_ratio:
            payload["aspect_ratio"] = aspect_ratio
        if image_paths:
            # 参考图作为角色参考，实现图生图
            payload["subject_reference"] = [
                {"type": "character", "image_file": _to_data_url(p)} for p in image_paths[:1]
            ]

        url = f"{self.base_url}/image_generation"
        logger.info("MiniMaxImageClient: submit model=%s", model)
        resp = requests.post(url, headers=self._headers(), json=payload,
                             timeout=self.timeout, proxies=self._proxies())
        if not resp.ok:
            raise RuntimeError(f"MiniMax 图片生成失败: {resp.status_code} {resp.text}")
        data = resp.json()

        base_resp = data.get("base_resp") or {}
        if base_resp.get("status_code") not in (None, 0):
            raise RuntimeError(f"MiniMax 图片生成失败: {base_resp.get('status_msg') or data}")

        urls = (data.get("data") or {}).get("image_urls") or []
        if not urls:
            raise RuntimeError(f"MiniMax 未返回图片 URL: {data}")

        results = []
        for image_url in urls:
            results.append(self._download(image_url, save_dir))
        return results

    def _download(self, url: str, save_dir: Optional[str]) -> str:
        if not save_dir:
            return url
        os.makedirs(save_dir, exist_ok=True)
        file_path = os.path.join(save_dir, f"minimax_{int(time.time())}_{uuid.uuid4().hex[:6]}.png")
        resp = requests.get(url, stream=True, timeout=120, proxies=self._proxies())
        resp.raise_for_status()
        with open(file_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=8192):
                if chunk:
                    f.write(chunk)
        return file_path
