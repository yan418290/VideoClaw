"""腾讯混元图片生成客户端（TokenHub）。

- hy-image-lite：POST /api/image/lite，同步返回图片 URL
- hy-image-v3.0：POST /api/image/submit 提交，POST /api/image/query 轮询
"""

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


class HunyuanImageClient:
    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None,
                 proxy: Optional[str] = None, timeout: int = 120):
        self.api_key = api_key or Config.HUNYUAN_API_KEY
        self.base_url = (base_url or Config.HUNYUAN_BASE_URL or "https://tokenhub.tencentmaas.com/v1").rstrip("/")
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
        return Config.requests_proxies("hunyuan")

    def generate_image(self, prompt: str, model: str = "hy-image-lite", size: Optional[str] = None,
                       save_dir: Optional[str] = None, image_paths: Optional[List[str]] = None) -> List[str]:
        if not self.api_key:
            raise RuntimeError("HUNYUAN_API_KEY not set.")
        if "lite" in model.lower():
            urls = self._generate_lite(prompt, model)
        else:
            urls = self._generate_v3(prompt, model, image_paths)
        if not urls:
            raise RuntimeError("混元未返回图片 URL")
        return [self._download(u, save_dir) for u in urls]

    def _generate_lite(self, prompt: str, model: str) -> List[str]:
        url = f"{self.base_url}/api/image/lite"
        payload = {"model": model, "prompt": prompt, "rsp_img_type": "url"}
        logger.info("HunyuanImageClient: lite model=%s", model)
        resp = requests.post(url, headers=self._headers(), json=payload,
                             timeout=self.timeout, proxies=self._proxies())
        if not resp.ok:
            raise RuntimeError(f"混元图片生成失败: {resp.status_code} {resp.text}")
        data = resp.json()
        return [item.get("url") for item in (data.get("data") or []) if item.get("url")]

    def _generate_v3(self, prompt: str, model: str, image_paths: Optional[List[str]]) -> List[str]:
        submit_url = f"{self.base_url}/api/image/submit"
        payload = {"model": model, "prompt": prompt}
        if image_paths:
            payload["images"] = [_to_data_url(p) for p in image_paths[:3]]
        logger.info("HunyuanImageClient: submit model=%s", model)
        resp = requests.post(submit_url, headers=self._headers(), json=payload,
                             timeout=self.timeout, proxies=self._proxies())
        if not resp.ok:
            raise RuntimeError(f"混元图片提交失败: {resp.status_code} {resp.text}")
        data = resp.json()
        task_id = data.get("id") or data.get("task_id")
        if not task_id:
            raise RuntimeError(f"混元未返回任务 ID: {data}")

        query_url = f"{self.base_url}/api/image/query"
        for _ in range(120):
            q = requests.post(query_url, headers=self._headers(),
                              json={"model": model, "id": task_id},
                              timeout=30, proxies=self._proxies())
            q.raise_for_status()
            qd = q.json()
            status = str(qd.get("status") or "").lower()
            items = qd.get("data") or []
            urls = [item.get("url") for item in items if isinstance(item, dict) and item.get("url")]
            if urls:
                return urls
            if status in ("failed", "error"):
                raise RuntimeError(f"混元图片生成失败: {qd}")
            time.sleep(3)
        raise TimeoutError(f"混元图片生成超时 (task_id={task_id})")

    def _download(self, url: str, save_dir: Optional[str]) -> str:
        if not save_dir:
            return url
        os.makedirs(save_dir, exist_ok=True)
        file_path = os.path.join(save_dir, f"hunyuan_{int(time.time())}_{uuid.uuid4().hex[:6]}.png")
        resp = requests.get(url, stream=True, timeout=120, proxies=self._proxies())
        resp.raise_for_status()
        with open(file_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=8192):
                if chunk:
                    f.write(chunk)
        return file_path
