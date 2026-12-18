import type { PipelineTask } from '@/lib/workflowApi';

export function assetHref(path?: string) {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  // Windows 产物路径使用反斜杠，先统一为正斜杠再匹配 /code/ 目录
  const normalized = path.replace(/\\/g, '/');
  const marker = '/code/';
  const idx = normalized.indexOf(marker);
  if (idx >= 0) return `/code/${normalized.slice(idx + marker.length)}`;
  if (normalized.startsWith('code/')) return `/${normalized}`;
  if (normalized.startsWith('result/')) return `/code/${normalized}`;
  return normalized;
}

export const ARTIFACT_NAME_LABELS: Record<string, string> = {
  proposal: '创意提案',
  research: '市场调研',
  review: '脚本审核',
  product_reference: '商品参考图',
  hook_variants: '开场钩子方案',
  hook_first_frame: '开场首帧',
  cover: '封面图',
  video_prompt: '视频提示词',
  titles_tags: '标题与标签',
  production_plan: '制作计划',
  request: '请求参数',
  final: '最终视频',
};

export function artifactName(item: PipelineArtifact) {
  if (item.name && ARTIFACT_NAME_LABELS[item.name]) return ARTIFACT_NAME_LABELS[item.name];
  if (item.name) return item.name;
  if (item.kind === 'video') return '视频';
  if (item.kind === 'image') return '图片';
  if (item.kind === 'audio') return '音频';
  return '中间产物';
}

export function statusText(status?: string) {
  if (status === 'pending') return '排队中';
  if (status === 'running') return '生成中';
  if (status === 'completed') return '已完成';
  if (status === 'failed') return '失败';
  if (status === 'cancelled') return '已取消';
  return status || '未知';
}

export function taskTitle(task: PipelineTask) {
  const input = task.input || {};
  const output = task.output || {};
  return output.title || input.title || output.product_name || input.product_name || input.goods_title || input.text || input.prompt_text || input.goods_text || task.task_id;
}

export type PipelineArtifact = NonNullable<PipelineTask['artifacts']>[number];

export function isFinalVideoArtifact(item: PipelineArtifact) {
  if (item.kind !== 'video') return false;
  const name = (item.name || '').toLowerCase();
  const path = (item.path || '').toLowerCase();
  return name === 'final' || path.endsWith('/final.mp4') || path.endsWith('\\final.mp4');
}
