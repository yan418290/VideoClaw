"""豆包免费版服务托管器（VideoClaw 后端侧）。

职责：
1. 按配置在 127.0.0.1 上拉起 / 探活 / 停止 vendored ``doubao_free.server`` 子进程。
2. 为后端其它模块与前端提供受限的服务代理（只暴露安全端点，不透传 /auth/eval 等危险接口）。
3. 维护运行时状态（pid、日志尾部、最近错误），供配置页展示与排障。

浏览器登录态沿用 vendored 的 ``~/.doubao_browser`` 用户目录，因此重启进程不会掉登录。
"""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
# 运行时状态（日志/pid/浏览器数据）放在用户数据目录下，升级安装不会丢登录态。
try:
    from config import settings as _settings

    RUNTIME_DIR = Path(_settings.TEMP_DIR) / "doubao_free"
except Exception:  # pragma: no cover - 兜底：独立调试本模块时
    RUNTIME_DIR = BACKEND_DIR / "temp" / "doubao_free"
LOG_PATH = RUNTIME_DIR / "server.log"
PID_PATH = RUNTIME_DIR / "server.pid"
# 记录子进程是否以「可见窗口」模式启动。上游 /health 的 headless 字段只是
# browser_client.switch_mode 改过的内存值，与 chrome 实际启动参数无关，
# 不能当窗口真实存在与否的依据，所以自己落一个标记。
HEADED_FLAG_PATH = RUNTIME_DIR / "browser_headed.flag"

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 9190
DEFAULT_TOKEN = "doubao-free-local"

# 允许后端/前端透传的服务端点白名单（其余一律拒绝，尤其是 /auth/eval 任意 JS 注入）。
_ALLOWED_PREFIXES = (
    "/health",
    "/v1/models",
    "/v1/chat/completions",
    "/v1/images/generations",
    "/v1/images/edits",
    "/v1/images/upload",
    "/v1/video/generations",
    "/v1/audio/generations",
    "/v1/session/qr-login",
    "/admin/api/status",
    "/admin/api/browser/status",
    "/admin/api/logs",
    "/admin/api/media/recent",
    "/admin/api/cookies/import",
    "/admin/api/accounts",
    # 豆包风控（upstream_code 710022002）处置：需要人工在可见窗口里过滑块，
    # 否则设置页只能看到一句「连通失败」而无任何自救入口。
    "/admin/api/browser/mode",
    "/admin/api/browser/force-window",
    "/admin/api/browser/screenshot",
    "/admin/api/accounts/clear_captcha",
)


def default_settings() -> Dict[str, Any]:
    """免费版服务的默认配置段。"""
    return {
        "enabled": False,
        "auto_start": False,
        "host": DEFAULT_HOST,
        "port": DEFAULT_PORT,
        "api_key": DEFAULT_TOKEN,
        "headless": "true",
        "browser_data": "",
        "rpm_limit": 20,
        "request_timeout": 300,
        "strip_watermark": True,
        "strip_video_watermark": True,
        "auto_delete_conv": True,
    }


def _headless_env(value: Any) -> str:
    """把 doubao_free.headless 配置翻译成 DOUBAO_HEADLESS 环境变量。

    上游 `browser_client.resolve_headless_mode` 在 Windows 上把 'auto' 解析成
    「显示窗口」，于是点「启动服务」会弹出一个 Chrome 窗口。VideoClaw 后端是常驻
    Web 服务，这里默认静默后台运行，只有显式配成 false / window 才允许弹窗
    （人工过验证码时才需要）。
    """
    v = str(value if value is not None else "true").strip().lower()
    return "false" if v in ("false", "0", "no", "window", "headed") else "true"


def _is_loopback(host: str) -> bool:
    h = (host or "").strip().lower()
    return h in ("127.0.0.1", "localhost", "::1", "0.0.0.0")


class DoubaoFreeManager:
    """单例式子进程托管器。"""

    def __init__(self) -> None:
        self._proc: Optional[subprocess.Popen] = None
        self._lock = asyncio.Lock()
        self._last_error: str = ""
        self._started_at: float = 0.0
        self._adopted: bool = False
        # 子进程当前是否以「可见窗口（有头）」模式运行。上游的 browser/mode 与
        # force-window 两个接口在页面存活时只改内存值、不会重启浏览器，因此真正要
        # 放窗口出来只能靠带 DOUBAO_HEADLESS=false 重启子进程，本标记即该意图的记录。
        self._headed: bool = False
        self._mode_switching: bool = False
        self._mode_switch_at: float = 0.0
        # 正在等用户在可见窗口里扫码/过滑块（由按钮置位，拿到登录信息后自动清零）
        self._await_human: bool = False
        self._human_deadline: float = 0.0
        self._watchdog: Optional["asyncio.Task"] = None
        self._window_task: Optional["asyncio.Task"] = None
        # idle / preparing / open / closing / failed
        self._window_state: str = "idle"

    # ── 配置 ────────────────────────────────────────────────

    def settings(self) -> Dict[str, Any]:
        cfg = default_settings()
        try:
            from config import load_config

            raw = load_config().get("doubao_free") or {}
            if isinstance(raw, dict):
                cfg.update({k: v for k, v in raw.items() if v is not None})
        except Exception as exc:  # noqa: BLE001 - 配置缺失不应导致托管器不可用
            self._last_error = f"读取 doubao_free 配置失败: {exc}"
        if not _is_loopback(str(cfg.get("host"))):
            # 逆向服务承载真实豆包登录态，禁止对外网卡监听。
            cfg["host"] = DEFAULT_HOST
        return cfg

    @property
    def host(self) -> str:
        return str(self.settings().get("host") or DEFAULT_HOST)

    @property
    def port(self) -> int:
        try:
            return int(self.settings().get("port") or DEFAULT_PORT)
        except (TypeError, ValueError):
            return DEFAULT_PORT

    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def api_base(self) -> str:
        return f"{self.base_url()}/v1"

    def token(self) -> str:
        return str(self.settings().get("api_key") or DEFAULT_TOKEN)

    # ── 生命周期 ────────────────────────────────────────────

    def _process_alive(self) -> bool:
        proc = self._proc
        return bool(proc and proc.poll() is None)

    def _saved_pid(self) -> int:
        try:
            return int(PID_PATH.read_text(encoding="utf-8").strip())
        except Exception:  # noqa: BLE001
            return 0

    def _clear_pid(self) -> None:
        try:
            PID_PATH.unlink(missing_ok=True)
        except Exception:  # noqa: BLE001
            pass

    def _build_env(self, cfg: Dict[str, Any]) -> Dict[str, str]:
        env = os.environ.copy()
        env["PYTHONPATH"] = os.pathsep.join(
            [str(BACKEND_DIR)] + ([env.get("PYTHONPATH", "")] if env.get("PYTHONPATH") else [])
        )
        env["DOUBAO_HOST"] = str(cfg.get("host") or DEFAULT_HOST)
        env["DOUBAO_PORT"] = str(int(cfg.get("port") or DEFAULT_PORT))
        env["DOUBAO_API_KEY"] = str(cfg.get("api_key") or DEFAULT_TOKEN)
        env["DOUBAO_RPM_LIMIT"] = str(cfg.get("rpm_limit") or 20)
        env["DOUBAO_HEADLESS"] = "false" if self._headed else _headless_env(cfg.get("headless"))
        env["DOUBAO_STRIP_WATERMARK"] = "true" if cfg.get("strip_watermark", True) else "false"
        env["DOUBAO_STRIP_WATERMARK_VIDEO"] = (
            "true" if cfg.get("strip_video_watermark", True) else "false"
        )
        env["DOUBAO_AUTO_DELETE_CONV"] = "true" if cfg.get("auto_delete_conv", True) else "false"
        env["DOUBAO_AUTO_OPEN_BROWSER"] = "false"
        env["DOUBAO_AUTO_OPEN"] = "false"
        env["DOUBAO_ALLOW_UNPROTECTED_BIND"] = "false"
        # 登录态（浏览器 Profile）默认落在项目内 temp/doubao_free/browser_data：
        # vendored 服务缺省会写到 ~/.doubao_browser，一是脱离项目难以清理，二是在
        # 受限环境下该目录不可写会导致浏览器直接启动失败（表现为服务一直不 ready）。
        browser_data = str(cfg.get("browser_data") or "").strip()
        if not browser_data:
            browser_data = str(RUNTIME_DIR / "browser_data")
        try:
            Path(browser_data).mkdir(parents=True, exist_ok=True)
        except OSError:  # noqa: BLE001 - 交由服务启动日志暴露
            pass
        env["DOUBAO_BROWSER_DATA"] = browser_data
        return env

    def _spawn(self, cfg: Dict[str, Any]) -> subprocess.Popen:
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        log_fh = open(LOG_PATH, "a", encoding="utf-8", errors="replace")
        creationflags = 0
        if os.name == "nt":
            # 后台静默托管：既不分配控制台窗口，也不新建进程组以外的可见窗口。
            creationflags = (
                subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW  # type: ignore[attr-defined]
            )
        proc = subprocess.Popen(
            [sys.executable, "-m", "doubao_free.server"],
            cwd=str(BACKEND_DIR),
            env=self._build_env(cfg),
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            creationflags=creationflags,
        )
        log_fh.close()
        PID_PATH.write_text(str(proc.pid), encoding="utf-8")
        try:
            if self._headed:
                HEADED_FLAG_PATH.write_text(str(proc.pid), encoding="utf-8")
            elif HEADED_FLAG_PATH.exists():
                HEADED_FLAG_PATH.unlink()
        except OSError:  # noqa: BLE001 - 标记丢失只会让状态显示偏保守
            pass
        return proc

    async def probe(self, timeout: float = 2.0) -> Dict[str, Any]:
        """请求 /health；服务不在线时返回空 dict。"""
        url = f"{self.base_url()}/health"
        headers = {"Authorization": f"Bearer {self.token()}"}
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.get(url, headers=headers)
            if resp.status_code >= 500:
                return {}
            data = resp.json()
            return data if isinstance(data, dict) else {}
        except Exception:  # noqa: BLE001
            return {}

    def probe_sync(self, timeout: float = 1.5) -> Dict[str, Any]:
        """同步探活：生成链路（LLM / 图片 / 视频客户端）是同步调用，不能依赖事件循环。"""
        url = f"{self.base_url()}/health"
        headers = {"Authorization": f"Bearer {self.token()}"}
        try:
            with httpx.Client(timeout=timeout, trust_env=False) as client:
                resp = client.get(url, headers=headers)
            if resp.status_code >= 500:
                return {}
            data = resp.json()
            return data if isinstance(data, dict) else {}
        except Exception:  # noqa: BLE001
            return {}

    def ensure_running(self, wait_seconds: float = 90.0) -> bool:
        """同步保证服务可用；未启用或拉起失败返回 False，由调用方决定降级策略。"""
        if self.probe_sync().get("live"):
            return True
        cfg = self.settings()
        if not cfg.get("enabled", False):
            self._last_error = "豆包免费版未启用"
            return False
        if not self._process_alive():
            saved = self._saved_pid()
            if saved and saved != os.getpid():
                # 另一进程（如已托管的实例）可能正在监听，先等它就绪再决定是否重开。
                for _ in range(3):
                    time.sleep(1.0)
                    if self.probe_sync().get("live"):
                        return True
            try:
                self._proc = self._spawn(cfg)
            except Exception as exc:  # noqa: BLE001
                self._proc = None
                self._last_error = f"启动子进程失败: {exc}"
                return False
            self._adopted = False
            self._started_at = time.time()
        deadline = time.time() + max(10.0, wait_seconds)
        while time.time() < deadline:
            time.sleep(1.0)
            proc = self._proc
            if proc is not None and proc.poll() is not None:
                self._last_error = f"服务进程异常退出（code={proc.returncode}），日志：{LOG_PATH}"
                self._proc = None
                self._clear_pid()
                return False
            if self.probe_sync().get("live"):
                self._last_error = ""
                return True
        self._last_error = "服务在限定时间内未就绪，请查看日志"
        return False

    async def start(self, *, wait_seconds: float = 90.0) -> Dict[str, Any]:
        """启动服务；已在运行则直接复用。返回最新状态。"""
        async with self._lock:
            cfg = self.settings()
            if not cfg.get("enabled", False):
                self._last_error = "免费版未启用（请先在配置页打开 doubao_free.enabled）"
                return await self.status()

            existing = await self.probe(timeout=1.5)
            if existing.get("live"):
                self._adopted = not self._process_alive()
                if self._adopted:
                    # 接管别的进程留下的服务时，窗口模式只能靠落盘标记还原。
                    self._headed = HEADED_FLAG_PATH.exists()
                self._started_at = self._started_at or time.time()
                return await self.status()

            if self._process_alive():
                await self._kill_process(self._proc.pid)  # type: ignore[union-attr]
                self._proc = None

            try:
                self._proc = await asyncio.to_thread(self._spawn, cfg)
            except Exception as exc:  # noqa: BLE001
                self._proc = None
                self._last_error = f"启动子进程失败: {exc}"
                return await self.status()

            self._adopted = False
            self._started_at = time.time()
            deadline = time.time() + wait_seconds
            seen_live = False
            while time.time() < deadline:
                await asyncio.sleep(1.0)
                if self._proc.poll() is not None:
                    self._last_error = (
                        f"服务进程异常退出（code={self._proc.returncode}），"
                        f"请查看日志 {LOG_PATH}"
                    )
                    self._proc = None
                    self._clear_pid()
                    break
                health = await self.probe(timeout=2.0)
                if health.get("live"):
                    seen_live = True
                    break
            if seen_live:
                self._last_error = ""
            elif not self._last_error:
                self._last_error = "服务在限定时间内未就绪，请查看日志"
            return await self.status()

    async def _kill_process(self, pid: int) -> None:
        if not pid:
            return
        try:
            if os.name == "nt":
                await asyncio.to_thread(
                    subprocess.run,
                    ["taskkill", "/PID", str(pid), "/T", "/F"],
                    capture_output=True,
                )
            else:
                proc = await asyncio.create_subprocess_exec(
                    "pkill", "-TERM", "-P", str(pid), stdout=asyncio.subprocess.DEVNULL
                )
                await asyncio.wait_for(proc.wait(), timeout=5)
                os.kill(pid, 15)
        except Exception as exc:  # noqa: BLE001
            self._last_error = f"停止进程 {pid} 失败: {exc}"
        self._clear_pid()

    async def _terminate(self) -> None:
        """终止托管进程与 PID，**不动人工窗口状态**（调用方需持有 ``self._lock``）。

        开关人工窗口只能靠重启子进程实现（上游切换模式是空转），所以「重启」既要是
        真的重启进程，又不能顺手把用户刚点开的窗口意图抹掉，故与 ``stop()`` 分开。
        """
        targets: List[int] = []
        if self._proc is not None:
            targets.append(self._proc.pid)
        saved = self._saved_pid()
        if saved and saved not in targets:
            targets.append(saved)
        for pid in targets:
            await self._kill_process(pid)
        self._proc = None
        self._adopted = False

    def _cancel_window_tasks(self) -> None:
        for task in (self._watchdog, self._window_task):
            if task is not None and not task.done():
                task.cancel()
        self._watchdog = None
        self._window_task = None

    async def stop(self) -> Dict[str, Any]:
        """停止由本进程托管的服务（外部已启动的同端口进程不会被误杀）。"""
        async with self._lock:
            await self._terminate()
            self._await_human = False
            self._headed = False
            self._window_state = "idle"
            self._cancel_window_tasks()
            return await self.status()

    async def restart(self) -> Dict[str, Any]:
        """重启服务，保留「可见窗口」意图，否则切窗时窗口会自己关掉。"""
        async with self._lock:
            await self._terminate()
        await asyncio.sleep(0.5)
        return await self.start()

    # ── 状态 ────────────────────────────────────────────────

    async def _bring_window_forward(self) -> None:
        """让已存在的可见窗口置顶并自动点「登录」（上游在这一步是有效的）。

        仅在 ``_headed`` 为真、窗口确实存在时调用：上游 ``force-window`` 内部走的
        ``switch_mode(headless=False)`` 在页面存活时只 ``bring_to_front()`` 就返回，
        既能真的置顶，也顺手把未登录页的「登录」按钮点上，省掉用户手动找入口。
        """
        try:
            await self.request(
                "POST", "/admin/api/browser/force-window", json_body={}, timeout=90.0
            )
        except Exception:  # noqa: BLE001 - 置顶失败不影响窗口已经可见
            pass

    async def _apply_headed(self, headed: bool) -> bool:
        """按目标模式重启子进程（唯一能让窗口真开/真关的手段）。返回服务是否就绪。"""
        self._mode_switching = True
        self._mode_switch_at = time.time()
        self._headed = bool(headed)
        try:
            await self.restart()
            health = await self.probe(timeout=5.0)
            if not health.get("live"):
                self._last_error = (
                    self._last_error
                    or f"{'打开' if headed else '收回'}豆包窗口失败：服务未能就绪，请查看运行日志"
                )
                return False
            if headed:
                await self._bring_window_forward()
            self._last_error = ""
            return True
        except Exception as exc:  # noqa: BLE001
            self._last_error = f"{'打开' if headed else '收回'}豆包窗口失败：{exc}"
            return False
        finally:
            self._mode_switching = False
            self._mode_switch_at = time.time()

    async def open_human_window(self) -> Dict[str, Any]:
        """配置页「打开豆包窗口扫码登录」按钮：以可见窗口模式重启服务。

        两个必须如此的原因：
        1. 上游 ``force-window`` / ``browser/mode`` 都走 ``switch_mode``，而它在页面存活
           时改完内存值就 ``return True``，不会重启浏览器——调多少遍都不会有窗口弹出。
           唯一能真放出窗口的办法是带 ``DOUBAO_HEADLESS=false`` 重新拉起子进程。
        2. 重启要 20~60 秒，若在请求里 await 到底，前端只会长时间转圈。这里立刻返回，
           进度通过 ``status()`` 的 ``human_window_state`` 实时反馈（preparing→open）。
        """
        cfg = self.settings()
        if not cfg.get("enabled", False):
            return {
                "ok": False,
                "error": "免费版未启用：请先勾选「启用」并点击页面底部的「保存配置」",
            }
        task = self._window_task
        if self._window_state in ("preparing", "closing") or (
            task is not None and not task.done()
        ):
            return {"ok": True, "state": self._window_state, "already_running": True}
        if self._mode_switching:
            return {"ok": True, "state": self._window_state or "preparing", "already_running": True}

        self._await_human = True
        self._human_deadline = time.time() + 20 * 60.0
        self._window_state = "preparing"
        try:
            self._window_task = asyncio.create_task(self._prepare_human_window())
        except RuntimeError:  # 无事件循环时退化为同步执行
            self._window_task = None
            ok = await self._apply_headed(True)
            if not ok:
                self._window_state = "failed"
                self._await_human = False
                return {"ok": False, "error": self._last_error}
            self._window_state = "open"
            self._ensure_watchdog()
        return {"ok": True, "state": self._window_state}

    async def set_human_window(self, headed: bool) -> Dict[str, Any]:
        """备用切窗按钮：显式要求可见窗口 / 收回静默后台。

        不透传上游 ``/admin/api/browser/mode``——它在页面存活时是空转的（改了内存值就
        返回成功，浏览器并不会真的重建），传过去只会让前端显示「已切换」而什么都没有发生。
        """
        if headed:
            return await self.open_human_window()
        self._await_human = False
        if not self._headed:
            self._window_state = "idle"
            return {"ok": True, "state": "idle"}
        self._window_state = "closing"
        try:
            asyncio.create_task(self._close_human_window())
        except RuntimeError:
            await self._close_human_window()
        return {"ok": True, "state": self._window_state}

    async def _prepare_human_window(self) -> None:
        """后台把服务切到「可见窗口」模式，成功后挂上登录守护。"""
        if not self._headed:
            ok = await self._apply_headed(True)
        else:
            # 已经是窗口模式（例如服务刚被重启过），只需置顶并自动点「登录」。
            await self.ensure_ready()
            health = await self.probe(timeout=5.0)
            ok = bool(health.get("live"))
            if ok:
                await self._bring_window_forward()
            else:
                ok = await self._apply_headed(True)
        if not ok:
            self._window_state = "failed"
            self._await_human = False
            return
        self._window_state = "open"
        self._ensure_watchdog()

    def _ensure_watchdog(self) -> None:
        """窗口开着时挂一个后台守护，前端把配置页关掉也能自动收窗。"""
        task = self._watchdog
        if task is not None and not task.done():
            return
        try:
            self._watchdog = asyncio.create_task(self._watch_human_login())
        except RuntimeError:  # 无事件循环（同步调用路径）时放弃守护
            self._watchdog = None

    async def _watch_human_login(self) -> None:
        """盯登录态：连续两次确认已登录（Cookie 已落 Profile）就自动关浏览器。

        要求连续命中是为了躲开上游在页面跳转 / 服务重启瞬间回报的抖动，否则会关掉一个
        其实还没真正登录成功的窗口，用户只能从头再扫一遍。
        """
        hits = 0
        try:
            while self._await_human and time.time() < self._human_deadline:
                await asyncio.sleep(3.0)
                if self._mode_switching:
                    continue
                health = await self.probe(timeout=3.0)
                if not health.get("live"):
                    continue
                if health.get("logged_in") and not health.get("needs_captcha"):
                    hits += 1
                    if hits < 2:
                        continue
                    self._await_human = False
                    await self._close_human_window()
                    return
                hits = 0
            # 超时：用户可能还在扫，窗口保留，只是不再自动收窗。
            self._await_human = False
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - 守护失败不影响主流程
            return
        finally:
            self._watchdog = None

    async def _close_human_window(self) -> None:
        """拿到登录信息后自动关掉浏览器，回到静默后台（以无头模式重启服务）。"""
        cfg = self.settings()
        if _headless_env(cfg.get("headless")) != "true":
            return  # 配置本身就要常驻窗口，不替用户关
        if not self._headed:
            self._window_state = "idle"
            return
        self._window_state = "closing"
        ok = await self._apply_headed(False)
        self._window_state = "idle" if ok else "failed"

    async def _sync_human_window(self, health: Dict[str, Any], cfg: Dict[str, Any]) -> None:
        """状态轮询里的兜底：窗口开着且已登录，但守护任务不在了，就补一次自动收窗。

        这里**只关不开**：开窗由按钮显式触发，点「启动服务」才不会被莫名其妙弹出浏览器。
        窗口在不在以 ``self._headed`` 为准——上游 ``/health`` 的 ``headless`` 只是
        ``switch_mode`` 改过的内存值，与实际启动参数无关（实测 chrome 带 --headless
        时它仍回报 headless=false），拿它当依据会误判。
        """
        if not health.get("live") or self._mode_switching:
            return
        if not self._headed:
            if self._window_state == "open":
                self._window_state = "idle"
            return
        if self._watchdog is not None and not self._watchdog.done():
            return  # 守护任务在跑，交给它统一处理，避免重复重启
        if health.get("logged_in") and not health.get("needs_captcha"):
            self._await_human = False
            # 不 await：重启要几十秒，会卡住前端状态轮询。
            asyncio.create_task(self._close_human_window())

    async def status(self) -> Dict[str, Any]:
        cfg = self.settings()
        health = await self.probe(timeout=2.0)
        await self._sync_human_window(health, cfg)
        running = self._process_alive() or bool(health.get("live"))
        deps = await asyncio.to_thread(self._check_dependencies)
        port_busy = False
        if not health.get("live"):
            port_busy = await asyncio.to_thread(self._port_in_use, int(cfg.get("port") or DEFAULT_PORT))
        return {
            "enabled": bool(cfg.get("enabled")),
            "auto_start": bool(cfg.get("auto_start")),
            "running": running,
            "managed": self._process_alive(),
            "adopted": self._adopted and running,
            "pid": (self._proc.pid if self._process_alive() else self._saved_pid()) or 0,
            "host": cfg.get("host"),
            "port": cfg.get("port"),
            "base_url": self.base_url(),
            "api_base": self.api_base(),
            "strip_watermark": bool(cfg.get("strip_watermark", True)),
            "strip_video_watermark": bool(cfg.get("strip_video_watermark", True)),
            "headless": cfg.get("headless"),
            # 实际生效的后台模式（auto 在托管场景下按无头处理，见 _headless_env）
            "background": _headless_env(cfg.get("headless")) == "true",
            "live": bool(health.get("live")),
            "ready": bool(health.get("ready")),
            "logged_in": bool(health.get("logged_in")),
            "needs_captcha": bool(health.get("needs_captcha")),
            # 上游官方登录入口是「受管浏览器窗口内扫码」，因此这里告诉前端：
            # 现在是否需要人工去窗口里操作，以及托管层是否已为人工把窗口切到可见。
            "needs_human_login": bool(health.get("live"))
            and ((not health.get("logged_in")) or bool(health.get("needs_captcha"))),
            "human_window": bool(self._headed),
            # idle / preparing / open / closing / failed，供按钮实时反馈进度
            "human_window_state": self._window_state,
            "awaiting_human": bool(self._await_human),
            "consecutive_failures": health.get("consecutive_failures", 0),
            "startup_error": health.get("startup_error", "") or "",
            # 上游回报的 headless 只是 switch_mode 改过的内存值，和实际启动参数无关，
            # 统一回报托管层真正下发的模式（服务未运行则为未知）。
            "headless_actual": None if not health.get("live") else (not self._headed),
            "browser_name": health.get("browser_name", "") or "",
            "port_in_use": port_busy,
            "dependencies": deps,
            "uptime": max(0, int(time.time() - self._started_at)) if self._started_at else 0,
            "last_error": self._last_error,
            "log_path": str(LOG_PATH),
            "log_tail": self._read_log_tail(),
        }

    @staticmethod
    def _port_in_use(port: int) -> bool:
        import socket

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(0.5)
            return sock.connect_ex(("127.0.0.1", port)) == 0

    @staticmethod
    def _check_dependencies() -> Dict[str, Any]:
        out: Dict[str, Any] = {}
        for mod in ("playwright", "playwright_stealth", "httpx", "uvicorn", "fastapi", "aiohttp"):
            try:
                __import__(mod)
                out[mod] = True
            except Exception:  # noqa: BLE001
                out[mod] = False
        browser = DoubaoFreeManager._find_browser()
        out["chromium"] = bool(browser.get("ok"))
        out["browser_source"] = browser.get("source", "")
        return out

    # 与 vendored browser_client 的启动候选链保持一致：
    # Playwright 内置 Chromium → 系统 Chrome → 系统 Edge（Windows 必预装）
    _SYSTEM_BROWSER_PATHS = (
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    )

    @classmethod
    def _find_browser(cls) -> Dict[str, Any]:
        """探测是否存在可用的 Chromium 系浏览器（不实际启动，避免拖慢状态接口）。

        只看内置内核会把「系统已装 Chrome / Edge」的正常环境误报成缺依赖，
        vendored 服务本身支持 channel=chrome/msedge 回退，因此这里一并认可。
        """
        try:
            from playwright.sync_api import sync_playwright

            with sync_playwright() as pw:
                try:
                    bundled = Path(str(pw.chromium.executable_path or ""))
                except Exception:  # noqa: BLE001
                    bundled = Path("")
                if bundled.is_file():
                    return {"ok": True, "source": f"Playwright 内置 Chromium（{bundled.parent.name}）"}
        except Exception:  # noqa: BLE001
            pass
        for candidate in cls._SYSTEM_BROWSER_PATHS:
            if Path(candidate).is_file():
                channel = "chrome" if candidate.endswith("chrome.exe") else "msedge"
                return {"ok": True, "source": f"系统浏览器 {channel}（{candidate}）"}
        return {"ok": False, "source": ""}

    @staticmethod
    def _read_log_tail(lines: int = 40) -> str:
        try:
            if not LOG_PATH.exists():
                return ""
            content = LOG_PATH.read_text(encoding="utf-8", errors="replace")
            return "\n".join(content.splitlines()[-lines:])
        except Exception:  # noqa: BLE001
            return ""

    # ── 请求代理 ────────────────────────────────────────────

    @staticmethod
    def is_allowed_path(path: str) -> bool:
        parsed = urlparse(path if path.startswith("/") else f"/{path}")
        target = parsed.path or "/"
        if target in ("/", "/admin"):
            return False
        return any(target == p or target.startswith(p) for p in _ALLOWED_PREFIXES)

    async def request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        params: Optional[Dict[str, Any]] = None,
        timeout: Optional[float] = None,
    ) -> Dict[str, Any]:
        """受限转发：仅允许白名单端点，自动附带本机 token。"""
        if not self.is_allowed_path(path):
            raise PermissionError(f"端点不在免费版代理白名单内: {path}")
        cfg = self.settings()
        to = float(timeout or cfg.get("request_timeout") or 300)
        url = f"{self.base_url()}{path if path.startswith('/') else '/' + path}"
        headers = {"Authorization": f"Bearer {self.token()}"}
        async with httpx.AsyncClient(timeout=to) as client:
            resp = await client.request(method.upper(), url, json=json_body, params=params, headers=headers)
        ctype = resp.headers.get("content-type", "")
        if "application/json" in ctype:
            payload = resp.json()
        else:
            payload = {"text": resp.text[:2000]}
        return {"status_code": resp.status_code, "ok": resp.status_code < 400, "data": payload}

    async def request_bytes(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        timeout: Optional[float] = None,
    ) -> tuple[bytes, str, int]:
        """二进制转发（浏览器截图返回 PNG，不能走 request() 的文本分支）。"""
        if not self.is_allowed_path(path):
            raise PermissionError(f"端点不在免费版代理白名单内: {path}")
        to = float(timeout or 20)
        url = f"{self.base_url()}{path if path.startswith('/') else '/' + path}"
        headers = {"Authorization": f"Bearer {self.token()}"}
        async with httpx.AsyncClient(timeout=to) as client:
            resp = await client.request(method.upper(), url, params=params, headers=headers)
        return resp.content, resp.headers.get("content-type", "application/octet-stream"), resp.status_code

    async def ensure_ready(self) -> None:
        """生成链路调用前的兜底：未启动则自动拉起。"""
        cfg = self.settings()
        if not cfg.get("enabled"):
            return
        health = await self.probe(timeout=1.5)
        if not health.get("live"):
            await self.start()


_manager: Optional[DoubaoFreeManager] = None


def get_manager() -> DoubaoFreeManager:
    global _manager
    if _manager is None:
        _manager = DoubaoFreeManager()
    return _manager


async def shutdown() -> None:
    """后端退出时回收由自己拉起的子进程，避免留下孤儿服务。"""
    if _manager is None:
        return
    try:
        await _manager.stop()
    except Exception:  # noqa: BLE001
        pass


def ensure_available(wait_seconds: float = 90.0) -> bool:
    """同步就绪保证，供 LLM / 图片 / 视频等同步生成链路调用。"""
    return get_manager().ensure_running(wait_seconds=wait_seconds)


__all__ = [
    "DoubaoFreeManager",
    "get_manager",
    "shutdown",
    "ensure_available",
    "default_settings",
    "LOG_PATH",
    "RUNTIME_DIR",
]
