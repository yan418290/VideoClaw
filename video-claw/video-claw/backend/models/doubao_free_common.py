"""豆包免费版（逆向豆包）客户端公共设施。

集中负责四件事：
1. 解析 ``free_api`` 路由指向的本机服务地址（``http://127.0.0.1:<port>/v1``）；
2. 保证子进程已就绪（``doubao_free.manager.ensure_available``）；
3. 发起 HTTP 调用（一律直连，绝不走系统/厂商代理）；
4. 把服务返回的媒体直链下载到本地，并把「是否已去水印」写进日志。

任何一步不可用都抛 ``RuntimeError``，由各条生成链路按既有逻辑报错，不做静默兜底。
"""

from __future__ import annotations

import base64
import logging
import mimetypes
import os
import time
import uuid
from typing import Any, Dict, List, Optional

import requests

from config import Config

logger = logging.getLogger(__name__)

SERVICE_NAME = "豆包免费版"
# 图片/视频直链是豆包 CDN 的签名地址，必须直连下载，走代理会 403。
NO_PROXY = {"http": None, "https": None}


def resolve_endpoint(category: str) -> Dict[str, Any]:
    """返回 ``{base_url, api_key, model, timeout, strip_watermark}``；不可用时抛错。"""
    route = Config.get_free_route(category) or {}
    if not route:
        raise RuntimeError(f"{SERVICE_NAME}未接管 {category} 生成，请在设置页勾选对应类别")
    base_url = str(route.get("base_url") or "").rstrip("/")
    if not base_url:
        raise RuntimeError(f"{SERVICE_NAME}服务地址为空，请在设置页检查端口配置")
    if not route.get("service_enabled"):
        raise RuntimeError(f"{SERVICE_NAME}服务未启用，请在设置页打开「启用免费版服务」")

    from doubao_free.manager import ensure_available

    if not ensure_available():
        raise RuntimeError(f"{SERVICE_NAME}服务未就绪，请在设置页启动服务并完成扫码登录")

    return {
        "base_url": base_url,
        "api_key": str(route.get("api_key") or ""),
        "model": str(route.get("model") or ""),
        "timeout": int(route.get("request_timeout") or 300),
        "strip_watermark": bool(route.get("strip_watermark", True)),
    }


def to_data_uri(path: str) -> str:
    """本地图片转 data URI；已是 URL / data URI 的原样返回。"""
    value = str(path or "").strip()
    if not value:
        return ""
    if value.startswith(("http://", "https://", "data:", "tos-")):
        return value
    if not os.path.exists(value):
        raise RuntimeError(f"参考图片不存在：{value}")
    with open(value, "rb") as handle:
        blob = base64.b64encode(handle.read()).decode("ascii")
    mime = mimetypes.guess_type(value)[0] or "image/png"
    return f"data:{mime};base64,{blob}"


class DoubaoFreeAPI:
    """面向本机 doubao2api 服务的最小客户端（同步，供生成链路使用）。"""

    def __init__(self, category: str):
        endpoint = resolve_endpoint(category)
        self.category = category
        self.base_url = endpoint["base_url"]
        self.api_key = endpoint["api_key"]
        self.default_model = endpoint["model"]
        self.timeout = endpoint["timeout"]
        self.strip_watermark = endpoint["strip_watermark"]
        self._session = requests.Session()
        self._session.trust_env = False

    # ── HTTP ──────────────────────────────────────────────

    def _headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def post(self, path: str, payload: Dict[str, Any], timeout: Optional[float] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        try:
            resp = self._session.post(
                url, headers=self._headers(), json=payload, timeout=timeout or self.timeout, proxies=NO_PROXY
            )
        except requests.RequestException as exc:
            raise RuntimeError(f"{SERVICE_NAME}请求失败（{path}）：{exc}") from exc
        if resp.status_code >= 400:
            detail = ""
            try:
                detail = str((resp.json() or {}).get("detail") or resp.text)
            except Exception:  # noqa: BLE001
                detail = resp.text
            raise RuntimeError(f"{SERVICE_NAME}接口报错（{resp.status_code} {path}）：{detail[:400]}")
        try:
            return resp.json()
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"{SERVICE_NAME}返回了非 JSON 内容（{path}）") from exc

    # ── 下载 ──────────────────────────────────────────────

    def download(self, url: str, save_dir: Optional[str], prefix: str, ext: str) -> str:
        """下载媒体到 ``save_dir``；未指定目录时直接返回远端地址。"""
        if not url:
            return ""
        if not save_dir:
            return url
        os.makedirs(save_dir, exist_ok=True)
        suffix = (ext or "png").lstrip(".").lower()
        file_path = os.path.join(save_dir, f"{prefix}_{int(time.time())}_{uuid.uuid4().hex[:6]}.{suffix}")
        try:
            resp = self._session.get(url, stream=True, timeout=180, proxies=NO_PROXY)
            resp.raise_for_status()
        except requests.RequestException as exc:
            raise RuntimeError(f"{SERVICE_NAME}素材下载失败：{exc}") from exc
        with open(file_path, "wb") as handle:
            for chunk in resp.iter_content(chunk_size=1 << 16):
                if chunk:
                    handle.write(chunk)
        return file_path

    # ── 水印标注 ──────────────────────────────────────────

    @staticmethod
    def watermark_label(item: Dict[str, Any]) -> str:
        if item.get("watermark_removed"):
            return f"已去水印({item.get('watermark_source') or 'origin'})"
        note = str(item.get("watermark_note") or "").strip()
        return f"未去水印{('：' + note) if note else ''}"

    def report_watermark(self, kind: str, items: List[Dict[str, Any]]) -> None:
        stripped = sum(1 for item in items if item.get("watermark_removed"))
        message = f"{SERVICE_NAME} {kind}：{stripped}/{len(items)} 已去水印"
        if stripped < len(items):
            notes = [str(item.get("watermark_note") or "") for item in items if not item.get("watermark_removed")]
            logger.warning("%s｜降级原因：%s", message, "；".join(n for n in notes if n) or "未提供无水印档位")
        else:
            logger.info(message)


__all__ = ["SERVICE_NAME", "DoubaoFreeAPI", "resolve_endpoint", "to_data_uri"]
