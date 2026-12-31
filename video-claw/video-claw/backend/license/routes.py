"""授权相关接口（整体授权：一个授权码覆盖全部功能）。

- GET  /api/license/status      当前整体授权状态（前端锁定判断的唯一来源）
- POST /api/license/activate    授权码激活（可临时指定服务器地址）
- POST /api/license/verify      主动联网校验（心跳）
- POST /api/license/deactivate  清除本机授权
- GET  /api/license/fingerprint 本机硬件指纹（客服解绑用）
- GET  /license                 独立激活页（未解锁时的兜底激活入口）
"""

import logging

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

from license import APP_NAME, APP_VERSION, fingerprint_source, get_hardware_fingerprint
from license.service import get_license_service

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/api/license/status")
async def license_status(refresh: str = ""):
    service = get_license_service()
    if str(refresh).lower() in {"1", "true", "yes"}:
        service.check_online()
    else:
        service.verify_local()
    return {"ok": True, "state": service.public_state()}


@router.post("/api/license/activate")
async def license_activate(request: Request):
    service = get_license_service()
    try:
        payload = await request.json()
    except Exception:  # noqa: BLE001 - 空体/坏 JSON 视为空 dict
        payload = {}
    payload = payload if isinstance(payload, dict) else {}
    code = str(payload.get("authorization_code") or payload.get("code") or "").strip()
    server_url = str(payload.get("server_url") or "").strip()
    if not code:
        return {"ok": False, "message": "请输入授权码", "state": service.public_state()}
    result = service.activate(code, server_url=server_url)
    logger.info("授权激活结果 ok=%s code=%s msg=%s", result.ok, result.code, result.message)
    return {"ok": result.ok, "message": result.message, "state": result.state}


@router.post("/api/license/verify")
async def license_verify():
    service = get_license_service()
    service.verify_local()
    ok = service.check_online()
    return {"ok": ok, "message": "校验通过" if ok else service.reason_message(), "state": service.public_state()}


@router.post("/api/license/deactivate")
async def license_deactivate():
    result = get_license_service().deactivate()
    return {"ok": result.ok, "message": result.message, "state": result.state}


@router.get("/api/license/fingerprint")
async def license_fingerprint():
    return {
        "ok": True,
        "hardware_fingerprint": get_hardware_fingerprint(),
        "source": fingerprint_source(),
    }


@router.get("/license", response_class=HTMLResponse)
async def license_page():
    """独立激活页：未解锁时浏览器直接打开即可完成激活。"""
    return _ACTIVATION_HTML


_ACTIVATION_HTML = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>{APP_NAME} · 软件授权</title>
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
    background: linear-gradient(160deg, #14161f 0%, #1d2233 100%);
    min-height: 100vh; display: flex; align-items: center; justify-content: center;
    color: #e8ecf5;
  }}
  .card {{
    width: 420px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08);
    border-radius: 14px; padding: 32px 30px 26px; backdrop-filter: blur(6px);
  }}
  h1 {{ font-size: 18px; display: flex; align-items: center; gap: 10px; }}
  h1 .mark {{ width: 36px; height: 36px; border-radius: 10px; background: #3b82f6;
              display: inline-flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; }}
  .sub {{ color: #94a3c0; font-size: 12px; margin: 12px 0 20px; line-height: 1.7; }}
  label {{ font-size: 12px; color: #8fa0bd; display: block; margin-bottom: 6px; }}
  input {{ width: 100%; padding: 11px 12px; font-size: 14px; border: 1px solid #33405c;
           border-radius: 8px; outline: none; background: rgba(255,255,255,.05); color: #e8ecf5; letter-spacing: 1px; }}
  input:focus {{ border-color: #3b82f6; }}
  button {{ width: 100%; margin-top: 14px; padding: 11px 0; font-size: 14px; font-weight: 600;
            color: #fff; background: #3b82f6; border: none; border-radius: 8px; cursor: pointer; }}
  button:hover {{ background: #2f6fe0; }}
  button:disabled {{ background: #45558a; cursor: not-allowed; }}
  .msg {{ margin-top: 14px; font-size: 13px; line-height: 1.5; min-height: 20px; color: #f87171; }}
  .msg.ok {{ color: #4ade80; }}
  .fp {{ margin-top: 18px; padding-top: 12px; border-top: 1px dashed rgba(255,255,255,.12);
         font-size: 11px; color: #7d8aa5; line-height: 1.6; word-break: break-all; }}
</style>
</head>
<body>
<div class="card">
  <h1><span class="mark">虎</span>{APP_NAME} · 软件授权</h1>
  <p class="sub">本软件需凭授权码激活，激活后自动绑定当前电脑（一机一码）。<br>运行期间需联网校验，请保持网络畅通。</p>
  <label for="code">授权码</label>
  <input id="code" placeholder="请输入授权码" autocomplete="off" spellcheck="false">
  <button id="btn" onclick="doActivate()">激 活</button>
  <div class="msg" id="msg"></div>
  <div class="fp" id="fp"></div>
</div>
<script>
const msgEl = document.getElementById('msg');
const btn = document.getElementById('btn');
const input = document.getElementById('code');

function showMsg(text, ok) {{
  msgEl.textContent = text || '';
  msgEl.className = 'msg' + (ok ? ' ok' : '');
}}

function renderState(state) {{
  if (state && state.hardware_fingerprint) {{
    document.getElementById('fp').textContent =
      '本机指纹（换机/售后时提供给客服）：' + state.hardware_fingerprint;
  }}
}}

async function refresh() {{
  try {{
    const r = await fetch('/api/license/status');
    const body = await r.json();
    renderState(body && body.state);
  }} catch (e) {{ /* 忽略 */ }}
}}

async function doActivate() {{
  const code = input.value.trim();
  if (!code) {{ showMsg('请输入授权码'); input.focus(); return; }}
  btn.disabled = true; btn.textContent = '正在激活…';
  try {{
    const r = await fetch('/api/license/activate', {{
      method: 'POST',
      headers: {{ 'Content-Type': 'application/json' }},
      body: JSON.stringify({{ authorization_code: code, software_version: '{APP_VERSION}' }}),
    }});
    const body = await r.json();
    renderState(body && body.state);
    showMsg((body && body.message) || (body && body.ok ? '激活成功' : '激活失败'), !!(body && body.ok));
  }} catch (e) {{
    showMsg('激活失败：' + e);
  }} finally {{
    btn.disabled = false; btn.textContent = '激 活';
  }}
}}

input.addEventListener('keydown', e => {{ if (e.key === 'Enter') doActivate(); }});
refresh();
</script>
</body>
</html>"""
