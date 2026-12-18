'use client';

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Loader2,
  Play,
  Power,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Square,
  Upload,
  Zap,
} from 'lucide-react';
import { notifyError } from '@/lib/notify';
import {
  beginQrLogin,
  clearCaptchaMark,
  fetchBrowserScreenshot,
  fetchDoubaoFreeLogs,
  fetchDoubaoFreeStatus,
  importCookies,
  openVerificationWindow,
  pollQrLogin,
  restartDoubaoFree,
  startDoubaoFree,
  stopDoubaoFree,
  testDoubaoFree,
  type DoubaoFreeStatus,
  type FreeCategory,
  type ServiceTestResult,
} from '@/lib/doubaoFreeApi';
import {
  FREE_MODEL_DEFAULTS,
  errorMessage,
  getValue,
  setValue,
  type Category,
  type ConfigTree,
} from './constants';

type FreeSectionProps = {
  config: ConfigTree;
  setConfig: Dispatch<SetStateAction<ConfigTree>>;
  sectionOpen: boolean;
  setSectionOpen: Dispatch<SetStateAction<boolean>>;
};

export default function FreeSection({ config, setConfig, sectionOpen, setSectionOpen }: FreeSectionProps) {
  // ===== 全局 API 配置（免费版）：豆包逆向服务托管 + 去水印接管 =====
  const [freeStatus, setFreeStatus] = useState<DoubaoFreeStatus | null>(null);
  const [freeBusy, setFreeBusy] = useState('');
  const [freeError, setFreeError] = useState('');
  const [qrImage, setQrImage] = useState('');
  const [qrStatus, setQrStatus] = useState('');
  const [qrMessage, setQrMessage] = useState('');
  const [qrPolling, setQrPolling] = useState(false);
  const [cookieText, setCookieText] = useState('');
  const [freeLog, setFreeLog] = useState<string[]>([]);
  const [freeTests, setFreeTests] = useState<Record<string, { running: boolean; result?: ServiceTestResult; error?: string }>>({});
  // 豆包风控（710022002）处置：可见窗口验证 + 页面截图确认
  const [shotUrl, setShotUrl] = useState('');
  const [verifyNote, setVerifyNote] = useState('');

  // 扫码流程进行中时，状态刷新不要用「已登录」覆盖实时的轮询提示。
  const qrPollingRef = useRef(false);

  const applyFreeStatus = useCallback((payload: DoubaoFreeStatus) => {
    setFreeStatus(payload);
    if (payload.service?.logged_in && !qrPollingRef.current) {
      setQrStatus('success');
      setQrMessage('已登录，豆包账号 Cookie 已就绪');
    }
  }, []);

  const refreshDoubaoFree = useCallback(async () => {
    try {
      applyFreeStatus(await fetchDoubaoFreeStatus());
    } catch (e: unknown) {
      setFreeError(errorMessage(e, '读取豆包免费版状态失败'));
    }
  }, [applyFreeStatus]);

  useEffect(() => {
    refreshDoubaoFree();
  }, [refreshDoubaoFree]);

  const freeValue = (key: string, fallback: string | boolean | number) => {
    const stored = getValue(config, `doubao_free.${key}`);
    return stored === undefined ? fallback : stored;
  };
  const setFreeValue = (key: string, value: string | boolean | number) => {
    setConfig(current => setValue(current, `doubao_free.${key}`, value));
  };
  const freeApiValue = (path: string, fallback: string | boolean) => {
    const stored = getValue(config, `free_api.${path}`);
    return stored === undefined ? fallback : stored;
  };
  const setFreeApiValue = (path: string, value: string | boolean) => {
    setConfig(current => setValue(current, `free_api.${path}`, value));
  };

  const runFreeAction = async (action: string, task: () => Promise<unknown>) => {
    setFreeBusy(action);
    setFreeError('');
    try {
      await task();
      await refreshDoubaoFree();
    } catch (e: unknown) {
      setFreeError(errorMessage(e, '豆包免费版操作失败'));
    } finally {
      setFreeBusy('');
    }
  };

  // 启停请求会阻塞到子进程就绪（后端最长等 90s）。这段时间必须持续拉状态，
  // 否则徽标一直停在点击前的值，用户看到的就是「点了没反应」。
  // 空闲时也保持低频轮询，进程被外部杀掉 / 登录态过期能自动纠正。
  const serviceBusy = freeBusy === 'start' || freeBusy === 'stop' || freeBusy === 'restart';
  useEffect(() => {
    if (!serviceBusy && !freeStatus?.service?.running) return;
    let stopped = false;
    const tick = () => {
      fetchDoubaoFreeStatus()
        .then(next => { if (!stopped) setFreeStatus(next); })
        // 轮询每 1.5~8 秒触发一次，失败保持静默，避免 Toast 刷屏
        .catch(() => {});
    };
    tick();
    const timer = window.setInterval(tick, serviceBusy ? 1500 : 8000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [serviceBusy, freeStatus?.service?.running]);

  // 后端启停读的是**已落盘**配置，只改页面上的开关会「点了没反应」，
  // 因此启动/重启前先把当前免费版配置写回（等价于点一次「保存配置」）。
  const persistFreeConfig = async (values: ConfigTree) => {
    const resp = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    });
    if (!resp.ok) throw new Error('保存配置失败，服务未启动');
    const data = await resp.json().catch(() => ({} as Record<string, unknown>));
    const saved = (data as { config?: ConfigTree }).config;
    if (saved && typeof saved === 'object') setConfig(saved);
  };

  const handleFreeService = (action: 'start' | 'stop' | 'restart') => runFreeAction(action, async () => {
    if (action !== 'stop') {
      let values = config;
      if (!getValue(values, 'doubao_free.enabled')) {
        values = setValue(values, 'doubao_free.enabled', true);
        setConfig(values);
      }
      await persistFreeConfig(values);
    }
    if (action === 'start') return startDoubaoFree();
    if (action === 'stop') return stopDoubaoFree();
    return restartDoubaoFree();
  });

  const stopQrPolling = useCallback(() => {
    qrPollingRef.current = false;
    setQrPolling(false);
  }, []);

  const handleQrLogin = () => runFreeAction('qr', async () => {
    setQrStatus('starting');
    setQrMessage('正在向豆包申请登录二维码…');
    setQrImage('');
    const started = await beginQrLogin();
    setQrStatus(started.status || 'starting');
    setQrMessage(started.message || started.error || '');
    if (started.qr_image_base64) {
      setQrImage(started.qr_image_base64);
      setQrStatus(started.status || 'qr_ready');
      setQrMessage(started.message || '请使用豆包 App 扫码，页面会自动检测扫码结果');
      // 用独立开关驱动轮询：服务端第一个轮询结果就是 waiting_scan，
      // 早先按 qrStatus 轮询会立刻把定时器清掉，表现为「扫码后没反应」。
      qrPollingRef.current = true;
      setQrPolling(true);
    }
  });

  // 登录成功后服务端还要把 Cookie 注入浏览器，logged_in 有 1~3 秒延迟，补刷几次。
  const waitForLoggedIn = useCallback(async (attempts = 5) => {
    for (let i = 0; i < attempts; i += 1) {
      try {
        const next = await fetchDoubaoFreeStatus();
        if (next.service?.logged_in) {
          qrPollingRef.current = false;
          setFreeStatus(next);
          return true;
        }
        setFreeStatus(next);
      } catch {
        // 单次失败忽略，下一轮再试
      }
      await new Promise(resolve => window.setTimeout(resolve, 2000));
    }
    return false;
  }, []);

  // 扫码期间轮询登录结果，成功后自动刷新服务状态
  useEffect(() => {
    if (!qrPolling) return;
    let stopped = false;
    let ticks = 0;
    const finish = (status: string, message: string, clearImage = true) => {
      qrPollingRef.current = false;
      setQrPolling(false);
      setQrStatus(status);
      setQrMessage(message);
      if (clearImage) setQrImage('');
    };
    const tick = async () => {
      ticks += 1;
      if (ticks > 150) {
        finish('expired', '二维码等待超时，请重新获取');
        return;
      }
      try {
        const poll = await pollQrLogin();
        if (stopped) return;
        const status = poll.status || 'idle';
        if (status === 'success' || status === 'confirmed') {
          setQrPolling(false);
          qrPollingRef.current = false;
          setQrImage('');
          setQrStatus('success');
          setQrMessage('已确认登录，正在写入豆包会话…');
          const ok = await waitForLoggedIn();
          if (!stopped) {
            setQrMessage(ok
              ? '登录成功，豆包账号 Cookie 已就绪'
              : '已确认登录，但服务还没检测到登录态，请稍等或点「刷新状态」');
          }
          return;
        }
        if (status === 'failed' || status === 'error') {
          finish('failed', poll.error || poll.message || '扫码登录失败，请重新获取二维码');
          return;
        }
        if (status === 'expired') {
          finish('expired', poll.message || '二维码已过期，请重新获取');
          return;
        }
        // waiting_scan / scanned / qr_ready / idle 等中间态：继续轮询并展示进度
        setQrStatus(status);
        setQrMessage(poll.message || poll.error || '正在等待扫码…');
      } catch (e: unknown) {
        if (!stopped) setQrMessage(errorMessage(e, '轮询扫码结果失败，豆包服务可能已停止'));
      }
    };
    tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [qrPolling, waitForLoggedIn]);

  const handleCookieImport = () => runFreeAction('cookies', async () => {
    const raw = cookieText.trim();
    if (!raw) {
      setFreeError('请先粘贴豆包网页版的 Cookie');
      return;
    }
    stopQrPolling();
    const result = await importCookies(raw);
    setCookieText('');
    setFreeError('');
    setQrImage('');
    setQrStatus(result.success ? 'success' : 'failed');
    setQrMessage(result.message || `已导入 ${result.count} 个 Cookie`);
  });

  const handleFreeLog = () => runFreeAction('logs', async () => {
    const data = await fetchDoubaoFreeLogs(120);
    setFreeLog(data.lines || []);
  });

  // 自检失败绝大多数是豆包风控，必须人工在可见浏览器里过一次验证，代码绕不过去。
  const handleOpenVerifyWindow = () => runFreeAction('verify', async () => {
    setVerifyNote('正在以可见窗口模式重启豆包服务，约需 30 秒，请耐心等待窗口弹出…');
    const result = await openVerificationWindow();
    if (result && typeof result.error === 'string') {
      setVerifyNote(result.error);
      return;
    }
    setVerifyNote('窗口正在弹出，请在窗口里点「登录」并用豆包 App 扫码；拿到登录信息后会自动关闭浏览器。');
    setFreeError('');
    const payload = await fetchDoubaoFreeStatus().catch((error) => { notifyError(error, '刷新豆包状态失败'); return null; });
    if (payload) setFreeStatus(payload);
  });

  const handleClearCaptcha = () => runFreeAction('clearcaptcha', async () => {
    const result = await clearCaptchaMark();
    setVerifyNote(result.message || '已尝试解除验证标记');
    const payload = await fetchDoubaoFreeStatus().catch((error) => { notifyError(error, '刷新豆包状态失败'); return null; });
    if (payload) setFreeStatus(payload);
  });

  const handleShot = () => runFreeAction('shot', async () => {
    setVerifyNote('正在抓取托管浏览器当前画面…');
    setShotUrl(await fetchBrowserScreenshot());
    setVerifyNote('');
  });

  const handleFreeTest = (category: FreeCategory) => runFreeAction(`test:${category}`, async () => {
    setFreeTests(current => ({ ...current, [category]: { running: true } }));
    try {
      const result = await testDoubaoFree(category);
      setFreeTests(current => ({ ...current, [category]: { running: false, result } }));
    } catch (e: unknown) {
      setFreeTests(current => ({ ...current, [category]: { running: false, error: errorMessage(e, '自检失败') } }));
    }
  });

  const freeService = freeStatus?.service;
  const freeSummary = freeStatus?.free_api;
  const freeDependencies = freeService?.dependencies;
  const freeMissingDeps: string[] = [];
  if (freeDependencies) {
    if (freeDependencies.playwright === false) freeMissingDeps.push('playwright / playwright-stealth 依赖（backend 目录 uv sync）');
    if (freeDependencies.chromium === false) freeMissingDeps.push('未找到可用浏览器内核（安装 Google Chrome / Microsoft Edge，或在 backend 目录执行 .\\.venv\\Scripts\\python.exe -m playwright install chromium）');
    if (freeDependencies.uvicorn === false || freeDependencies.fastapi === false) freeMissingDeps.push('fastapi / uvicorn 依赖（backend 目录 uv sync）');
  }

  const renderFreeSection = () => {
    const enabled = Boolean(freeValue('enabled', false));
    const running = Boolean(freeService?.running);
    const loggedIn = Boolean(freeService?.logged_in);
    const categories: Category[] = ['text', 'image', 'video'];
    const freeEnabled = Boolean(freeApiValue('enabled', false));
    // 风控标记 + 连续失败都算「需要人工处理」，否则自检失败时页面只有一句红字。
    const needsCaptcha = Boolean(freeService?.needs_captcha) || Number(freeService?.consecutive_failures || 0) > 0;

    // 启停是异步长耗时操作，按钮文案 / 徽标都要跟着 freeBusy 实时变化，
    // 否则用户点了只会觉得「没反应」。
    const pendingLabel = freeBusy === 'start' ? '启动中'
      : freeBusy === 'stop' ? '停止中'
        : freeBusy === 'restart' ? '重启中'
          : '';
    const pending = Boolean(pendingLabel);

    const blocked = Boolean(freeService?.needs_captcha);
    const statusTone = pending
      ? 'border-amber-200 bg-amber-50 text-amber-700'
      : blocked
        ? 'border-red-200 bg-red-50 text-red-700'
        : running && loggedIn
          ? 'border-green-200 bg-green-50 text-green-600'
          : running
            ? 'border-amber-200 bg-amber-50 text-amber-700'
            : 'border-gray-200 bg-gray-50 text-gray-600';

    const statusText = pending
      ? `${pendingLabel} · ${running ? (loggedIn ? '已登录' : '等待服务就绪') : '等待拉起进程'}`
      : running
        ? (blocked ? '运行中 · 已登录 · 需人工安全验证' : (loggedIn ? '运行中 · 已登录' : '运行中 · 未登录'))
        : '未运行';

    // 运行中每 4s 轮询一次，保证进程被外部杀掉 / 登录态过期时页面也能自己纠正。
    const liveTicks = [
      { label: '进程', ok: running, text: freeService?.managed ? '已托管' : (freeService?.adopted ? '已接管' : '未运行') },
      { label: '接口', ok: Boolean(freeService?.live), text: freeService?.live ? '可访问' : '未就绪' },
      { label: '内核', ok: Boolean(freeService?.ready), text: freeService?.ready ? '已就绪' : '未就绪' },
      { label: '登录', ok: loggedIn, text: loggedIn ? '已登录' : '未登录' },
      { label: '验证', ok: !blocked, text: blocked ? '豆包风控待处理' : '正常' },
    ];

    return (
      <section id="free-api" className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <button
            type="button"
            onClick={() => setSectionOpen(current => !current)}
            className="flex min-w-[18rem] flex-1 items-start gap-2 text-left"
          >
            {sectionOpen
              ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
              : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />}
            <span className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-gray-900">全局 API 配置（免费版）</h2>
              <span className="mt-1 block text-xs text-gray-500">
                逆向豆包网页版接口，在本机拉起 doubao2api 服务，图片与视频自动替换为无水印原图。
                开启后除图文创作流水线外，文本 / 图片 / 视频（含数字人口播、短剧）全部走免费版。
              </span>
            </span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${freeEnabled ? 'border-green-200 bg-green-50 text-green-600' : 'border-gray-200 bg-gray-50 text-gray-500'}`}>
              {freeEnabled ? '接管已开启' : '接管未开启'}
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${statusTone}`}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {statusText}
            </span>
            <button
              onClick={refreshDoubaoFree}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新状态
            </button>
            <span className="text-[11px] text-gray-400">{sectionOpen ? '收起' : '展开'}</span>
          </div>
        </div>

        {sectionOpen && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-gray-200 p-4">
            <h3 className="text-sm font-semibold text-gray-800">1. 逆向服务</h3>
            <p className="mt-1 text-xs text-gray-500">黑虎AI创作台 后端在 127.0.0.1 托管该子进程，可随时启停。</p>
            <div className="mt-3 space-y-3">
              <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
                <span>启用豆包免费版服务</span>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={e => setFreeValue('enabled', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
                <span>后端启动时自动拉起</span>
                <input
                  type="checkbox"
                  checked={Boolean(freeValue('auto_start', false))}
                  onChange={e => setFreeValue('auto_start', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-medium text-gray-500">
                  监听地址
                  <input
                    value={String(freeValue('host', '127.0.0.1'))}
                    onChange={e => setFreeValue('host', e.target.value)}
                    placeholder="127.0.0.1"
                    className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal text-gray-700 outline-none focus:border-blue-300"
                  />
                  <span className="text-[11px] font-normal text-gray-400">仅建议本机回环地址</span>
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-gray-500">
                  端口
                  <input
                    value={String(freeValue('port', 9190))}
                    onChange={e => setFreeValue('port', Number(e.target.value) || 9190)}
                    placeholder="9190"
                    className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal text-gray-700 outline-none focus:border-blue-300"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-gray-500">
                浏览器运行模式
                <select
                  value={String(freeValue('headless', 'true')).toLowerCase() === 'false' ? 'false' : 'true'}
                  onChange={e => setFreeValue('headless', e.target.value)}
                  className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal text-gray-700 outline-none focus:border-blue-300"
                >
                  <option value="true">后台无头运行（默认，不弹任何窗口）</option>
                  <option value="false">可见窗口（仅人工过验证码时用）</option>
                </select>
                <span className="text-[11px] font-normal text-gray-400">
                  当前生效：{freeService?.headless_actual === false || freeService?.background === false
                    ? '可见窗口'
                    : '后台无头'}
                  ；改完需点「重启」才生效。
                </span>
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={Boolean(freeBusy)}
                  onClick={() => handleFreeService(running ? 'stop' : 'start')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
                    pending
                      ? 'border-gray-200 bg-gray-200 text-gray-500'
                      : running
                        ? 'border-gray-300 text-gray-600 hover:bg-gray-50'
                        : 'border-green-200 bg-green-50 text-green-600'
                  }`}
                >
                  {pending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : running ? (
                    <Square className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {pendingLabel ? `${pendingLabel}…` : running ? '停止服务' : '启动服务'}
                </button>
                <button
                  disabled={Boolean(freeBusy)}
                  onClick={() => handleFreeService('restart')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                >
                  <Power className="h-3.5 w-3.5" />
                  重启
                </button>
                <button
                  disabled={Boolean(freeBusy)}
                  onClick={handleFreeLog}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  查看日志
                </button>
              </div>
              <p className="text-[11px] text-gray-400">
                点「启动服务」会自动勾选启用并把本页免费版配置写回后端，无需先手动保存；
                若启动失败，下方会直接显示原因，也可点「查看日志」排查。
              </p>
              {freeService ? (
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-600">
                    {liveTicks.map(item => (
                      <span key={item.label} className="inline-flex items-center gap-1">
                        <span className={`h-1.5 w-1.5 rounded-full ${item.ok ? 'bg-emerald-500' : 'bg-gray-400'}`} />
                        {item.label} {item.text}
                      </span>
                    ))}
                    {freeService.pid ? <span>PID {freeService.pid}</span> : null}
                  </div>
                  {freeService.startup_error ? (
                    <p className="mt-1 text-[11px] text-red-600">{freeService.startup_error}</p>
                  ) : null}
                </div>
              ) : null}
              {freeService?.base_url ? (
                <p className="text-xs text-gray-500">
                  服务地址：<code className="rounded bg-gray-100 px-1.5 py-0.5">{freeService.base_url}</code>
                  {freeService.api_key_masked ? ` · 密钥 ${freeService.api_key_masked}` : ''}
                </p>
              ) : null}
              {freeService?.browser_name || freeDependencies?.browser_source ? (
                <p className="text-xs text-emerald-600">
                  浏览器：{freeService?.browser_name || freeDependencies?.browser_source}
                </p>
              ) : null}
              {freeMissingDeps.length ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
                  <p className="font-medium">缺少运行依赖，启动会失败：</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {freeMissingDeps.map(item => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              ) : null}
              {freeService?.last_error ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {freeService.last_error}
                </div>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 p-4">
            <h3 className="text-sm font-semibold text-gray-800">2. 豆包登录</h3>
            <p className="mt-1 text-xs text-gray-500">
              上游官方登录方式：在受管浏览器窗口里用手机【豆包 App】扫码，登录态写进浏览器
              Profile，Cookie 与风控标记都由服务自己维护。点左侧按钮会以「可见窗口」模式重启
              豆包服务并弹出浏览器（约需 30 秒）；拿到登录信息后自动关闭浏览器、回到静默后台。
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                disabled={Boolean(freeBusy)}
                onClick={handleOpenVerifyWindow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-500 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-blue-600 disabled:pointer-events-none disabled:bg-gray-200 disabled:text-gray-500"
              >
                {freeBusy === 'verify' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                打开豆包窗口扫码登录
              </button>
              <button
                disabled={!running || Boolean(freeBusy)}
                onClick={handleQrLogin}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:pointer-events-none disabled:opacity-50"
              >
                {freeBusy === 'qr' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <QrCode className="h-3.5 w-3.5" />}
                {freeBusy === 'qr' ? '申请二维码…' : qrPolling ? '重新获取二维码' : '备用：接口二维码'}
              </button>
              {!running ? (
                <span className="text-xs text-gray-400">需先在左侧启动服务</span>
              ) : null}
              {loggedIn ? (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                  <CheckCircle className="h-3.5 w-3.5" />
                  已登录
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-amber-600">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  未登录，生成会失败
                </span>
              )}
              {(() => {
                const st = freeService?.human_window_state || (freeService?.human_window ? 'open' : 'idle');
                if (st === 'preparing') {
                  return (
                    <span className="inline-flex items-center gap-1 text-xs text-blue-600">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      正在以可见窗口模式重启豆包服务…
                    </span>
                  );
                }
                if (st === 'closing') {
                  return (
                    <span className="inline-flex items-center gap-1 text-xs text-blue-600">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      已拿到登录信息，正在关闭浏览器…
                    </span>
                  );
                }
                if (st === 'open') {
                  return <span className="text-xs text-gray-500">窗口已弹出，请在窗口里完成扫码</span>;
                }
                if (st === 'failed') {
                  return <span className="text-xs text-red-600">窗口未能弹出，请展开运行日志查看原因</span>;
                }
                return null;
              })()}
            </div>
            {qrImage ? (
              <div className="mt-3 flex items-start gap-3">
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrImage.startsWith('data:') ? qrImage : `data:image/png;base64,${qrImage}`}
                    alt="豆包登录二维码"
                    className="h-40 w-40 rounded-lg border border-gray-200"
                  />
                  {qrStatus === 'scanned' || qrStatus === 'confirmed' ? (
                    <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-white/80 text-center text-[11px] text-gray-700">
                      手机上点「确认登录」
                    </div>
                  ) : null}
                </div>
                <div className="max-w-[13rem] space-y-1">
                  <p className="inline-flex items-start gap-1 text-xs text-gray-600">
                    {qrPolling ? <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" /> : null}
                    <span>{qrMessage || '请扫码并确认授权'}</span>
                  </p>
                  <p className="text-[11px] text-gray-400">
                    接口二维码走豆包 passport 独立会话，120 秒内有效，每 2 秒自动检测。
                    若长时间停在「等待扫码」，说明豆包没有回调这条通道，请改用窗口登录。
                  </p>
                </div>
              </div>
            ) : qrMessage ? (
              <p className="mt-3 inline-flex items-start gap-1 text-xs text-gray-500">
                {qrPolling ? <Loader2 className="mt-0.5 h-3.5 w-3.5 animate-spin" /> : null}
                <span>{qrMessage}</span>
              </p>
            ) : null}
            <div className="mt-4 space-y-2">
              <textarea
                value={cookieText}
                onChange={e => setCookieText(e.target.value)}
                rows={3}
                placeholder='粘贴 Cookie 字符串（或 JSON 数组）'
                className="w-full resize-y rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-xs text-gray-700 outline-none focus:border-blue-300"
              />
              <button
                disabled={!running || Boolean(freeBusy)}
                onClick={handleCookieImport}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                导入 Cookie
              </button>
            </div>
          </div>
        </div>
        )}

        {sectionOpen && (
        <div className="mt-4 rounded-xl border border-gray-200 p-4">
          <h3 className="text-sm font-semibold text-gray-800">3. 去水印</h3>
          <p className="mt-1 text-xs text-gray-500">
            在生成源头替换为无水印原图：图片取 creation 的原始直链，视频经 aispace 换取下载直链。
            去水印失败时自动退回带水印地址并在资产中标注，不会中断生成。
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
              <span>图片去水印</span>
              <input
                type="checkbox"
                checked={Boolean(freeValue('strip_watermark', true))}
                onChange={e => setFreeValue('strip_watermark', e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
              <span>视频去水印</span>
              <input
                type="checkbox"
                checked={Boolean(freeValue('strip_video_watermark', true))}
                onChange={e => setFreeValue('strip_video_watermark', e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm text-gray-700">
              <span>会话即用即焚（生成后自动删除）</span>
              <input
                type="checkbox"
                checked={Boolean(freeValue('auto_delete_conv', true))}
                onChange={e => setFreeValue('auto_delete_conv', e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-gray-500">
              单请求超时（秒）
              <input
                value={String(freeValue('request_timeout', 300))}
                onChange={e => setFreeValue('request_timeout', Number(e.target.value) || 300)}
                placeholder="300"
                className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal text-gray-700 outline-none focus:border-blue-300"
              />
              <span className="text-[11px] font-normal text-gray-400">视频为同步接口，建议不低于 300</span>
            </label>
          </div>
        </div>
        )}

        {sectionOpen && (
        <div className="mt-4 rounded-xl border border-gray-200 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-gray-800">4. 免费版接管范围</h3>
              <p className="mt-1 text-xs text-gray-500">
                优先级高于付费全局配置；图文创作流水线始终豁免，继续使用原有模型。
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
              <input
                type="checkbox"
                checked={freeEnabled}
                onChange={e => setFreeApiValue('enabled', e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              开启全局免费版接管
            </label>
          </div>
          {needsCaptcha ? (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-red-700">
                    豆包已触发安全验证（风控码 710022002），文本 / 图片 / 视频会被整体拒绝。
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-red-600">
                    这是豆包服务端的机器人校验，本地代码无法绕过：需要一次人工验证。
                    点「打开验证窗口」后会临时弹出浏览器窗口（仅这一步需要），
                    在窗口里完成滑块 / 短信验证后回来点「已完成验证，解除标记」，再重新自检。
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      disabled={Boolean(freeBusy)}
                      onClick={handleOpenVerifyWindow}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:pointer-events-none disabled:bg-gray-200 disabled:text-gray-500"
                    >
                      {freeBusy === 'verify' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                      打开验证窗口
                    </button>
                    <button
                      disabled={!running || Boolean(freeBusy)}
                      onClick={handleClearCaptcha}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      {freeBusy === 'clearcaptcha' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                      已完成验证，解除标记
                    </button>
                    <button
                      disabled={!running || Boolean(freeBusy)}
                      onClick={handleShot}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {freeBusy === 'shot' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                      查看当前画面
                    </button>
                  </div>
                  {verifyNote ? <p className="mt-2 text-[11px] text-red-700">{verifyNote}</p> : null}
                  {shotUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shotUrl}
                      alt="托管浏览器当前画面"
                      className="mt-2 w-full max-w-md rounded-lg border border-red-200"
                    />
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {categories.map(category => {
              const backendOptions = freeSummary?.categories?.[category]?.options || [];
              const options = backendOptions.length ? backendOptions : [FREE_MODEL_DEFAULTS[category]];
              const model = String(freeApiValue(`${category}.model`, FREE_MODEL_DEFAULTS[category]));
              const test = freeTests[category];
              return (
                <div key={category} className="rounded-lg border border-gray-200 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-gray-800">
                      {category === 'text' ? '文本' : category === 'image' ? '图片' : '视频'}
                    </span>
                    <label className="flex items-center gap-1.5 text-xs text-gray-500">
                      <input
                        type="checkbox"
                        checked={Boolean(freeApiValue(`${category}.enabled`, true))}
                        onChange={e => setFreeApiValue(`${category}.enabled`, e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-gray-300"
                      />
                      接管
                    </label>
                  </div>
                  <select
                    value={model}
                    onChange={e => setFreeApiValue(`${category}.model`, e.target.value)}
                    className="mt-2 w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-700 outline-none focus:border-blue-300"
                  >
                    {Array.from(new Set([model, ...options])).map(item => (
                      <option key={item} value={item}>{item}</option>
                    ))}
                  </select>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      disabled={!running || Boolean(freeBusy)}
                      onClick={() => handleFreeTest(category)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {test?.running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                      连通性自检
                    </button>
                    {test?.result ? (
                      <span className={`text-xs ${test.result.success ? 'text-emerald-600' : 'text-red-600'}`}>
                        {test.result.success ? '通过' : '失败'}
                      </span>
                    ) : null}
                  </div>
                  {test?.error ? <p className="mt-2 text-xs text-red-600">{test.error}</p> : null}
                  {test?.result?.watermark ? (
                    <p className="mt-2 text-xs text-gray-500">
                      去水印 {test.result.watermark.stripped}/{test.result.watermark.total}
                      {test.result.watermark.notes?.length ? ` · ${test.result.watermark.notes.join('；')}` : ''}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
          {freeError ? (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{freeError}</div>
          ) : null}
          {freeLog.length ? (
            <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-gray-200 bg-[#12121a] p-3 text-[11px] leading-relaxed text-[#cfd6e2]">
              {freeLog.join('\n')}
            </pre>
          ) : null}
        </div>
        )}
      </section>
    );
  };
  return renderFreeSection();
}
