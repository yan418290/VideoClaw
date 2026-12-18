/**
 * Vibe知识大赏 API 客户端
 */

import type { CostSummary } from './cost';

export interface VibeStepState {
  status: 'pending' | 'running' | 'completed' | 'error' | 'cancelled';
  artifact?: any; // 各阶段 artifact 结构差异大，保留 any
  warnings?: string[];
  error?: string | null;
  cost?: CostSummary | null;
  updated_at?: string | null;
}

export interface VibeSession {
  session_id: string;
  pipeline?: string;
  params: Record<string, any>;
  step_order: string[];
  step_labels?: Record<string, string>;
  steps: Record<string, VibeStepState>;
  current_step?: string;
  output_dir?: string;
  created_at?: string;
  updated_at?: string;
  running?: boolean;
}

export interface VibeStyle {
  key: string;
  no?: number;
  name: string;
  en?: string;
  cat?: string;
  fam?: string;
  tier?: string;
  one?: string;
  fit?: string;
  templates?: string[];
  tone?: string;
  keywords?: string[];
  sample?: string;
  image?: string;
  prompt?: string;
  image_prompt?: string;
}

export interface VibeStyleCatalog {
  families: Array<{ id: string; label: string; styles?: string[] }>;
  styles: VibeStyle[];
}

export interface VibeOption {
  id: string;
  name: string;
  [key: string]: any;
}

export interface VibeOptions {
  templates: VibeOption[];
  durations: VibeOption[];
  tiers: VibeOption[];
  techniques: VibeOption[];
  style_modes: VibeOption[];
  custom_fields: VibeOption[];
  ratios: VibeOption[];
  narration_modes: VibeOption[];
  publish_fields: VibeOption[];
}

async function vibeRequest<T>(path: string, init?: RequestInit): Promise<T> {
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

export async function fetchVibeStyles(): Promise<VibeStyleCatalog> {
  return vibeRequest('/api/pipelines/vibe/styles');
}

export async function fetchVibeOptions(): Promise<VibeOptions> {
  return vibeRequest('/api/pipelines/vibe/options');
}

export async function createVibeSession(params: Record<string, unknown>): Promise<VibeSession> {
  return vibeRequest('/api/pipelines/vibe/sessions', {
    method: 'POST',
    body: JSON.stringify({ ...params, auto_start: true }),
  });
}

export async function fetchVibeSession(sessionId: string): Promise<VibeSession> {
  return vibeRequest(`/api/pipelines/vibe/sessions/${sessionId}`);
}

export async function fetchVibeSessions(limit = 20): Promise<VibeSession[]> {
  const data = await vibeRequest<{ sessions?: VibeSession[] }>(`/api/pipelines/vibe/sessions?limit=${limit}`);
  return data.sessions || [];
}

export async function runVibeStep(
  sessionId: string,
  step: string,
  options: { instruction?: string; item?: string } = {},
): Promise<VibeSession> {
  return vibeRequest(`/api/pipelines/vibe/sessions/${sessionId}/steps/${step}/run`, {
    method: 'POST',
    body: JSON.stringify(options),
  });
}

export async function patchVibeStepArtifact(
  sessionId: string,
  step: string,
  artifact: unknown,
): Promise<VibeSession> {
  return vibeRequest(`/api/pipelines/vibe/sessions/${sessionId}/steps/${step}`, {
    method: 'PATCH',
    body: JSON.stringify({ artifact }),
  });
}

export async function updateVibeSessionParams(
  sessionId: string,
  params: Record<string, unknown>,
): Promise<VibeSession> {
  return vibeRequest(`/api/pipelines/vibe/sessions/${sessionId}/params`, {
    method: 'PATCH',
    body: JSON.stringify({ params }),
  });
}

export async function cancelVibeSession(sessionId: string, step?: string): Promise<VibeSession> {
  return vibeRequest(`/api/pipelines/vibe/sessions/${sessionId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(step ? { step } : {}),
  });
}

export async function deleteVibeSession(sessionId: string): Promise<void> {
  const resp = await fetch(`/api/pipelines/vibe/sessions/${sessionId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('删除创作记录失败');
}