/**
 * 工作流 API 客户端
 */

/**
 * Streaming endpoints must bypass the Next.js rewrite proxy because it buffers
 * the entire upstream response before forwarding, which breaks SSE real-time delivery.
 * Non-streaming endpoints can still go through the proxy (relative URL).
 */
export const DIRECT_API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8000';
const STREAM_API_BASE = DIRECT_API_BASE;

export interface StageInfo {
  id: string;
  name: string;
  order: number;
  description: string;
}

export interface ProjectStatus {
  session_id: string;
  current_stage: string;
  status: Record<string, string>;
  error: string | null;
}

export interface StreamEvent {
  type: 'progress' | 'heartbeat' | 'stage_complete' | 'error' | 'content';
  message?: string;
  phase?: string;
  step_desc?: string;
  percent?: number;
  stage?: string;
  status?: string;
  requires_intervention?: boolean;
  payload_summary?: unknown;
  content?: string;
  time?: number;
  data?: any;
}

import type { CostSummary } from './cost';

export interface PipelineTask {
  task_id: string;
  pipeline: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | string;
  progress?: number;
  message?: string;
  input?: Record<string, any>;
  output?: Record<string, any>;
  artifacts?: Array<{ kind: string; name?: string; path: string; exists?: boolean; created_at?: string }>;
  error?: string | null;
  cost?: CostSummary | null;
  created_at?: string;
  updated_at?: string;
  output_dir?: string;
  queue_position?: number;
}

export interface SandboxTask {
  id: string;
  tool: string;
  model: string;
  input?: Record<string, any>;
  status: string;
  progress?: number;
  created_at?: string;
  cost?: CostSummary | null;
}

export interface SandboxHistoryRecord {
  id: string;
  tool: string;
  model: string;
  input?: Record<string, any>;
  output?: Record<string, any> | null;
  cost?: CostSummary | null;
  created_at?: string;
}

export interface PipelineStartResponse {
  task_id: string;
  pipeline: string;
  status: string;
  metadata_url: string;
  output_dir: string;
}

export interface PipelineTaskEvent {
  type: 'snapshot' | 'progress' | 'artifact' | 'completed' | 'failed' | 'cancelled';
  task_id: string;
  status?: string;
  progress?: number;
  artifact?: { kind: string; name?: string; path: string; exists?: boolean; created_at?: string };
}

export interface ApiModelOption {
  id: string;
  label: string;
  provider: string;
  family?: string;
  media_type?: 'image' | 'video';
  model_type?: 'llm' | 'vlm' | 't2i' | 'i2i' | 'video';
  type?: string[];
  ability_type?: string;
  ability_types?: string[];
  adapter_ability_types?: string[];
  input_modalities?: string[];
  adapter_input_modalities?: string[];
  api_contract_verified?: boolean;
  capabilities?: Record<string, any>;
  price_per_1k_input_token?: number;
  price_per_1k_output_token?: number;
  price_per_image?: number;
  price_per_second?: number;
  currency?: string;
}

export interface StandardTemplateOption {
  id: string;
  name: string;
  label: string;
  size: string;
  ratio: '9:16' | '1:1' | '16:9' | string;
  width: number;
  height: number;
  media_width: number;
  media_height: number;
  media_ratio: string;
  media_resolution: string;
  supports_video?: boolean;
  fields: Array<{ key: string; type: string; default: string }>;
  preview_url: string;
}

export async function fetchStages(): Promise<StageInfo[]> {
  const resp = await fetch('/api/stages');
  const data = await resp.json();
  return data.stages;
}

/** /api/sessions 返回的自由创作会话摘要 */
export interface SessionSummary {
  id: string;
  title?: string;
  idea?: string;
  style?: string;
  /** 秒级时间戳 */
  date?: number;
  status?: Record<string, string>;
  stage_progress?: Record<string, { percent?: number }>;
  cost?: CostSummary | null;
}

export async function fetchSessions(): Promise<SessionSummary[]> {
  const resp = await fetch('/api/sessions');
  const data = await resp.json();
  return data.sessions || [];
}

async function postPipelineTask(path: string, params: Record<string, unknown>): Promise<PipelineStartResponse> {
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '启动任务失败' }));
    throw new Error(err.detail || '启动任务失败');
  }
  return resp.json();
}

export async function startStandardPipeline(params: Record<string, unknown>): Promise<PipelineStartResponse> {
  return postPipelineTask('/api/pipelines/standard/tasks', params);
}

// 一键重跑：用历史任务的原参数重新发起一次生成（产品3）
export async function rerunPipeline(pipeline: string, taskId: string): Promise<PipelineStartResponse> {
  const resp = await fetch(
    `/api/pipelines/${encodeURIComponent(pipeline)}/rerun?task_id=${encodeURIComponent(taskId)}`,
    { method: 'POST' },
  );
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '重新提交任务失败' }));
    throw new Error(err.detail || '重新提交任务失败');
  }
  return resp.json();
}

export async function startActionTransferPipeline(params: Record<string, unknown>): Promise<PipelineStartResponse> {
  return postPipelineTask('/api/pipelines/action_transfer/tasks', params);
}

export async function startDigitalHumanPipeline(params: Record<string, unknown>): Promise<PipelineStartResponse> {
  return postPipelineTask('/api/pipelines/digital_human/tasks', params);
}

export async function startShortDramaPipeline(params: Record<string, unknown>): Promise<PipelineStartResponse> {
  return postPipelineTask('/api/pipelines/short_drama/tasks', params);
}

export async function startProductPromoPipeline(params: Record<string, unknown>): Promise<PipelineStartResponse> {
  return postPipelineTask('/api/pipelines/product_promo/tasks', params);
}

export interface ProductPromoTemplateOption {
  id: string;
  title: string;
  summary: string;
  best_for: string;
}

export interface ProductPromoMusicOption {
  id: string;
  name: string;
  label: string;
  mood: string;
  bpm?: number;
  duration?: number;
}

export interface ProductPromoOptions {
  templates: ProductPromoTemplateOption[];
  music: ProductPromoMusicOption[];
}

/** huashu-motion 可用视觉模板与真实曲库。 */
export async function getProductPromoOptions(): Promise<ProductPromoOptions> {
  try {
    const resp = await fetch('/api/pipelines/product_promo/options');
    if (!resp.ok) return { templates: [], music: [] };
    return await resp.json();
  } catch {
    return { templates: [], music: [] };
  }
}

/** huashu-motion 整片预览：返回落盘后的模板预览工程 URL。 */
export async function previewProductPromoFilm(params: Record<string, unknown>): Promise<string> {
  const resp = await fetch('/api/pipelines/product_promo/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '影片预览生成失败' }));
    throw new Error(err.detail || '影片预览生成失败');
  }
  const data = await resp.json();
  return data.url || '';
}

export async function reviseProductPromoStoryboard(params: Record<string, unknown>): Promise<{ title?: string; tagline?: string; template?: string; music_track?: string; shots: Array<Record<string, unknown>> }> {
  const resp = await fetch('/api/pipelines/product_promo/revise', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '分镜修改失败' }));
    throw new Error(err.detail || '分镜修改失败');
  }
  const data = await resp.json();
  return data.storyboard;
}

export async function fetchProductPromoThumbnails(paths: string[]): Promise<string[]> {
  if (!paths.length) return [];
  const resp = await fetch('/api/pipelines/product_promo/thumbnails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  });
  if (!resp.ok) {
    return paths.map(() => '');
  }
  const data = await resp.json().catch(() => ({ images: [] }));
  const images = Array.isArray(data.images) ? data.images : [];
  return paths.map((_, index) => images[index] || '');
}

export async function startTalkExplainerPipeline(params: Record<string, unknown>): Promise<PipelineStartResponse> {
  return postPipelineTask('/api/pipelines/talk_explainer/tasks', params);
}

export async function previewTalkExplainerCard(params: Record<string, unknown>): Promise<string> {
  const resp = await fetch('/api/pipelines/talk_explainer/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '镜头预览生成失败' }));
    throw new Error(err.detail || '镜头预览生成失败');
  }
  const data = await resp.json();
  return data.html || '';
}

export async function fetchTalkExplainerThumbnails(paths: string[]): Promise<string[]> {
  if (!paths.length) return [];
  const resp = await fetch('/api/pipelines/talk_explainer/thumbnails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  });
  if (!resp.ok) {
    return paths.map(() => '');
  }
  const data = await resp.json().catch(() => ({ images: [] }));
  const images = Array.isArray(data.images) ? data.images : [];
  return paths.map((_, index) => images[index] || '');
}

export interface ShortDramaStepState {
  status: 'pending' | 'running' | 'completed' | 'error' | 'cancelled';
  artifact?: any;
  warnings?: string[];
  error?: string | null;
  updated_at?: string | null;
}

export interface ShortDramaSession {
  session_id: string;
  pipeline?: string;
  params: Record<string, any>;
  step_order: string[];
  step_labels?: Record<string, string>;
  steps: Record<string, ShortDramaStepState>;
  current_step?: string;
  output_dir?: string;
  created_at?: string;
  updated_at?: string;
  running?: boolean;
}

async function shortDramaSessionRequest(path: string, init?: RequestInit): Promise<ShortDramaSession> {
  const resp = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '请求失败' }));
    throw new Error(err.detail || '请求失败');
  }
  return resp.json();
}

export async function createShortDramaSession(params: Record<string, unknown>): Promise<ShortDramaSession> {
  return shortDramaSessionRequest('/api/pipelines/short_drama/sessions', {
    method: 'POST',
    body: JSON.stringify({ ...params, auto_start: true }),
  });
}

export async function fetchShortDramaSession(sessionId: string): Promise<ShortDramaSession> {
  return shortDramaSessionRequest(`/api/pipelines/short_drama/sessions/${sessionId}`);
}

export async function fetchShortDramaSessions(limit = 20): Promise<ShortDramaSession[]> {
  const resp = await fetch(`/api/pipelines/short_drama/sessions?limit=${limit}`);
  if (!resp.ok) throw new Error('获取逐步创作记录失败');
  const data = await resp.json();
  return data.sessions || [];
}

export async function runShortDramaStep(
  sessionId: string,
  step: string,
  options: { instruction?: string; item?: string; segment_index?: number } = {},
): Promise<ShortDramaSession> {
  return shortDramaSessionRequest(`/api/pipelines/short_drama/sessions/${sessionId}/steps/${step}/run`, {
    method: 'POST',
    body: JSON.stringify(options),
  });
}

export async function patchShortDramaStepArtifact(
  sessionId: string,
  step: string,
  artifact: unknown,
): Promise<ShortDramaSession> {
  return shortDramaSessionRequest(`/api/pipelines/short_drama/sessions/${sessionId}/steps/${step}`, {
    method: 'PATCH',
    body: JSON.stringify({ artifact }),
  });
}

export async function updateShortDramaSessionParams(
  sessionId: string,
  params: Record<string, unknown>,
): Promise<ShortDramaSession> {
  return shortDramaSessionRequest(`/api/pipelines/short_drama/sessions/${sessionId}/params`, {
    method: 'PATCH',
    body: JSON.stringify({ params }),
  });
}

export async function cancelShortDramaSession(sessionId: string, step?: string): Promise<ShortDramaSession> {
  return shortDramaSessionRequest(`/api/pipelines/short_drama/sessions/${sessionId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(step ? { step } : {}),
  });
}

export async function deleteShortDramaSession(sessionId: string): Promise<void> {
  const resp = await fetch(`/api/pipelines/short_drama/sessions/${sessionId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('删除逐步创作记录失败');
}

export async function fetchPipelineTasks(limit = 100, pipeline?: string): Promise<PipelineTask[]> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (pipeline) query.set('pipeline', pipeline);
  const resp = await fetch(`/api/tasks?${query.toString()}`);
  if (!resp.ok) throw new Error('获取任务历史失败');
  const data = await resp.json();
  return data.tasks || [];
}

export async function fetchPipelineTask(taskId: string): Promise<PipelineTask> {
  const resp = await fetch(`/api/tasks/${taskId}`);
  if (!resp.ok) throw new Error('获取任务状态失败');
  return resp.json();
}

export interface QueueWaitingItem {
  task_id: string;
  category: string;
  position: number;
  pipeline?: string;
  title?: string;
}

export interface QueueCategoryStatus {
  limit: number;
  active: number;
  waiting: QueueWaitingItem[];
}

export interface QueueStatus {
  categories: Record<string, QueueCategoryStatus>;
  waiting_total: number;
  active_total: number;
}

export async function fetchQueueStatus(): Promise<QueueStatus> {
  const resp = await fetch('/api/queue/status');
  if (!resp.ok) throw new Error('获取任务队列状态失败');
  return resp.json();
}

export async function fetchSandboxTasks(): Promise<SandboxTask[]> {
  const resp = await fetch('/api/sandbox/tasks');
  if (!resp.ok) return [];
  const data = await resp.json();
  return data.tasks || [];
}

export async function fetchSandboxHistory(): Promise<SandboxHistoryRecord[]> {
  const resp = await fetch('/api/sandbox/history');
  if (!resp.ok) return [];
  const data = await resp.json();
  return data.records || [];
}

export async function clearTempCache(): Promise<{ status: string; deleted: number; freed_bytes?: number; freed_mb?: number; errors?: Array<{ path: string; error: string }> }> {
  const resp = await fetch('/api/cache/temp', { method: 'DELETE' });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '清空缓存失败' }));
    throw new Error(err.detail || '清空缓存失败');
  }
  return resp.json();
}

export async function deletePipelineTask(taskId: string): Promise<void> {
  const resp = await fetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('删除任务失败');
}

export async function cancelPipelineTask(taskId: string): Promise<PipelineTask> {
  const resp = await fetch(`/api/tasks/${taskId}/cancel`, { method: 'POST' });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '取消任务失败' }));
    throw new Error(err.detail || '取消任务失败');
  }
  return resp.json();
}

export async function cancelSandboxTask(taskId: string): Promise<void> {
  const resp = await fetch(`/api/sandbox/tasks/${taskId}/cancel`, { method: 'POST' });
  if (!resp.ok) throw new Error('取消任务失败');
}

export async function fetchApiModels(params: {
  mediaType?: 'image' | 'video';
  modelType?: 'llm' | 'vlm' | 't2i' | 'i2i' | 'video';
  ability?: string;
  verifiedOnly?: boolean;
} = {}): Promise<ApiModelOption[]> {
  const search = new URLSearchParams();
  if (params.mediaType) search.set('media_type', params.mediaType);
  if (params.modelType) search.set('model_type', params.modelType);
  if (params.ability) search.set('ability', params.ability);
  if (params.verifiedOnly) search.set('verified_only', 'true');
  const resp = await fetch(`/api/models${search.toString() ? `?${search.toString()}` : ''}`);
  if (!resp.ok) throw new Error('获取模型列表失败');
  const data = await resp.json();
  return data.models || [];
}

export interface EffectiveModelInfo {
  model: string;
  source?: string;
}

export interface EffectiveModelsResponse {
  agent: string;
  global_enabled?: boolean;
  models?: Record<'text' | 'image' | 'video', EffectiveModelInfo>;
}

// 查询后端真正生效的模型 id。接口不可用时静默降级为 null，避免阻断页面。
export async function fetchEffectiveModels(agent?: string): Promise<EffectiveModelsResponse | null> {
  try {
    const search = new URLSearchParams();
    if (agent) search.set('agent', agent);
    const resp = await fetch(`/api/config/effective-models${search.toString() ? `?${search.toString()}` : ''}`);
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

export async function fetchStandardTemplates(): Promise<StandardTemplateOption[]> {
  const resp = await fetch('/api/pipelines/standard/templates');
  if (!resp.ok) throw new Error('获取模版列表失败');
  const data = await resp.json();
  return data.templates || [];
}

export async function uploadMedia(file: File): Promise<{ filename: string; file_path: string }> {
  const formData = new FormData();
  formData.append('file', file);
  const resp = await fetch('/api/upload_media', {
    method: 'POST',
    body: formData,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '上传失败' }));
    throw new Error(err.detail || '上传失败');
  }
  return resp.json();
}

export async function uploadFile(file: File): Promise<{ filename: string; file_path: string }> {
  const formData = new FormData();
  formData.append('file', file);
  const resp = await fetch('/api/upload_file', {
    method: 'POST',
    body: formData,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '上传失败' }));
    throw new Error(err.detail || '上传失败');
  }
  return resp.json();
}

export type AssetCategory = 'character' | 'prop' | 'scene' | 'voice' | 'other';

export interface VoiceMeta {
  provider?: string;
  label?: string;
  model?: string;
  voice_id?: string;
  status?: 'clone' | 'sample' | 'pending' | 'unsupported' | 'cloned' | 'designed' | 'failed' | string;
  source?: string;
  language?: string;
  message?: string;
  sample_filename?: string;
}

export interface AssetItem {
  id: string;
  number: number;
  name: string;
  category: AssetCategory;
  category_label: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  description?: string;
  filename: string;
  path: string;
  url: string;
  source?: string;
  source_label?: string;
  created_at?: string;
  updated_at?: string;
  exists?: boolean;
  voice?: VoiceMeta;
}

export interface TtsModelOption {
  id: string;
  label: string;
  price?: string;
  supports_clone?: boolean;
  supports_voice_design?: boolean;
  presets?: string[];
  description?: string;
}

export interface TtsProviderInfo {
  id: string;
  label: string;
  supports_clone: boolean;
  supports_voice_design?: boolean;
  implemented: boolean;
  default_model?: string;
  default_voice?: string;
  clone_model?: string;
  voices?: TtsModelOption[];
  models?: TtsModelOption[];
}

export interface TtsProviderResponse {
  providers: TtsProviderInfo[];
  default: { provider: string; model: string; voice: string; speed: number };
}

export interface AssetListResponse {
  items: AssetItem[];
  total: number;
  counts: Record<string, number>;
  categories: Array<{ key: AssetCategory; label: string }>;
}

export interface AssetSourceItem {
  key: string;
  path: string;
  abs_path: string;
  url: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  title: string;
  group: string;
  source: string;
  source_ref?: string;
  created_at?: string;
  already_added?: boolean;
}

export async function fetchAssets(category?: string, q?: string): Promise<AssetListResponse> {
  const params = new URLSearchParams();
  if (category && category !== 'all') params.set('category', category);
  if (q?.trim()) params.set('q', q.trim());
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const resp = await fetch(`/api/assets${suffix}`);
  if (!resp.ok) throw new Error('获取资产列表失败');
  return resp.json();
}

export async function fetchAssetSources(): Promise<{ items: AssetSourceItem[]; total: number }> {
  const resp = await fetch('/api/assets/sources');
  if (!resp.ok) throw new Error('获取项目产出失败');
  return resp.json();
}

export async function fetchTtsProviders(): Promise<TtsProviderResponse> {
  const resp = await fetch('/api/tts/providers');
  if (!resp.ok) throw new Error('获取语音厂商失败');
  return resp.json();
}

export async function designVoice(
  options: { name?: string; description: string; provider?: string; model?: string; language?: string },
): Promise<AssetItem & { design?: { provider: string; status: string; message: string; voice_id?: string } }> {
  const resp = await fetch('/api/assets/voices/design', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: options.name || '',
      description: options.description,
      provider: options.provider || '',
      model: options.model || '',
      language: options.language || 'zh-CN',
    }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '音色设计保存失败' }));
    throw new Error(err.detail || '音色设计保存失败');
  }
  return resp.json();
}

export async function cloneVoice(
  file: File,
  options: { name?: string; description?: string; provider?: string; model?: string; language?: string; sampleUrl?: string },
): Promise<AssetItem & { clone?: { provider: string; status: string; message: string; voice_id?: string } }> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('name', options.name || '');
  formData.append('description', options.description || '');
  formData.append('provider', options.provider || '');
  formData.append('model', options.model || '');
  formData.append('language', options.language || 'zh-CN');
  formData.append('sample_url', options.sampleUrl || '');
  const resp = await fetch('/api/assets/voices/clone', { method: 'POST', body: formData });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '声音克隆失败' }));
    throw new Error(err.detail || '声音克隆失败');
  }
  return resp.json();
}

export async function uploadAsset(
  file: File,
  options: { category: string; name?: string; description?: string },
): Promise<AssetItem> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('category', options.category);
  formData.append('name', options.name || '');
  formData.append('description', options.description || '');
  const resp = await fetch('/api/assets/upload', { method: 'POST', body: formData });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '资产上传失败' }));
    throw new Error(err.detail || '资产上传失败');
  }
  return resp.json();
}

export async function importAsset(params: {
  source_path: string;
  category: string;
  name?: string;
  description?: string;
  source?: string;
  source_label?: string;
}): Promise<AssetItem> {
  const resp = await fetch('/api/assets/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '资产导入失败' }));
    throw new Error(err.detail || '资产导入失败');
  }
  return resp.json();
}

export async function updateAsset(
  assetId: string,
  patch: { name?: string; description?: string; category?: string },
): Promise<AssetItem> {
  const resp = await fetch(`/api/assets/${assetId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) throw new Error('资产更新失败');
  return resp.json();
}

export async function deleteAsset(assetId: string): Promise<void> {
  const resp = await fetch(`/api/assets/${assetId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('资产删除失败');
}

/** 把资产文件转为 File，便于复用现有的上传组件。 */
export async function assetToFile(asset: AssetItem): Promise<File> {
  const resp = await fetch(asset.url);
  if (!resp.ok) throw new Error('读取资产文件失败');
  const blob = await resp.blob();
  return new File([blob], asset.filename || `${asset.id}.png`, { type: blob.type || 'image/png' });
}

export async function uploadArtifactImage(
  sessionId: string,
  stage: string,
  itemType: string,
  itemId: string,
  file: File,
): Promise<{ status: string; path: string; artifact: any; status_map: Record<string, string> }> {
  const formData = new FormData();
  formData.append('item_type', itemType);
  formData.append('item_id', itemId);
  formData.append('file', file);
  const resp = await fetch(`/api/project/${sessionId}/artifact/${stage}/upload_image`, {
    method: 'POST',
    body: formData,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '上传图片失败' }));
    throw new Error(err.detail || '上传图片失败');
  }
  return resp.json();
}

export function subscribePipelineTask(
  taskId: string,
  onEvent: (event: PipelineTaskEvent) => void,
  onError?: () => void,
): () => void {
  const source = new EventSource(`${STREAM_API_BASE}/api/tasks/${taskId}/events`);
  source.onmessage = event => {
    try {
      onEvent(JSON.parse(event.data));
    } catch {
      // Ignore malformed stream events.
    }
  };
  source.onerror = () => {
    onError?.();
    source.close();
  };
  return () => source.close();
}

export async function startProject(params: {
  idea: string;
  file_path?: string;
  reference_assets?: Array<{
    id: string;
    name: string;
    category: string;
    kind: string;
    path: string;
    url?: string;
    description?: string;
  }>;
  style?: string;
  video_ratio?: string;
  video_resolution?: string;
  llm_model?: string;
  vlm_model?: string;
  image_t2i_model?: string;
  image_it2i_model?: string;
  video_model?: string;
  video_first_frame_model?: string;
  video_start_end_model?: string;
  video_reference_model?: string;
  video_generation_mode?: string;
  scene_number?: number;
  enable_concurrency?: boolean;
  web_search?: boolean;
  expand_idea?: boolean;
  episodes?: number;
}): Promise<{ session_id: string; status: string; params: any }> {
  const resp = await fetch('/api/project/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '项目创建失败' }));
    throw new Error(err.detail || '项目创建失败');
  }
  return resp.json();
}

export async function getProjectStatus(sessionId: string): Promise<ProjectStatus> {
  const resp = await fetch(`/api/project/${sessionId}/status`);
  if (!resp.ok) throw new Error('Failed to get project status');
  return resp.json();
}

// 兼容旧路由名；后端实际会通过统一的 workflow state 入口返回状态。
export async function getProjectStatusFromDisk(sessionId: string): Promise<any> {
  const resp = await fetch(`/api/project/${sessionId}/status/from_disk`);
  if (!resp.ok) throw new Error('Failed to get project status snapshot');
  return resp.json();
}

export async function getArtifact(sessionId: string, stage: string): Promise<any> {
  const resp = await fetch(`/api/project/${sessionId}/artifact/${stage}`);
  if (!resp.ok) throw new Error(`Artifact for stage '${stage}' not found`);
  return resp.json();
}

export async function checkSceneAssets(sessionId: string, sceneNumber: number): Promise<{
  scene_number: number;
  reference_images: number;
  videos: number;
  shot_count: number;
}> {
  const resp = await fetch(`/api/project/${sessionId}/scene/${sceneNumber}/assets`);
  if (!resp.ok) return { scene_number: sceneNumber, reference_images: 0, videos: 0, shot_count: 0 };
  return resp.json();
}

export async function executeStage(
  sessionId: string,
  stage: string,
  inputData: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${STREAM_API_BASE}/api/project/${sessionId}/execute/${stage}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(inputData),
    signal,
  });
}

export async function intervene(
  sessionId: string,
  stage: string,
  modifications: Record<string, unknown>,
): Promise<Response> {
  // Use STREAM_API_BASE to bypass Next.js proxy (SSE endpoint)
  return fetch(`${STREAM_API_BASE}/api/project/${sessionId}/intervene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage, modifications }),
  });
}

export async function stopProject(sessionId: string): Promise<{ status: string }> {
  const resp = await fetch(`/api/project/${sessionId}/stop`, {
    method: 'POST',
  });
  return resp.json();
}

export async function updateModels(
  sessionId: string,
  models: Partial<Record<string, string | boolean>>,
): Promise<{ status: string }> {
  const resp = await fetch(`/api/project/${sessionId}/models`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(models),
  });
  return resp.json();
}

export async function deleteSession(
  sessionId: string,
): Promise<{ status: string }> {
  const resp = await fetch(`/api/sessions/${sessionId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: '删除失败' }));
    throw new Error(err.detail || '删除失败');
  }
  return resp.json();
}

export async function saveSelections(
  sessionId: string,
  stage: string,
  selections: Record<string, unknown>,
): Promise<{ status: string }> {
  const resp = await fetch(`/api/project/${sessionId}/artifact/${stage}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(selections),
  });
  if (!resp.ok) throw new Error('保存选项失败');
  return resp.json();
}

export async function continueWorkflow(sessionId: string): Promise<{ status: string; next_stage?: string }> {
  const resp = await fetch(`/api/project/${sessionId}/continue`, {
    method: 'POST',
  });
  return resp.json();
}

// ===== RunningHub 视频模型目录（设置页「全局 API 配置」使用） =====
export interface RunningHubModel {
  id: string;
  name: string;
  vendor: string;
  vendor_label: string;
  line: string;
  capability: 'image-to-video' | 'reference-to-video';
  api: string;
  doc: string;
  summary: string;
  native_audio: boolean;
  reference_audio: boolean;
  price_text: string;
  // 后端按模型文档核对后的规范化单价展示（含正确单位）与计价口径说明。
  price_display?: string;
  price_unit?: string;
  price_unit_note?: string;
  supports_reference_video?: boolean;
  inputs: string[];
  params: Record<string, string>;
}

export interface RunningHubVendorOption {
  key: string;
  label: string;
}

export interface RunningHubGroupLine {
  line: string;
  models: RunningHubModel[];
}

export interface RunningHubGroup {
  vendor: string;
  vendor_label: string;
  lines: RunningHubGroupLine[];
}

export interface RunningHubCatalog {
  source: string;
  collected_at: string;
  vendors: RunningHubVendorOption[];
  groups: RunningHubGroup[];
  models: RunningHubModel[];
}

export async function fetchRunningHubModels(): Promise<RunningHubCatalog> {
  const resp = await fetch('/api/config/runninghub/models');
  if (!resp.ok) throw new Error('获取 RunningHub 模型目录失败');
  return resp.json();
}

export async function* parseStreamEvents(response: Response): AsyncGenerator<StreamEvent> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || ''; // keep incomplete trailing line in buffer
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event: StreamEvent = JSON.parse(line);
        if (event.type !== 'heartbeat') yield event;
      } catch { /* skip malformed */ }
    }
  }
  // Process any remaining data in buffer after stream ends
  if (buffer.trim()) {
    try {
      const event: StreamEvent = JSON.parse(buffer);
      if (event.type !== 'heartbeat') yield event;
    } catch { /* skip malformed */ }
  }
}
