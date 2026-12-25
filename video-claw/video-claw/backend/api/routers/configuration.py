import ipaddress
import socket
import time
from typing import Any, Dict
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from api.logging_config import apply_access_log_setting, apply_log_level_setting
from config import Config, CONFIG_PATH

router = APIRouter(tags=["Configuration"])


class ConfigUpdateRequest(BaseModel):
    values: Dict[str, Any] = Field(default_factory=dict)


class ModelTestRequest(BaseModel):
    category: str = "text"
    provider: str = ""
    base_url: str = ""
    model: str = ""
    api_key: str = ""


# 各厂商默认接口地址（表单留空时用于测试）
_PROVIDER_DEFAULT_BASE: Dict[str, str] = {
    "dashscope": "https://dashscope.aliyuncs.com/api/v1",
    "ark": "https://ark.cn-beijing.volces.com/api/v3",
    "kling": "https://api-beijing.klingai.com",
    "openai": "https://api.openai.com/v1",
    "openai_compatible": "https://api.openai.com/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "kimi": "https://api.moonshot.cn/v1",
    "mimo": "https://api.xiaomimimo.com/v1",
    "zhipu": "https://open.bigmodel.cn/api/paas/v4",
    "minimax": "https://api.minimax.cn/v1",
    "hunyuan": "https://tokenhub.tencentmaas.com/v1",
    "stepfun": "https://api.stepfun.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
    "google_gemini": "https://generativelanguage.googleapis.com/v1beta",
    "runninghub": "https://www.runninghub.cn",
}

_DASHSCOPE_NATIVE_BASES = {
    "https://dashscope.aliyuncs.com/api/v1",
    "https://dashscope-intl.aliyuncs.com/api/v1",
}


def _resolve_base(base_url: str, provider: str) -> str:
    base = (base_url or "").strip().rstrip("/")
    if not base:
        base = _PROVIDER_DEFAULT_BASE.get(provider, "").rstrip("/")
    return base


def _chat_endpoint(base: str, provider: str) -> str:
    if base.endswith("/chat/completions"):
        return base
    if provider == "dashscope" and base in _DASHSCOPE_NATIVE_BASES:
        return "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
    if provider in {"gemini", "google_gemini"} and not base.endswith("/openai"):
        return f"{base}/openai/chat/completions"
    return f"{base}/chat/completions"


def _assert_safe_base_url(base: str) -> None:
    """阻断 SSRF：拒绝指向内网/回环/链路本地/云元数据地址的 base_url。"""
    try:
        host = urlparse(base).hostname
    except ValueError:
        raise HTTPException(status_code=400, detail="无效的 base_url")
    if not host:
        raise HTTPException(status_code=400, detail="base_url 缺少主机名")
    try:
        addrs = {info[4][0] for info in socket.getaddrinfo(host, None)}
    except OSError:
        return  # 无法解析则无法发起有效 SSRF，交由后续连接报错
    blocked = []
    for ip in addrs:
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            continue
        if (
            addr.is_private or addr.is_loopback or addr.is_link_local
            or addr.is_reserved or addr.is_multicast or addr.is_unspecified
        ):
            blocked.append(ip)
    if blocked:
        raise HTTPException(
            status_code=400,
            detail=f"base_url 指向内网或保留地址（{', '.join(blocked[:3])}），已拒绝连接",
        )


def _error_detail(payload: Any) -> str:
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict):
            message = error.get("message") or error.get("code")
            if message:
                return str(message)[:200]
        elif isinstance(error, str):
            return error[:200]
        if payload.get("message"):
            return str(payload["message"])[:200]
    return ""


async def _test_runninghub(client: httpx.AsyncClient, base: str, api_key: str, done) -> Dict[str, Any]:
    """RunningHub 只校验账号密钥是否有效，不消耗生成额度。"""
    resp = await client.post(
        f"{base}/uc/openapi/accountStatus",
        headers={"Authorization": f"Bearer {api_key}"},
        json={"apiKey": api_key},
    )
    if resp.status_code in (401, 403):
        return done("error", f"鉴权失败（HTTP {resp.status_code}），请检查 API Key")
    try:
        payload = resp.json()
    except Exception:
        payload = None
    if isinstance(payload, dict):
        if payload.get("code") == 0:
            return done("success", "连接成功，RunningHub API Key 有效")
        message = str(payload.get("msg") or payload.get("message") or "")[:160]
        if message:
            return done("error", f"RunningHub：{message}")
    if resp.status_code >= 400:
        return done("error", f"调用失败（HTTP {resp.status_code}）")
    return done("warning", "接口地址可达，密钥将在实际生成时校验")


@router.get("/api/config/runninghub/models")
async def get_runninghub_models():
    """返回内置的 RunningHub 视频模型目录（厂商 / 产品线 / 模型 + 简介、音频、价格）。"""
    from models.runninghub_catalog import catalog_payload

    return catalog_payload()


@router.get("/api/config/effective-models")
async def get_effective_models(agent: str = ""):
    """返回各流程（text / image / video）实际生效的模型 id 与来源，供前端预估费用。"""
    return Config.effective_models(agent or None)


@router.post("/api/config/test")
async def test_config(req: ModelTestRequest):
    """按当前表单值实际验证厂商 / base_url / 模型 / key 是否可用。"""
    started = time.perf_counter()
    category = (req.category or "text").strip().lower()
    provider = (req.provider or "").strip()
    model = (req.model or "").strip()
    api_key = (req.api_key or "").strip()
    base = _resolve_base(req.base_url, provider)

    def done(level: str, message: str) -> Dict[str, Any]:
        latency = int((time.perf_counter() - started) * 1000)
        return {
            "ok": level == "success",
            "level": level,
            "message": message,
            "latency_ms": latency,
        }

    if not api_key:
        return done("error", "请先填写 API Key")
    if not base:
        return done("error", "请先填写 base_url，或选择带默认地址的厂商")
    try:
        _assert_safe_base_url(base)
    except HTTPException as exc:
        return done("error", exc.detail)

    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            if provider == "runninghub":
                return await _test_runninghub(client, base, api_key, done)
            if category == "text":
                if not model:
                    return done("error", "请先选择或填写模型 ID")
                resp = await client.post(
                    _chat_endpoint(base, provider),
                    headers=headers,
                    json={
                        "model": model,
                        "messages": [{"role": "user", "content": "ping"}],
                        "max_tokens": 8,
                    },
                )
                if resp.status_code in (401, 403):
                    return done("error", f"鉴权失败（HTTP {resp.status_code}），请检查 API Key")
                if resp.status_code == 404:
                    return done("warning", "接口返回 404，请确认 base_url 是否为 OpenAI 兼容地址")
                if resp.status_code >= 400:
                    try:
                        detail = _error_detail(resp.json())
                    except Exception:
                        detail = ""
                    detail = detail or resp.text[:160]
                    return done("error", f"调用失败（HTTP {resp.status_code}）：{detail}")
                suffix = f"，模型 {model} 可用" if model else ""
                return done("success", f"连接成功{suffix}")

            # 生图 / 视频：优先探活模型列表，再回退到接口地址可达性
            supports_bearer = provider != "kling"
            resp = await client.get(f"{base}/models", headers=headers)
            if supports_bearer and resp.status_code in (401, 403):
                return done("error", f"鉴权失败（HTTP {resp.status_code}），请检查 API Key")
            if 200 <= resp.status_code < 300:
                suffix = f"，模型 {model}" if model else ""
                return done("success", f"连接成功，密钥可用{suffix}")
            probe = await client.get(base, headers=headers)
            if probe.status_code < 500:
                return done("warning", "接口地址可达，密钥将在实际生成时校验")
            return done("error", f"接口异常（HTTP {probe.status_code}）")
    except httpx.TimeoutException:
        return done("error", "连接超时，请检查接口地址或网络")
    except httpx.HTTPError as exc:
        return done("error", f"无法连接：{exc}")


@router.get("/api/config")
async def get_config():
    return {
        "config": Config.masked_dict(),
        "path": str(CONFIG_PATH),
    }


@router.put("/api/config")
async def update_config(req: ConfigUpdateRequest):
    Config.update_config(req.values)
    apply_log_level_setting()
    apply_access_log_setting()
    return {
        "config": Config.masked_dict(),
        "path": str(CONFIG_PATH),
    }
