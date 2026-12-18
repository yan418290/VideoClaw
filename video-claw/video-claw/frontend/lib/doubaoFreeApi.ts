// 豆包免费版（逆向豆包 API + 去水印）后端接口封装。
// 对应 backend/api/routers/doubao_free.py 的 /api/doubao-free/*。

export type FreeCategory = 'text' | 'image' | 'video';

export interface DoubaoFreeDependencies {
  playwright?: boolean;
  playwright_stealth?: boolean;
  httpx?: boolean;
  uvicorn?: boolean;
  fastapi?: boolean;
  aiohttp?: boolean;
  chromium?: boolean;
  // 实际可用的浏览器来源（Playwright 内置内核 / 系统 Chrome / 系统 Edge）
  browser_source?: string;
  [key: string]: unknown;
}

export interface DoubaoFreeService {
  enabled: boolean;
  auto_start: boolean;
  running: boolean;
  managed: boolean;
  adopted: boolean;
  pid: number;
  host: string;
  port: number;
  base_url: string;
  api_base: string;
  strip_watermark: boolean;
  strip_video_watermark: boolean;
  headless?: string | boolean;
  background?: boolean;
  live: boolean;
  ready: boolean;
  logged_in: boolean;
  needs_captcha: boolean;
  needs_human_login?: boolean;
  human_window?: boolean;
  /** 开窗进度：idle / preparing / open / closing / failed */
  human_window_state?: 'idle' | 'preparing' | 'open' | 'closing' | 'failed' | string;
  /** 已点过「打开豆包窗口」且还没拿到登录信息；后端会自动收窗。 */
  awaiting_human?: boolean;
  consecutive_failures: number;
  startup_error: string;
  headless_actual?: unknown;
  browser_name: string;
  port_in_use: boolean;
  dependencies?: DoubaoFreeDependencies;
  uptime: number;
  last_error: string;
  log_path: string;
  api_key_masked?: string;
}

export interface DoubaoFreeSummary {
  enabled: boolean;
  exempt_agents: string[];
  categories: Record<string, { enabled: boolean; model: string; options: string[] }>;
  strip_watermark: boolean;
  strip_video_watermark: boolean;
}

export interface DoubaoFreeStatus {
  service: DoubaoFreeService;
  free_api: DoubaoFreeSummary;
  log_tail?: string;
}

export interface QrLoginStart {
  status: string;
  qr_image_base64?: string;
  message?: string;
  error?: string;
}

export interface QrLoginPoll {
  status: string;
  message?: string;
  error?: string;
  cookies_count?: number;
}

export interface WatermarkStats {
  total: number;
  stripped: number;
  all_stripped: boolean;
  notes: string[];
}

export interface ServiceTestResult {
  category: FreeCategory;
  model: string;
  success: boolean;
  steps: Array<Record<string, unknown>>;
  watermark?: WatermarkStats;
}

export interface MediaRecord {
  kind?: string;
  url?: string;
  watermark_removed?: boolean;
  watermark_source?: string;
  watermark_note?: string;
  created_at?: number | string;
  [key: string]: unknown;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`/api/doubao-free${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const data = await resp.json().catch(() => ({} as Record<string, unknown>));
  if (!resp.ok) {
    const detail = (data as { detail?: unknown }).detail;
    throw new Error(
      typeof detail === 'string' ? detail : `豆包免费版接口失败（HTTP ${resp.status}）`,
    );
  }
  return data as T;
}

export function fetchDoubaoFreeStatus(): Promise<DoubaoFreeStatus> {
  return call<DoubaoFreeStatus>('/status');
}

export function fetchDoubaoFreeLogs(lines = 80): Promise<{ log_path: string; lines: string[] }> {
  return call<{ log_path: string; lines: string[] }>(`/logs?lines=${lines}`);
}

export function startDoubaoFree(): Promise<{ service: DoubaoFreeService; free_api: DoubaoFreeSummary }> {
  return call('/start', { method: 'POST' });
}

export function stopDoubaoFree(): Promise<{ service: DoubaoFreeService; free_api: DoubaoFreeSummary }> {
  return call('/stop', { method: 'POST' });
}

export function restartDoubaoFree(): Promise<{ service: DoubaoFreeService; free_api: DoubaoFreeSummary }> {
  return call('/restart', { method: 'POST' });
}

export function beginQrLogin(): Promise<QrLoginStart> {
  return call<QrLoginStart>('/login/qr', { method: 'POST' });
}

export function pollQrLogin(): Promise<QrLoginPoll> {
  return call<QrLoginPoll>('/login/qr');
}

export function importCookies(cookies: string): Promise<{ success: boolean; message: string; count: number }> {
  return call('/cookies', { method: 'POST', body: JSON.stringify({ cookies }) });
}

export function fetchDoubaoFreeModels(): Promise<Record<string, unknown>> {
  return call<Record<string, unknown>>('/models');
}

export function fetchRecentMedia(limit = 20): Promise<MediaRecord[]> {
  return call<Record<string, unknown>>(`/media?limit=${limit}`).then(payload => {
    if (Array.isArray(payload)) return payload as MediaRecord[];
    const rows = payload.media ?? payload.items ?? payload.records;
    return Array.isArray(rows) ? (rows as MediaRecord[]) : [];
  });
}

// ── 豆包风控（710022002）处置 ──

// 后端立刻返回，真正的「有头重启」在托管层后台跑，进度看 service.human_window_state。
export function openVerificationWindow(): Promise<{
  ok: boolean;
  state?: string;
  already_running?: boolean;
  error?: string;
}> {
  return call('/browser/window', { method: 'POST', body: JSON.stringify({}) });
}

export function setBrowserMode(headless: boolean): Promise<{
  ok: boolean;
  state?: string;
  error?: string;
}> {
  return call('/browser/mode', { method: 'POST', body: JSON.stringify({ headless }) });
}

// 走原生 fetch 取 PNG，再转成 data URL 供 <img> 直接显示。
export async function fetchBrowserScreenshot(): Promise<string> {
  const resp = await fetch('/api/doubao-free/browser/screenshot');
  if (!resp.ok) throw new Error(`截图失败（HTTP ${resp.status}）`);
  const blob = await resp.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('截图读取失败'));
    reader.readAsDataURL(blob);
  });
}

export function clearCaptchaMark(): Promise<{ cleared: string[]; failed?: string[]; message: string }> {
  return call('/captcha/clear', { method: 'POST', body: JSON.stringify({}) });
}

export function testDoubaoFree(
  category: FreeCategory,
  prompt = '',
  timeout?: number,
): Promise<ServiceTestResult> {
  return call<ServiceTestResult>('/test', {
    method: 'POST',
    body: JSON.stringify({ category, prompt, timeout }),
  });
}
