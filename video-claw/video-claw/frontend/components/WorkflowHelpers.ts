import { STAGES } from './TopBar';
import type { StageState } from './stages';


export const STAGE_ORDER: string[] = STAGES.map(s => s.id);

export interface HistoryItem {
  id: string;
  idea: string;
  style?: string;
  date: string;
  status: string;
  stages?: Record<string, string>; // stageId => status 映射
}

export function initStageStates(): Record<string, StageState> {
  const states: Record<string, StageState> = {};
  for (const s of STAGE_ORDER) {
    states[s] = {
      status: 'pending',
      progress: 0,
      progressMessage: '',
      artifact: null,
      error: null,
    };
  }
  return states;
}

export function hasDoneArtifactItems(artifact: any): boolean {
  if (!artifact) return false;
  return ['clips', 'images', 'scenes', 'characters', 'settings'].some(key => {
    const items = artifact?.[key];
    return Array.isArray(items) && items.some((item: any) => item?.status === 'done' || item?.selected);
  });
}

export function hasRunningArtifactItems(artifact: any): boolean {
  if (!artifact) return false;
  return ['clips', 'images', 'scenes', 'characters', 'settings'].some(key => {
    const items = artifact?.[key];
    return Array.isArray(items) && items.some((item: any) => item?.status === 'running');
  });
}

export function mergeAssetVersions(current?: string[], incoming?: string[]): string[] {
  const merged: string[] = [];
  [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])].forEach(path => {
    if (path && !merged.includes(path)) merged.push(path);
  });
  return merged;
}

export function mergeAssetUpdateItem(item: any, assetUpdate: any): any {
  const hasExistingSelection = Boolean(item?.selected);
  const nextStatus = hasExistingSelection && ['done', 'failed'].includes(assetUpdate.status)
    ? 'done'
    : assetUpdate.status ?? item.status;
  return {
    ...item,
    status: nextStatus,
    selected: hasExistingSelection ? item.selected : assetUpdate.selected || item.selected,
    versions: assetUpdate.versions ? mergeAssetVersions(item.versions, assetUpdate.versions) : item.versions,
    rewrite_result: assetUpdate.rewrite_result ?? item.rewrite_result,
  };
}

export function getStageProgressSnapshot(status: any, stageId: string): Partial<StageState> {
  const snapshot = status?.stage_progress?.[stageId];
  if (!snapshot || typeof snapshot !== 'object') return {};
  const progress = typeof snapshot.percent === 'number'
    ? Math.max(0, Math.min(100, Math.round(snapshot.percent)))
    : undefined;
  const progressMessage = typeof snapshot.message === 'string' && snapshot.message.trim()
    ? snapshot.message
    : (typeof snapshot.step === 'string' ? snapshot.step : undefined);
  return {
    ...(typeof progress === 'number' ? { progress } : {}),
    ...(progressMessage ? { progressMessage } : {}),
  };
}
