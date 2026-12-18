/**
 * 图文创作 API 客户端（对齐移植自 RedInk 主链路的后端 /api/image-text）
 *
 * 覆盖：风格 / 模型信息 / 大纲（页数硬对齐）/ 逐页出图 SSE / 单页重试 SSE /
 * 失败批量重试 SSE / 重新生成 / 文案生成 / 图片静态地址 / 历史记录增删改查与打包下载
 */

import type { CostSummary } from './cost';

const BASE = '/api/image-text';

// ── 类型 ────────────────────────────────────────────────────────────────────
export interface ImageTextStyle {
  id: string;
  name: string;
  description: string;
  cover?: string | null;
}

export interface ImageTextModelInfo {
  text_model: string;
  image_model: string;
  text_provider: string;
  image_provider: string;
  [key: string]: any;
}

export interface OutlinePage {
  index: number;
  type: string;
  content: string;
  title?: string;
  [key: string]: any;
}

export interface OutlineResult {
  success: boolean;
  outline: string;
  pages: OutlinePage[];
  has_images?: boolean;
  requested_page_count?: number | null;
  page_count?: number;
  count_warning?: string | null;
  record_id?: string;
}

/** 单页出图状态（SSE 累积而来） */
export type PageImageStatus = 'idle' | 'generating' | 'done' | 'error';

export interface PageImageState {
  index: number;
  status: PageImageStatus;
  filename?: string | null;
  imageUrl?: string | null;
  message?: string;
  retryable?: boolean;
  phase?: string;
}

/** 后端 SSE 帧：event 名与 data.type 同值 */
export type ImageTextEventName =
  | 'progress'
  | 'complete'
  | 'error'
  | 'finish'
  | 'retry_start'
  | 'retry_finish'
  | 'fatal';

export interface ImageTextEvent {
  type: ImageTextEventName;
  index?: number;
  status?: string;
  message?: string;
  current?: number;
  total?: number;
  phase?: string;
  /** complete */
  image_url?: string;
  filename?: string;
  cached?: boolean;
  /** error */
  error?: string;
  retryable?: boolean;
  /** finish / retry_finish */
  success?: boolean;
  task_id?: string;
  record_id?: string;
  images?: Record<string, string | null> | Array<string | null> | Array<{ index: number; filename: string }>;
  completed?: number;
  failed?: number;
  failed_indices?: number[];
  duration?: number;
  cost?: CostSummary | null;
}

export interface ContentResult {
  success: boolean;
  topic?: string;
  platform?: string;
  length?: string | null;
  record_id?: string;
  titles: string[];
  copywriting: string;
  tags: string[];
  compliance: Record<string, unknown>;
  anti_aigc: Record<string, unknown>;
}

export interface HistoryContent {
  titles?: string[];
  copywriting?: string;
  tags?: string[];
  compliance?: Record<string, unknown>;
  anti_aigc?: Record<string, unknown>;
}

export interface HistoryImageItem {
  index: number | string;
  filename: string;
  page_type?: string;
}

export interface ImageTextRecord {
  id: string;
  title: string;
  topic?: string;
  user_topic?: string;
  task_id: string;
  created_at?: string;
  updated_at?: string;
  status?: string;
  thumbnail?: string | null;
  page_count?: number;
  cost?: CostSummary | null;
  /** 大纲原文 + 分页 */
  outline?: { raw?: string; pages?: OutlinePage[] };
  full_outline?: string;
  pages?: OutlinePage[];
  /** 摊平后的图片列表 */
  images?: HistoryImageItem[];
  content?: HistoryContent;
  titles?: string[];
  copywriting?: string;
  tags?: string[];
  platform?: string;
  style?: string;
  [key: string]: any;
}

export interface HistoryListResult {
  records: ImageTextRecord[];
  total?: number;
  page?: number;
  page_size?: number;
}

export interface HistoryStats {
  total?: number;
  completed?: number;
  generating?: number;
  [key: string]: any;
}

// ── 基础请求 ────────────────────────────────────────────────────────────────
async function request<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '请求失败' }));
    throw new Error(err.detail || err.error || '请求失败');
  }
  return resp.json() as Promise<T>;
}

// ── 风格 / 模型 ─────────────────────────────────────────────────────────────
export async function fetchImageTextStyles(): Promise<ImageTextStyle[]> {
  const data = await request<{ styles: ImageTextStyle[] }>('/styles');
  return data.styles || [];
}

export async function fetchImageTextModel(): Promise<ImageTextModelInfo> {
  return request<ImageTextModelInfo>('/model');
}

// ── 大纲 ────────────────────────────────────────────────────────────────────
export interface OutlinePayload {
  topic: string;
  pageCount: number;
  style: string;
  platform: string;
  /** 参考图（data URL 数组，后端解码后交给视觉模型） */
  images?: string[];
  saveHistory?: boolean;
}

export async function generateOutline(payload: OutlinePayload): Promise<OutlineResult> {
  const images = payload.images || [];
  return request<OutlineResult>('/outline', {
    method: 'POST',
    body: JSON.stringify({
      topic: payload.topic,
      page_count: payload.pageCount,
      style: payload.style,
      platform: payload.platform,
      images,
      has_images: images.length > 0,
      save_history: payload.saveHistory !== false,
    }),
  });
}

// ── 图片地址 ────────────────────────────────────────────────────────────────
export function imageTextImageUrl(taskId: string, filename: string, thumbnail = false): string {
  const base = `${BASE}/images/${encodeURIComponent(taskId)}/${encodeURIComponent(filename)}`;
  return thumbnail ? `${base}?thumbnail=1` : base;
}

/** 历史详情里的图片条目 → 可渲染地址 */
export function historyImageUrl(record: ImageTextRecord, item: HistoryImageItem, thumbnail = false): string {
  return imageTextImageUrl(record.task_id || record.id, item.filename, thumbnail);
}

// ── 取消进行中的生成 ────────────────────────────────────────────────────────
export async function cancelImageTextGeneration(recordId: string): Promise<void> {
  await request<{ success: boolean }>(`/cancel/${encodeURIComponent(recordId)}`, { method: 'POST' });
}

// ── SSE 调用 ────────────────────────────────────────────────────────────────
/**
 * 解析一帧 SSE 文本：优先用 event: 行，data: 行内的 type 兜底。
 */
function parseSseFrame(frame: string): ImageTextEvent | null {
  let event = '';
  const dataLines: string[] = [];
  for (const rawLine of frame.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (!dataLines.length) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(dataLines.join('\n'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const frameData = parsed as Record<string, unknown>;
  const type = String(frameData.type || event || 'message') as ImageTextEventName;
  return { ...frameData, type } as ImageTextEvent;
}

async function streamSse(
  path: string,
  payload: Record<string, unknown>,
  onEvent: (event: ImageTextEvent) => void,
): Promise<void> {
  const resp = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok || !resp.body) {
    const err = await resp.json().catch(() => ({ detail: '生成请求失败' }));
    throw new Error(err.detail || err.error || '生成请求失败');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseSseFrame(frame);
      if (event) onEvent(event);
      boundary = buffer.indexOf('\n\n');
    }
  }
  const tail = parseSseFrame(buffer);
  if (tail) onEvent(tail);
}

export interface GenerateImagesPayload {
  topic: string;
  userTopic: string;
  fullOutline: string;
  style: string;
  platform: string;
  pages: OutlinePage[];
  /** 参考图 base64 dataURL 列表 */
  images: string[];
  taskId?: string;
  recordId?: string;
}

export function streamGenerateImages(
  payload: GenerateImagesPayload,
  onEvent: (event: ImageTextEvent) => void,
): Promise<void> {
  return streamSse(
    '/generate',
    {
      topic: payload.topic,
      user_topic: payload.userTopic,
      full_outline: payload.fullOutline,
      style: payload.style,
      platform: payload.platform,
      pages: payload.pages,
      images: payload.images,
      task_id: payload.taskId || undefined,
      record_id: payload.recordId || undefined,
    },
    onEvent,
  );
}

export interface RetryPagePayload {
  taskId: string;
  page: OutlinePage;
  useReference?: boolean;
  fullOutline?: string;
  userTopic?: string;
  recordId?: string;
}

export function streamRetryImage(payload: RetryPagePayload, onEvent: (e: ImageTextEvent) => void): Promise<void> {
  return streamSse(
    '/retry',
    {
      task_id: payload.taskId,
      page: payload.page,
      use_reference: payload.useReference !== false,
      full_outline: payload.fullOutline || '',
      user_topic: payload.userTopic || '',
      record_id: payload.recordId || undefined,
    },
    onEvent,
  );
}

/** 批量重试失败图片（RedInk：失败页由前端 store.getFailedPages() 给出） */
export function streamRetryFailedImages(
  payload: { taskId: string; pages: OutlinePage[]; recordId?: string },
  onEvent: (e: ImageTextEvent) => void,
): Promise<void> {
  return streamSse('/retry-failed', {
    task_id: payload.taskId,
    pages: payload.pages,
    record_id: payload.recordId || undefined,
  }, onEvent);
}

export interface RegeneratePayload {
  taskId: string;
  page: OutlinePage;
  useReference?: boolean;
  fullOutline?: string;
  userTopic?: string;
  recordId?: string;
}

export interface RegenerateImageResult {
  success: boolean;
  index: number;
  filename: string;
  image_url: string;
  task_id: string;
  record_id: string;
}

/** 重新生成单页（同步 JSON，覆盖原图） */
export async function regenerateImage(payload: RegeneratePayload): Promise<RegenerateImageResult> {
  return request<RegenerateImageResult>('/regenerate', {
    method: 'POST',
    body: JSON.stringify({
      task_id: payload.taskId,
      page: payload.page,
      use_reference: payload.useReference !== false,
      full_outline: payload.fullOutline || '',
      user_topic: payload.userTopic || '',
      record_id: payload.recordId || undefined,
    }),
  });
}

// ── 文案 ────────────────────────────────────────────────────────────────────
export interface ContentPayload {
  topic: string;
  outline: string;
  platform: string;
  length?: 'short' | 'medium' | 'long' | '';
  recordId?: string;
  save?: boolean;
}

export async function generateImageTextContent(payload: ContentPayload): Promise<ContentResult> {
  return request<ContentResult>('/content', {
    method: 'POST',
    body: JSON.stringify({
      topic: payload.topic,
      outline: payload.outline,
      platform: payload.platform,
      length: payload.length || undefined,
      record_id: payload.recordId || undefined,
      save: payload.save !== false,
    }),
  });
}

// ── 历史记录 ────────────────────────────────────────────────────────────────
export interface HistoryQuery {
  page?: number;
  pageSize?: number;
  limit?: number;
  status?: string;
}

export async function fetchImageTextHistory(query: HistoryQuery = {}): Promise<HistoryListResult> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('page_size', String(query.pageSize));
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  const qs = params.toString();
  return request<HistoryListResult>(`/history${qs ? `?${qs}` : ''}`);
}

export async function fetchImageTextHistoryStats(): Promise<HistoryStats> {
  return request<HistoryStats>('/history/stats');
}

export async function searchImageTextHistory(keyword: string): Promise<ImageTextRecord[]> {
  if (!keyword.trim()) return [];
  const data = await request<HistoryListResult>(`/history/search?keyword=${encodeURIComponent(keyword)}`);
  return data.records || [];
}

export async function fetchImageTextRecord(id: string, sync = false): Promise<ImageTextRecord> {
  return request<ImageTextRecord>(`/history/${encodeURIComponent(id)}?sync=${sync ? 1 : 0}`);
}

export interface HistoryUpdatePayload {
  title?: string;
  outline?: { raw?: string; pages?: OutlinePage[] };
  images?: Record<string, unknown>;
  content?: HistoryContent;
  status?: string;
  thumbnail?: string;
  extra?: Record<string, unknown>;
}

export async function updateImageTextRecord(
  id: string,
  patch: HistoryUpdatePayload,
): Promise<ImageTextRecord> {
  const data = await request<{ success: boolean; record: ImageTextRecord }>(
    `/history/${encodeURIComponent(id)}`,
    { method: 'PUT', body: JSON.stringify(patch) },
  );
  return data.record;
}

export async function deleteImageTextRecord(id: string): Promise<void> {
  await request(`/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** 打包下载 zip 的直链（浏览器直接下载） */
export function imageTextDownloadUrl(id: string): string {
  return `${BASE}/history/${encodeURIComponent(id)}/download`;
}

// ── 工具函数 ────────────────────────────────────────────────────────────────
/** finish.images 归一化为 {index: filename} */
export function normalizeFinishImages(
  images: ImageTextEvent['images'],
): Record<number, string> {
  const out: Record<number, string> = {};
  if (!images) return out;
  if (Array.isArray(images)) {
    images.forEach((item, position) => {
      if (item && typeof item === 'object') {
        const idx = Number(item.index);
        const name = item.filename;
        if (name) out[Number.isNaN(idx) ? position : idx] = String(name);
      } else if (item) {
        out[position] = String(item);
      }
    });
    return out;
  }
  Object.entries(images).forEach(([key, value]) => {
    const idx = Number(key);
    if (value && !Number.isNaN(idx)) out[idx] = String(value);
  });
  return out;
}

export const IMAGE_TEXT_STATUS_LABELS: Record<string, string> = {
  draft: '待生成',
  generating: '生成中',
  partial: '部分完成',
  completed: '已完成',
  error: '生成失败',
};

export const IMAGE_TEXT_PAGE_TYPE_LABELS: Record<string, string> = {
  cover: '封面',
  content: '内容',
  summary: '总结',
  end: '结尾',
};
