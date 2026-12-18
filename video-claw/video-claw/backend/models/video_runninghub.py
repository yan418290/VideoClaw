"""RunningHub 标准模型 API 视频生成客户端。

对接 RunningHub 开放接口（https://www.runninghub.cn）：
  - 上传本地素材      POST /openapi/v2/media/upload/binary
  - 创建生成任务      POST /openapi/v2/{厂商}/{模型}/{能力}
  - 查询任务状态      POST /openapi/v2/query

可选的模型清单来自 models/runninghub_catalog.py（图生视频 / 参考生视频）。
"""

import os
import time
from typing import Any, Dict, List, Optional

import httpx

try:
    from models.runninghub_catalog import find_model
except ImportError:  # pragma: no cover - 直接以 backend 为工作目录时
    from runninghub_catalog import find_model

DEFAULT_BASE_URL = "https://www.runninghub.cn"

# 任务状态：RunningHub 统一使用这几档字符串
_RUNNING_STATES = {"QUEUED", "RUNNING", "PENDING", "PROCESSING", "CREATED", "WAITING"}
_SUCCESS_STATES = {"SUCCESS", "COMPLETED", "SUCCEED"}
_FAILED_STATES = {"FAILED", "ERROR", "CANCELLED", "TIMEOUT"}

# 分辨率归一化：只下发模型普遍接受的写法，避免 400
_KNOWN_RESOLUTIONS = {"480p", "540p", "720p", "768p", "1080p", "2k", "4k"}

# 输入素材字段优先级（不同厂商命名不一致）
_FIRST_FRAME_FIELDS = ("firstFrameUrl", "firstImageUrl", "imageUrl", "imageUrls", "keyframes")
_LAST_FRAME_FIELDS = ("lastFrameUrl", "lastImageUrl", "endImageUrl")
_REFERENCE_IMAGE_FIELDS = ("imageUrls", "referenceImages", "keyframes")
_REFERENCE_VIDEO_FIELDS = ("videoUrls",)
_REFERENCE_AUDIO_FIELDS = ("audioUrls",)


def _as_list(value: Any) -> List[str]:
    if not value:
        return []
    if isinstance(value, (list, tuple)):
        return [str(v) for v in value if v]
    return [str(value)]


class RunningHubVideoClient:
    """RunningHub 图生视频 / 参考生视频客户端。"""

    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        proxy: Optional[str] = None,
        poll_interval: float = 5.0,
        max_wait: float = 1800.0,
    ):
        self.api_key = (api_key or "").strip()
        self.base_url = (base_url or DEFAULT_BASE_URL).strip().rstrip("/") or DEFAULT_BASE_URL
        self.proxy = (proxy or "").strip() or None
        self.poll_interval = poll_interval
        self.max_wait = max_wait
        self._upload_cache: Dict[str, str] = {}

    # ------------------------------------------------------------------ 基础请求
    def _client(self, timeout: float) -> httpx.Client:
        kwargs: Dict[str, Any] = {"timeout": timeout}
        if self.proxy:
            kwargs["proxies"] = self.proxy
        return httpx.Client(**kwargs)

    def _headers(self) -> Dict[str, str]:
        if not self.api_key:
            raise RuntimeError("未配置 RunningHub API Key，请在「全局 API 配置 → 视频模型」中填写")
        return {"Authorization": f"Bearer {self.api_key}"}

    @staticmethod
    def _unwrap(payload: Any, action: str) -> Dict[str, Any]:
        if not isinstance(payload, dict):
            raise RuntimeError(f"{action}：返回内容不是 JSON 对象")
        code = payload.get("code")
        data = payload.get("data")
        if code not in (0, "0", None) or payload.get("failed"):
            message = (
                payload.get("msg")
                or payload.get("message")
                or (data or {}).get("errorMessage")
                or "未知错误"
            )
            raise RuntimeError(f"{action}失败（code={code}）：{message}")
        if isinstance(data, dict):
            return data
        return {}

    # ------------------------------------------------------------------ 素材上传
    def _resolve_url(self, path_or_url: str) -> str:
        source = str(path_or_url or "").strip()
        if not source:
            return ""
        if source.startswith("http://") or source.startswith("https://") or source.startswith("data:"):
            return source
        cached = self._upload_cache.get(source)
        if cached:
            return cached
        if not os.path.exists(source):
            raise FileNotFoundError(f"素材文件不存在：{source}")
        url = self.upload_file(source)
        self._upload_cache[source] = url
        return url

    def upload_file(self, file_path: str) -> str:
        """上传本地文件，返回 RunningHub 可访问的 URL。"""
        endpoint = f"{self.base_url}/openapi/v2/media/upload/binary"
        with open(file_path, "rb") as handle:
            files = {"file": (os.path.basename(file_path), handle)}
            with self._client(180.0) as client:
                response = client.post(endpoint, headers=self._headers(), files=files)
        try:
            payload = response.json()
        except ValueError:
            raise RuntimeError(f"上传素材失败：HTTP {response.status_code} {response.text[:200]}")
        if response.status_code >= 400:
            raise RuntimeError(f"上传素材失败：HTTP {response.status_code} {str(payload)[:200]}")
        data = self._unwrap(payload, "上传素材")
        for key in ("fileUrl", "url", "downloadUrl", "ossUrl", "link"):
            value = str(data.get(key) or "").strip()
            if value:
                return value if value.startswith("http") else f"{self.base_url}/{value.lstrip('/')}"
        raise RuntimeError(f"上传素材成功但未返回可用地址：{str(data)[:200]}")

    # ------------------------------------------------------------------ 任务请求
    def create_task(self, api_path: str, params: Dict[str, Any]) -> str:
        endpoint = api_path if api_path.startswith("http") else f"{self.base_url}{api_path}"
        with self._client(120.0) as client:
            response = client.post(endpoint, headers={**self._headers(), "Content-Type": "application/json"}, json=params)
        try:
            payload = response.json()
        except ValueError:
            raise RuntimeError(f"创建任务失败：HTTP {response.status_code} {response.text[:200]}")
        data = self._unwrap(payload, f"创建任务 {api_path}")
        task_id = str(data.get("taskId") or data.get("taskInfo") or data.get("id") or "").strip()
        if not task_id:
            raise RuntimeError(f"创建任务未返回 taskId：{str(data)[:200]}")
        return task_id

    def query_task(self, task_id: str) -> Dict[str, Any]:
        endpoint = f"{self.base_url}/openapi/v2/query"
        with self._client(60.0) as client:
            response = client.post(endpoint, headers={**self._headers(), "Content-Type": "application/json"}, json={"taskId": task_id})
        try:
            payload = response.json()
        except ValueError:
            raise RuntimeError(f"查询任务失败：HTTP {response.status_code} {response.text[:200]}")
        return self._unwrap(payload, "查询任务")

    def wait_for_result(self, task_id: str) -> str:
        """轮询任务直到完成，返回第一个视频产物的下载地址。"""
        started = time.time()
        last_status = ""
        while True:
            data = self.query_task(task_id)
            status = str(data.get("taskStatus") or data.get("status") or "").strip().upper()
            if status and status != last_status:
                last_status = status
            if status in _SUCCESS_STATES:
                url = self._pick_video_url(data)
                if url:
                    return url
                raise RuntimeError(f"任务已完成但没有视频产物：{str(data)[:200]}")
            if status in _FAILED_STATES:
                reason = data.get("failedReason") or data.get("errorMessage") or data.get("errorCode") or status
                raise RuntimeError(f"RunningHub 任务失败：{reason}")
            if time.time() - started > self.max_wait:
                raise RuntimeError(f"RunningHub 任务超时（{int(self.max_wait)}s，最后状态 {status or '未知'}）")
            time.sleep(self.poll_interval)

    @staticmethod
    def _pick_video_url(data: Dict[str, Any]) -> str:
        results = data.get("results") or data.get("outputs") or []
        if isinstance(results, dict):
            results = [results]
        candidates: List[str] = []
        for item in results:
            if isinstance(item, dict):
                url = str(item.get("url") or item.get("fileUrl") or item.get("videoUrl") or "").strip()
                kind = str(item.get("outputType") or "").lower()
                if url:
                    candidates.append(url if kind.startswith("mp4") or kind == "video" else url)
            elif isinstance(item, str) and item.startswith("http"):
                candidates.append(item)
        for url in candidates:
            if url.lower().endswith((".mp4", ".mov", ".webm")):
                return url
        return candidates[0] if candidates else ""

    # ------------------------------------------------------------------ 参数组装
    @staticmethod
    def _coerce(value: Any, declared_type: str) -> Any:
        if declared_type == "integer":
            return int(float(value))
        if declared_type == "number":
            return float(value)
        if declared_type == "boolean":
            return bool(value)
        if declared_type == "array":
            return _as_list(value)
        return str(value)

    def _first_supported(self, params: Dict[str, str], order: tuple) -> str:
        for name in order:
            if name in params:
                return name
        return ""

    def build_payload(
        self,
        entry: Dict[str, Any],
        prompt: str,
        image_urls: List[str],
        last_image_url: str,
        reference_image_urls: List[str],
        reference_video_urls: List[str],
        reference_audio_urls: List[str],
        duration: int,
        video_ratio: str,
        resolution: Optional[str],
        watermark: Optional[bool],
        audio_enabled: bool,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {}
        declared = entry.get("params") or {}

        def put(key: str, value: Any) -> None:
            if key in declared:
                params[key] = self._coerce(value, declared.get(key, "string"))

        if prompt:
            params["prompt"] = prompt

        # 首帧 / 单图
        if image_urls:
            field = self._first_supported(declared, _FIRST_FRAME_FIELDS)
            if field:
                value = image_urls if declared.get(field) == "array" else image_urls[0]
                params[field] = value
        # 尾帧
        if last_image_url:
            field = self._first_supported(declared, _LAST_FRAME_FIELDS)
            if field:
                params[field] = last_image_url
        # 参考图（reference-to-video 通常需要列表字段）
        if reference_image_urls:
            field = self._first_supported(declared, _REFERENCE_IMAGE_FIELDS)
            if field and field not in params:
                params[field] = self._coerce(reference_image_urls, declared.get(field, "array"))
        if reference_video_urls and "videoUrls" in declared:
            params["videoUrls"] = reference_video_urls
        if reference_audio_urls:
            field = self._first_supported(declared, _REFERENCE_AUDIO_FIELDS)
            if field:
                params[field] = reference_audio_urls

        if duration:
            if "duration" in declared:
                params["duration"] = self._coerce(int(duration), declared.get("duration", "string"))
            elif "durationSeconds" in declared:
                params["durationSeconds"] = self._coerce(int(duration), declared.get("durationSeconds", "integer"))
        if resolution:
            normalized = str(resolution).strip().lower()
            if normalized in _KNOWN_RESOLUTIONS and "resolution" in declared:
                params["resolution"] = normalized
        if video_ratio and "aspectRatio" in declared:
            params["aspectRatio"] = str(video_ratio).strip()
        if audio_enabled:
            if "generateAudio" in declared:
                params["generateAudio"] = self._coerce(True, declared.get("generateAudio", "boolean"))
            elif "audio" in declared:
                params["audio"] = self._coerce(True, declared.get("audio", "boolean"))
        if watermark is not None and "watermark" in declared:
            params["watermark"] = self._coerce(bool(watermark), declared.get("watermark", "boolean"))
        return params

    # ------------------------------------------------------------------ 主流程
    def generate_video(
        self,
        prompt: str,
        image_path: Optional[str],
        save_path: str,
        model: str = "",
        duration: int = 5,
        video_ratio: str = "16:9",
        resolution: Optional[str] = None,
        last_image_path: Optional[str] = None,
        reference_image_path: Optional[str] = None,
        reference_image_paths: Optional[List[str]] = None,
        reference_video_paths: Optional[List[str]] = None,
        reference_audio_path: Optional[str] = None,
        audio_path: Optional[str] = None,
        watermark: Optional[bool] = None,
        generate_audio: Optional[bool] = None,
        audio: Optional[bool] = None,
    ) -> str:
        entry = find_model(model)
        api_path = entry.get("api") or (model if str(model).startswith("/openapi/") else "")
        if not api_path:
            raise RuntimeError(f"未在 RunningHub 模型目录中找到 {model or '(空模型)'}，请在设置页重新选择模型")
        declared = entry.get("params") or {}
        if declared and "prompt" not in declared and not prompt:
            raise RuntimeError(f"RunningHub 模型 {entry.get('name') or api_path} 需要 prompt")

        image_urls = [self._resolve_url(image_path)] if image_path else []
        reference_images = []
        for source in _as_list(reference_image_paths) + _as_list(reference_image_path):
            url = self._resolve_url(source)
            if url and url not in reference_images:
                reference_images.append(url)
        if not image_urls and reference_images and str(entry.get("capability")) == "image-to-video":
            image_urls = [reference_images[0]]
        last_image_url = self._resolve_url(last_image_path) if last_image_path else ""
        reference_videos = [self._resolve_url(v) for v in _as_list(reference_video_paths)]
        reference_audios = [self._resolve_url(a) for a in _as_list(reference_audio_path) + _as_list(audio_path)]
        reference_audios = [a for a in reference_audios if a]

        audio_enabled = bool(generate_audio) or bool(audio) or bool(reference_audios)
        payload = self.build_payload(
            entry,
            prompt,
            image_urls,
            last_image_url,
            reference_images,
            reference_videos,
            reference_audios,
            duration,
            video_ratio,
            resolution,
            watermark,
            audio_enabled,
        )
        if not any(key for key in payload if key != "prompt"):
            raise RuntimeError(
                f"RunningHub 模型 {entry.get('name') or api_path} 未接受任何输入素材字段，"
                "请改选支持图生视频/参考生视频的模型，或改用其它流水线"
            )

        task_id = self.create_task(api_path, payload)
        video_url = self.wait_for_result(task_id)
        self._download(video_url, save_path)
        return video_url

    def _download(self, video_url: str, save_path: str) -> None:
        directory = os.path.dirname(save_path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        with self._client(600.0) as client:
            response = client.get(video_url)
            response.raise_for_status()
            with open(save_path, "wb") as handle:
                handle.write(response.content)
        if os.path.getsize(save_path) < 1024:
            raise RuntimeError("下载的视频文件异常（体积过小）")
