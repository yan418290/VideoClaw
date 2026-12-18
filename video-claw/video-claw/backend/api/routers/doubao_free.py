"""豆包免费版（逆向豆包 API）托管接口。

所有请求都经 ``doubao_free.manager`` 的白名单代理转发：前端只能访问本机的
``/api/doubao-free/*``，永远拿不到 vendored 服务上的 ``/auth/eval``（任意 JS 注入）、
``/admin``（暴露 Cookie）与 ``/v1/files/download``（SSRF）等危险端点。
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from config import Config
from doubao_free.manager import get_manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["DoubaoFree"])


def _mask(secret: str) -> str:
    value = (secret or "").strip()
    if not value:
        return ""
    if len(value) <= 8:
        return "*" * len(value)
    return f"{value[:4]}{'*' * 6}{value[-2:]}"


async def _proxy(
    method: str,
    path: str,
    *,
    json_body: Any = None,
    params: Optional[Dict[str, Any]] = None,
    timeout: Optional[float] = None,
) -> Dict[str, Any]:
    try:
        return await get_manager().request(
            method, path, json_body=json_body, params=params, timeout=timeout
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - 统一转成上游不可用
        raise HTTPException(status_code=502, detail=f"豆包免费版服务调用失败：{exc}")


async def _require_live() -> None:
    health = await get_manager().probe(timeout=1.5)
    if not health.get("live"):
        raise HTTPException(status_code=409, detail="豆包免费版服务未运行，请先启动服务")


# ────────────────────────────── 状态 ──────────────────────────────


@router.get("/api/doubao-free/status")
async def get_status():
    """服务运行状态 + 免费版接管概览（配置页轮询用）。"""
    manager = get_manager()
    state = await manager.status()
    cfg = state.pop("log_tail", "")
    state["api_key_masked"] = _mask(manager.token())
    state.pop("token", None)
    return {
        "service": state,
        "free_api": Config.free_summary(),
        "log_tail": cfg,
    }


@router.get("/api/doubao-free/logs")
async def get_logs(lines: int = 80):
    from doubao_free.manager import LOG_PATH

    try:
        count = max(1, min(int(lines or 80), 400))
    except (TypeError, ValueError):
        count = 80
    try:
        content = LOG_PATH.read_text(encoding="utf-8", errors="replace") if LOG_PATH.exists() else ""
    except Exception:  # noqa: BLE001
        content = ""
    return {"log_path": str(LOG_PATH), "lines": content.splitlines()[-count:]}


# ────────────────────────────── 生命周期 ──────────────────────────────


def _raise_if_not_started(state: Dict[str, Any]) -> None:
    """启动/重启失败必须显式报错。

    否则接口返回 200 + running=false，前端只看到「点了没反应」，
    最常见的成因是改了开关却没先保存配置（后端读的是已落盘配置）。
    """
    if state.get("running"):
        return
    detail = str(state.get("last_error") or state.get("startup_error") or "").strip()
    if not state.get("enabled"):
        detail = "免费版未启用：请先勾选「启用」并点击页面底部的「保存配置」，再启动服务"
    raise HTTPException(
        status_code=409,
        detail=detail or "服务未能启动，请点击「查看日志」定位原因",
    )


@router.post("/api/doubao-free/start")
async def start_service():
    state = await get_manager().start()
    _raise_if_not_started(state)
    return {"service": state, "free_api": Config.free_summary()}


@router.post("/api/doubao-free/stop")
async def stop_service():
    state = await get_manager().stop()
    return {"service": state, "free_api": Config.free_summary()}


@router.post("/api/doubao-free/restart")
async def restart_service():
    state = await get_manager().restart()
    _raise_if_not_started(state)
    return {"service": state, "free_api": Config.free_summary()}


# ────────────────────────────── 扫码登录 ──────────────────────────────


# 上游 vendored doubao2api 的真实状态词表（qr_login.QRStatus 的取值 + on_done 归一后的
# success / failed）。除 success / failed / idle 外上游都不带 message，这里统一补齐，
# 前端直接展示即可，不再按状态词自行猜测。
_QR_STATUS_TEXT: Dict[str, str] = {
    "starting": "正在启动扫码流程…",
    "fetching_qr": "正在向豆包申请二维码…",
    "qr_ready": "二维码已生成，请使用豆包 App 扫码",
    "waiting_scan": "等待扫码，请在手机上用豆包 App 扫描二维码",
    "scanned": "已扫码，请在手机上点击「确认登录」…",
    "confirmed": "已确认，正在写入豆包会话…",
    "success": "登录成功，豆包会话已更新",
    "expired": "二维码已过期，请重新获取",
    "failed": "扫码登录失败",
    "error": "扫码登录失败",
    "idle": "当前没有进行中的扫码登录",
}

# 轮询到这些状态就可以停止（其余状态需要继续轮询）。
_QR_TERMINAL_STATES = {"success", "failed", "error", "expired"}


def _normalize_qr_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    status = str(data.get("status") or "idle")
    data["status"] = status
    if not (data.get("message") or "").strip():
        data["message"] = _QR_STATUS_TEXT.get(status, "")
    if status in ("failed", "error"):
        data["error"] = data.get("error") or _QR_STATUS_TEXT.get(status, "扫码登录失败")
    data["terminal"] = status in _QR_TERMINAL_STATES
    return data


@router.post("/api/doubao-free/login/qr")
async def login_qr_start():
    """发起豆包扫码登录，返回 base64 二维码。"""
    await _require_live()
    resp = await _proxy("POST", "/v1/session/qr-login", json_body={}, timeout=60.0)
    data = resp.get("data") or {}
    if resp.get("status_code", 500) >= 400 or data.get("status") == "error":
        raise HTTPException(
            status_code=502,
            detail=data.get("error") or data.get("message") or "生成二维码失败",
        )
    return _normalize_qr_payload(data)


@router.get("/api/doubao-free/login/qr")
async def login_qr_poll():
    """轮询扫码状态：starting / fetching_qr / qr_ready / waiting_scan / scanned /
    confirmed / success / expired / failed / idle（见 `_QR_STATUS_TEXT`）。"""
    await _require_live()
    resp = await _proxy("GET", "/v1/session/qr-login", timeout=20.0)
    return _normalize_qr_payload(resp.get("data") or {})


class CookieImportRequest(BaseModel):
    cookies: str = ""


@router.post("/api/doubao-free/cookies")
async def import_cookies(req: CookieImportRequest):
    """粘贴浏览器 Cookie 串完成登录（扫码之外的备用通道）。"""
    await _require_live()
    raw = (req.cookies or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="请先粘贴 Cookie 内容")
    resp = await _proxy("POST", "/admin/api/cookies/import", json_body={"cookies": raw}, timeout=120.0)
    return resp.get("data") or {}


# ────────────────────────────── 只读代理 ──────────────────────────────


@router.get("/api/doubao-free/models")
async def list_models():
    await _require_live()
    resp = await _proxy("GET", "/v1/models", timeout=20.0)
    return resp.get("data") or {}


@router.get("/api/doubao-free/media")
async def recent_media(limit: int = 20):
    """最近生成记录（含去水印标记），供配置页自检与排障。"""
    await _require_live()
    resp = await _proxy("GET", "/admin/api/media/recent", params={"limit": limit}, timeout=20.0)
    return resp.get("data") or {}


@router.get("/api/doubao-free/accounts")
async def accounts():
    await _require_live()
    resp = await _proxy("GET", "/admin/api/accounts", timeout=20.0)
    return resp.get("data") or {}


# ────────────────────────────── 连通性自检 ──────────────────────────────


class ServiceTestRequest(BaseModel):
    category: str = "text"
    prompt: str = ""
    timeout: Optional[float] = None


def _upstream_detail(data: Any, prefix: str) -> str:
    """把 vendored 服务的错误体翻译成可操作的中文提示。

    豆包风控（upstream_code 710022002）会让三类自检同时失败，此时原始报错只是一段
    Python dict 字面量，用户看不出该做什么。这里识别出验证类错误并给出明确指引。
    """
    err = {}
    if isinstance(data, dict):
        err = data.get("error") if isinstance(data.get("error"), dict) else data
    code = str(err.get("upstream_code") or "")
    etype = str(err.get("type") or "")
    if etype == "verification_required" or code == "710022002":
        return (
            f"{prefix}：豆包要求人工安全验证（风控码 710022002）。"
            "请在上方点「打开验证窗口」，在弹出的浏览器里完成滑块/短信验证，"
            "再点「已完成验证，解除标记」后重新自检。"
        )
    if etype == "authentication_error" or code in ("710022006", "710011001"):
        return f"{prefix}：豆包登录态已失效，请重新扫码登录或导入 Cookie。"
    if etype == "rate_limit_error":
        return f"{prefix}：豆包触发频率限制，请稍后再试或降低并发。"
    message = str(err.get("message") or "").strip()
    return f"{prefix}：{message or data}"


@router.post("/api/doubao-free/browser/window")
async def open_browser_window():
    """放出可见的豆包窗口，供人工完成扫码登录 / 安全验证。

    本接口立即返回，真正的工作在托管层后台进行：以上游唯一有效的方式——带
    ``DOUBAO_HEADLESS=false`` 重启子进程——把浏览器窗口放出来（上游的 browser/mode 与
    force-window 在页面存活时只改内存值，实测不会弹窗）。服务没在跑时也会先自动拉起，
    不能因为服务没启动就只回一句「请先启动服务」。进度看 ``status`` 的
    ``human_window_state``；拿到登录信息后的自动关窗同样由 ``DoubaoFreeManager`` 负责。
    """
    resp = await get_manager().open_human_window()
    if not resp.get("ok"):
        raise HTTPException(
            status_code=502,
            detail=str(
                resp.get("error")
                or (resp.get("data") or {}).get("detail")
                or "无法打开豆包窗口，请展开运行日志查看原因"
            ),
        )
    return {"ok": True, "state": str(resp.get("state") or "")}


class BrowserModeRequest(BaseModel):
    headless: bool = True


@router.post("/api/doubao-free/browser/mode")
async def set_browser_mode(req: BrowserModeRequest):
    """切换静默后台 / 可见窗口（备用通道，主入口是上面的「打开豆包窗口」）。

    不透传上游 ``/admin/api/browser/mode``：它在页面存活时只改内存值就返回成功，浏览器
    不会真的重建，前端会显示「已切换」却什么窗口都没有。统一交给托管层以重启子进程实现。
    """
    resp = await get_manager().set_human_window(not bool(req.headless))
    if not resp.get("ok"):
        raise HTTPException(
            status_code=502,
            detail=str(resp.get("error") or "切换浏览器窗口模式失败，请展开运行日志查看原因"),
        )
    return resp


@router.get("/api/doubao-free/browser/screenshot")
async def browser_screenshot():
    """托管浏览器当前画面（PNG），用于远程确认页面是否卡在验证弹窗上。"""
    from fastapi.responses import Response

    await _require_live()
    try:
        body, ctype, status = await get_manager().request_bytes(
            "GET", "/admin/api/browser/screenshot", timeout=30.0
        )
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"截图失败：{exc}")
    if status >= 400:
        raise HTTPException(status_code=502, detail=body.decode("utf-8", "replace")[:400])
    return Response(content=body, media_type=ctype or "image/png")


@router.post("/api/doubao-free/captcha/clear")
async def clear_captcha_mark():
    """人工完成验证后解除风控标记，否则服务会持续拒绝请求。"""
    await _require_live()
    accounts = await _proxy("GET", "/admin/api/accounts", timeout=20.0)
    items = (accounts.get("data") or {}).get("accounts") or []
    targets = [
        str(a.get("id"))
        for a in items
        if isinstance(a, dict) and str(a.get("status")) == "captcha" and a.get("id")
    ]
    if not targets:
        return {"cleared": [], "message": "当前没有被标记为待验证的账号"}
    cleared: list = []
    failed: list = []
    for account_id in targets:
        resp = await _proxy(
            "POST", "/admin/api/accounts/clear_captcha", json_body={"account_id": account_id}, timeout=60.0
        )
        (cleared if resp.get("ok") else failed).append(account_id)
    return {
        "cleared": cleared,
        "failed": failed,
        "message": f"已解除 {len(cleared)} 个账号的验证标记"
        + (f"，{len(failed)} 个失败" if failed else ""),
    }


def _watermark_summary(items: list) -> Dict[str, Any]:
    total = len(items)
    stripped = sum(1 for item in items if isinstance(item, dict) and item.get("watermark_removed"))
    notes = [str(item.get("watermark_note") or "") for item in items if isinstance(item, dict)]
    return {
        "total": total,
        "stripped": stripped,
        "all_stripped": bool(total) and stripped == total,
        "notes": [n for n in notes if n],
    }


@router.post("/api/doubao-free/test")
async def test_service(req: ServiceTestRequest):
    """按类别实测：文本走 chat、图片/视频顺带验证去水印是否生效。"""
    category = (req.category or "text").strip().lower()
    if category not in ("text", "image", "video"):
        raise HTTPException(status_code=400, detail="category 需为 text / image / video")
    await _require_live()

    model = Config.free_model(category) or ""
    steps: list = []

    if category == "text":
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": req.prompt or "只回复两个字：正常"}],
            "stream": False,
            "max_tokens": 32,
        }
        resp = await _proxy("POST", "/v1/chat/completions", json_body=payload, timeout=req.timeout or 120.0)
        data = resp.get("data") or {}
        if not resp.get("ok"):
            raise HTTPException(status_code=502, detail=_upstream_detail(data, "文本连通失败"))
        choices = data.get("choices") or []
        content = ""
        if choices:
            content = str(((choices[0] or {}).get("message") or {}).get("content") or "")
        steps.append({"step": "chat", "ok": bool(content), "preview": content[:120]})
        return {"category": category, "model": model, "success": bool(content), "steps": steps}

    if category == "image":
        payload = {
            "model": model or "doubao-image",
            "prompt": req.prompt or "一只蓝色纸飞机，纯白背景，产品图",
            "size": "1024x1024",
            "n": 1,
            "response_format": "url",
        }
        resp = await _proxy("POST", "/v1/images/generations", json_body=payload, timeout=req.timeout)
        data = resp.get("data") or {}
        items = data.get("data") or []
        if not resp.get("ok") or not items:
            raise HTTPException(status_code=502, detail=_upstream_detail(data, "图片生成失败"))
        wm = _watermark_summary(items)
        steps.append(
            {
                "step": "image",
                "ok": bool(items[0].get("url")),
                "url": items[0].get("url", ""),
                **wm,
            }
        )
        return {"category": category, "model": model, "success": True, "steps": steps, "watermark": wm}

    payload = {
        "prompt": req.prompt or "镜头缓慢推进，云海翻涌，晨光洒落",
        "ratio": "16:9",
    }
    resp = await _proxy(
        "POST", "/v1/video/generations", json_body=payload, timeout=req.timeout or 600.0
    )
    data = resp.get("data") or {}
    items = data.get("data") or []
    if not resp.get("ok") or not items:
        raise HTTPException(status_code=502, detail=_upstream_detail(data, "视频生成失败"))
    first = items[0] or {}
    wm = _watermark_summary(items)
    steps.append(
        {
            "step": "video",
            "ok": bool(first.get("video_url") or first.get("url")),
            "url": first.get("video_url") or first.get("url") or "",
            "cover_url": first.get("cover_url", ""),
            **wm,
        }
    )
    return {"category": category, "model": model, "success": True, "steps": steps, "watermark": wm}
