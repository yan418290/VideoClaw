"""智谱 CogVideoX 视频生成客户端（异步提交 + 轮询）。"""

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


class ZhipuVideoClient:
    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None,
                 timeout: int = 120):
        self.api_key = api_key or Config.ZHIPU_API_KEY
        self.base_url = (base_url or Config.ZHIPU_BASE_URL or "https://open.bigmodel.cn/api/paas/v4").rstrip("/")
        self.timeout = timeout

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def _proxies(self):
        return Config.requests_proxies("zhipu")

    def generate_video(self, prompt: str, image_path: Optional[str], save_path: str,
                       model: str = "cogvideox-3", duration: int = 5, **kwargs) -> str:
        if not self.api_key:
            raise RuntimeError("ZHIPU_API_KEY not set.")

        payload = {"model": model, "prompt": prompt, "duration": int(duration)}
        if image_path:
            payload["image_url"] = _to_data_url(image_path)

        logger.info("ZhipuVideoClient: submit model=%s duration=%ss", model, duration)
        resp = requests.post(f"{self.base_url}/videos/generations", headers=self._headers(),
                             json=payload, timeout=self.timeout, proxies=self._proxies())
        if not resp.ok:
            raise RuntimeError(f"智谱视频提交失败: {resp.status_code} {resp.text}")
        data = resp.json()
        task_id = data.get("id") or data.get("task_id")
        if not task_id:
            raise RuntimeError(f"智谱未返回任务 ID: {data}")

        video_url = self._poll(task_id)
        self._download(video_url, save_path)
        return video_url

    def _poll(self, task_id: str, max_polls: int = 180, interval: int = 5) -> str:
        url = f"{self.base_url}/async-result/{task_id}"
        for _ in range(max_polls):
            data = None
            for net_attempt in range(3):
                try:
                    resp = requests.get(url, headers=self._headers(), timeout=30, proxies=self._proxies())
                    resp.raise_for_status()
                    data = resp.json()
                    break
                except (requests.exceptions.ConnectionError, requests.exceptions.Timeout, requests.exceptions.HTTPError) as exc:
                    logger.warning("智谱轮询网络错误，第 %d/3 次重试: %s", net_attempt + 1, exc)
                    time.sleep(2 * (net_attempt + 1))
            if data is None:
                raise RuntimeError(f"智谱查询任务失败（网络错误）: task_id={task_id}")
            status = str(data.get("task_status") or "").upper()
            if status in ("SUCCESS", "SUCCEEDED"):
                results = data.get("video_result") or []
                if results and results[0].get("url"):
                    return results[0]["url"]
                raise RuntimeError(f"智谱任务成功但未返回视频 URL: {data}")
            if status in ("FAIL", "FAILED", "ERROR"):
                raise RuntimeError(f"智谱视频生成失败: {data}")
            time.sleep(interval)
        raise TimeoutError(f"智谱视频生成超时 (task_id={task_id})")

    def _download(self, url: str, save_path: str) -> None:
        os.makedirs(os.path.dirname(save_path), exist_ok=True)
        resp = requests.get(url, stream=True, timeout=120, proxies=self._proxies())
        resp.raise_for_status()
        with open(save_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=8192):
                if chunk:
                    f.write(chunk)
