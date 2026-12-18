"""腾讯混元视频生成客户端（TokenHub submit + query）。"""

import os
import sys

models_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.dirname(models_dir)
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import base64
import logging
import time
from typing import Optional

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


class HunyuanVideoClient:
    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None,
                 timeout: int = 120):
        self.api_key = api_key or Config.HUNYUAN_API_KEY
        self.base_url = (base_url or Config.HUNYUAN_BASE_URL or "https://tokenhub.tencentmaas.com/v1").rstrip("/")
        self.timeout = timeout

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def _proxies(self):
        return Config.requests_proxies("hunyuan")

    def generate_video(self, prompt: str, image_path: Optional[str], save_path: str,
                       model: str = "hy-video-1.5", duration: int = 5, **kwargs) -> str:
        if not self.api_key:
            raise RuntimeError("HUNYUAN_API_KEY not set.")

        payload = {"model": model, "prompt": prompt}
        if image_path:
            payload["image"] = _to_data_url(image_path)

        logger.info("HunyuanVideoClient: submit model=%s", model)
        resp = requests.post(f"{self.base_url}/api/video/submit", headers=self._headers(),
                             json=payload, timeout=self.timeout, proxies=self._proxies())
        if not resp.ok:
            raise RuntimeError(f"混元视频提交失败: {resp.status_code} {resp.text}")
        data = resp.json()
        task_id = data.get("id") or data.get("task_id")
        if not task_id:
            raise RuntimeError(f"混元未返回任务 ID: {data}")

        video_url = self._poll(model, task_id)
        self._download(video_url, save_path)
        return video_url

    def _poll(self, model: str, task_id: str, max_polls: int = 180, interval: int = 5) -> str:
        url = f"{self.base_url}/api/video/query"
        for _ in range(max_polls):
            data = None
            for net_attempt in range(3):
                try:
                    resp = requests.post(url, headers=self._headers(),
                                         json={"model": model, "id": task_id},
                                         timeout=30, proxies=self._proxies())
                    resp.raise_for_status()
                    data = resp.json()
                    break
                except (requests.exceptions.ConnectionError, requests.exceptions.Timeout, requests.exceptions.HTTPError) as exc:
                    logger.warning("混元轮询网络错误，第 %d/3 次重试: %s", net_attempt + 1, exc)
                    time.sleep(2 * (net_attempt + 1))
            if data is None:
                raise RuntimeError(f"混元查询任务失败（网络错误）: {task_id}")
            status = str(data.get("status") or "").lower()
            payload = data.get("data")
            if isinstance(payload, dict):
                video_url = payload.get("url")
            elif isinstance(payload, str):
                video_url = payload
            else:
                video_url = None
            if video_url:
                return video_url
            if status in ("failed", "error"):
                raise RuntimeError(f"混元视频生成失败: {data}")
            time.sleep(interval)
        raise TimeoutError(f"混元视频生成超时 (task_id={task_id})")

    def _download(self, url: str, save_path: str) -> None:
        os.makedirs(os.path.dirname(save_path), exist_ok=True)
        resp = requests.get(url, stream=True, timeout=120, proxies=self._proxies())
        resp.raise_for_status()
        with open(save_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=8192):
                if chunk:
                    f.write(chunk)
