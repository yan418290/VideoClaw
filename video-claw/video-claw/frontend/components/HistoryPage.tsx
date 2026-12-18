'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  Ban,
  CheckCircle2,
  Clock,
  Download,
  ListOrdered,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import BrandHeader from '@/components/BrandHeader';
import QueueOverview from '@/components/QueueOverview';
import { formatCost, type CostSummary } from '@/lib/cost';
import {
  cancelPipelineTask,
  cancelSandboxTask,
  fetchPipelineTasks,
  fetchSandboxHistory,
  fetchSandboxTasks,
  fetchSessions,
  rerunPipeline,
  stopProject,
  type PipelineTask,
  type SandboxHistoryRecord,
  type SandboxTask,
} from '@/lib/workflowApi';
import { cancelVibeSession, fetchVibeSessions } from '@/lib/vibeApi';
import { notifyError, notifySuccess } from '@/lib/notify';
import { cancelImageTextGeneration, fetchImageTextHistory, imageTextImageUrl } from '@/lib/imageTextApi';

const PROJECT_META: Record<string, { href: string; label: string; accent: string }> = {
  standard: { href: '/pipelines/standard', label: '文艺短视频', accent: 'bg-[rgba(96,165,250,0.14)] text-[#93c5fd]' },
  action_transfer: { href: '/pipelines/action-transfer', label: '动作迁移', accent: 'bg-[rgba(167,139,250,0.14)] text-[#c4b5fd]' },
  digital_human: { href: '/pipelines/digital-human', label: '数字人口播', accent: 'bg-[rgba(74,222,128,0.14)] text-[#8df0b7]' },
  short_drama: { href: '/pipelines/short-drama', label: '微短剧带货', accent: 'bg-[rgba(251,191,36,0.14)] text-[#ffcf70]' },
  product_promo: { href: '/pipelines/product-promo', label: '产品宣传片', accent: 'bg-[rgba(232,121,249,0.14)] text-[#f0abfc]' },
  talk_explainer: { href: '/pipelines/talk-explainer', label: '口播讲解', accent: 'bg-[rgba(129,140,248,0.14)] text-[#a5b4fc]' },
  vibe: { href: '/pipelines/vibe', label: 'Vibe知识大赏', accent: 'bg-[rgba(45,212,191,0.14)] text-[#5eead4]' },
  image_text: { href: '/pipelines/image-text', label: '图文创作', accent: 'bg-[rgba(251,146,60,0.14)] text-[#fdba74]' },
  free_create: { href: '/', label: '自由创作', accent: 'bg-[rgba(56,189,248,0.14)] text-[#7dd3fc]' },
  sandbox: { href: '/sandbox', label: '临时工作台', accent: 'bg-[rgba(255,45,85,0.14)] text-[#ff9aa8]' },
};

// 项目筛选项固定展示全部流程，即使当前没有任务
const PROJECT_KEYS = ['image_text', 'standard', 'action_transfer', 'digital_human', 'short_drama', 'product_promo', 'talk_explainer', 'vibe', 'free_create', 'sandbox'];

type StatusFilter = 'all' | 'pending' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';

const STATUS_META: Record<StatusFilter, { label: string; badge: string; icon: typeof ListOrdered }> = {
  all: { label: '全部状态', badge: 'bg-white/[0.06] text-white/50', icon: ListOrdered },
  pending: { label: '排队中', badge: 'bg-white/[0.06] text-white/50', icon: ListOrdered },
  running: { label: '进行中', badge: 'bg-[rgba(121,255,255,0.12)] text-[#9df6f6]', icon: Loader2 },
  waiting: { label: '待确认', badge: 'bg-[rgba(255,184,0,0.14)] text-[#ffcf70]', icon: Clock },
  completed: { label: '已完成', badge: 'bg-[rgba(74,222,128,0.14)] text-[#8df0b7]', icon: CheckCircle2 },
  failed: { label: '失败', badge: 'bg-[rgba(248,81,73,0.14)] text-[#ff8080]', icon: XCircle },
  cancelled: { label: '已取消', badge: 'bg-white/[0.06] text-white/35', icon: Ban },
};

const STATUS_ORDER: StatusFilter[] = ['all', 'pending', 'running', 'waiting', 'completed', 'failed', 'cancelled'];

type HistorySource = 'pipeline' | 'free_create' | 'sandbox' | 'vibe' | 'image_text';

interface HistoryItem {
  key: string;
  source: HistorySource;
  rawId: string;
  project: string;
  title: string;
  status: string;
  progress: number;
  ts: number;
  href?: string;
  queuePosition?: number;
  cancellable: boolean;
  cost?: CostSummary | null;
  images?: string[];
  video?: string;
}

function assetHref(path?: string | null): string {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  const normalized = path.replace(/\\/g, '/');
  const marker = '/code/';
  const idx = normalized.indexOf(marker);
  if (idx >= 0) return `/code/${normalized.slice(idx + marker.length)}`;
  if (normalized.startsWith('code/')) return `/${normalized}`;
  if (normalized.startsWith('result/')) return `/code/${normalized}`;
  return normalized;
}

const SANDBOX_TOOL_LABELS: Record<string, string> = {
  llm: 'LLM',
  vlm: 'VLM',
  t2i: '文生图',
  i2i: '图生图',
  video: '视频生成',
};

const SESSION_STAGE_COUNT = 7;

function projectMeta(project?: string) {
  if (!project) return { href: '', label: '未知', accent: 'bg-white/[0.06] text-white/50' };
  return PROJECT_META[project] || { href: '', label: project, accent: 'bg-white/[0.06] text-white/50' };
}

// quick_create 与 standard 是同一套「文艺短视频」任务，展示时归并
function canonicalPipeline(pipeline?: string) {
  if (!pipeline) return 'unknown';
  return pipeline === 'quick_create' ? 'standard' : pipeline;
}

function toTimestamp(value?: string | number | null): number {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const numeric = Number(value);
  if (!Number.isNaN(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function pipelineTitle(task: PipelineTask) {
  const input = task.input || {};
  const output = task.output || {};
  return String(
    output.title || input.title || output.product_name || input.product_name || input.goods_title
    || input.text || input.prompt_text || input.goods_text || input.prompt || task.task_id,
  );
}

function pipelineItem(task: PipelineTask): HistoryItem {
  const href = projectMeta(canonicalPipeline(task.pipeline)).href;
  return {
    key: `pipeline-${task.task_id}`,
    source: 'pipeline',
    rawId: task.task_id,
    project: canonicalPipeline(task.pipeline),
    title: pipelineTitle(task),
    status: task.status,
    progress: Math.max(0, Math.min(100, Number(task.progress || 0))),
    ts: toTimestamp(task.created_at),
    href: href ? `${href}?task=${encodeURIComponent(task.task_id)}` : undefined,
    queuePosition: task.queue_position,
    cancellable: task.status === 'pending' || task.status === 'running',
    cost: task.cost || null,
  };
}

function sandboxItem(task: SandboxTask): HistoryItem {
  const input = task.input || {};
  const label = SANDBOX_TOOL_LABELS[task.tool] || task.tool || '工具';
  return {
    key: `sandbox-${task.id}`,
    source: 'sandbox',
    rawId: task.id,
    project: 'sandbox',
    title: `${label} · ${String(input.prompt || input.reference_image || task.model || task.id)}`,
    status: task.status || 'running',
    progress: Math.max(0, Math.min(100, Number(task.progress || 0))),
    ts: toTimestamp(task.created_at),
    href: `/sandbox?task=${encodeURIComponent(task.id)}`,
    cancellable: task.status === 'pending' || task.status === 'running',
  };
}

function sandboxHistoryItem(record: SandboxHistoryRecord): HistoryItem {
  const input = record.input || {};
  const output = record.output || {};
  const label = SANDBOX_TOOL_LABELS[record.tool] || record.tool || '工具';
  const images = Array.isArray(output.images)
    ? output.images.map((path: string) => assetHref(path)).filter(Boolean)
    : [];
  const video = output.video_path ? assetHref(output.video_path) : undefined;
  return {
    key: `sandbox-${record.id}`,
    source: 'sandbox',
    rawId: record.id,
    project: 'sandbox',
    title: `${label} · ${String(input.prompt || input.reference_image || record.model || record.id)}`,
    status: 'completed',
    progress: 100,
    ts: toTimestamp(record.created_at),
    href: `/sandbox?task=${encodeURIComponent(record.id)}`,
    cancellable: false,
    cost: record.cost || null,
    images,
    video,
  };
}

function imageTextHistoryItem(record: any): HistoryItem {
  const images = Array.isArray(record.images)
    ? record.images
        .filter((image: any) => image?.filename)
        .map((image: any) => imageTextImageUrl(String(record.task_id || record.id), String(image.filename)))
    : [];
  return {
    key: `image-text-${record.id}`,
    source: 'image_text',
    rawId: String(record.id),
    project: 'image_text',
    title: String(record.title || record.topic || record.user_topic || record.id),
    status:
      record.status === 'error'
        ? 'failed'
        : record.status === 'generating'
          ? 'running'
          : record.status === 'draft'
            ? 'pending'
            : 'completed',
    progress: record.status === 'generating' ? 50 : record.status === 'error' ? 0 : 100,
    ts: toTimestamp(record.created_at),
    href: `/pipelines/image-text/result?record=${encodeURIComponent(String(record.id))}`,
    cancellable: record.status === 'generating',
    cost: record.cost || null,
    images,
  };
}

function sessionStatus(session: any) {
  const values = Object.values(session.status || {}).map(String);
  if (values.includes('error')) return 'failed';
  if (values.includes('running')) return 'running';
  if (values.includes('waiting')) return 'waiting';
  if (values.length && values.every(value => ['completed', 'session_completed'].includes(value))) return 'completed';
  return 'pending';
}

function sessionProgress(session: any) {
  const progress = Object.values(session.stage_progress || {}) as any[];
  const percent = progress.reduce((max, entry) => Math.max(max, Number(entry?.percent || 0)), 0);
  if (percent) return Math.max(0, Math.min(100, Math.round(percent)));
  const completed = Object.values(session.status || {}).filter(value => ['completed', 'session_completed'].includes(String(value))).length;
  return Math.round((completed / SESSION_STAGE_COUNT) * 100);
}

function sessionItem(session: any): HistoryItem {
  const id = String(session.id);
  const ts = toTimestamp(session.date);
  const status = sessionStatus(session);
  return {
    key: `free-${id}`,
    source: 'free_create',
    rawId: id,
    project: 'free_create',
    title: String(session.title || session.idea || id),
    status,
    progress: sessionProgress(session),
    ts,
    href: `/?session=${encodeURIComponent(id)}`,
    cancellable: status === 'running' || status === 'waiting',
    cost: session.cost || null,
  };
}

function vibeStatus(session: any): string {
  const steps = Object.values(session.steps || {}) as any[];
  if (steps.some(step => step.status === 'running')) return 'running';
  if (steps.some(step => step.status === 'error')) return 'failed';
  if (steps.length && steps.every(step => step.status === 'completed')) return 'completed';
  if (steps.some(step => step.status === 'cancelled')) return 'cancelled';
  return 'pending';
}

function vibeItem(session: any): HistoryItem {
  const id = String(session.session_id || session.id);
  const topic = session.steps?.topic?.artifact || {};
  const params = session.params || {};
  const steps = Object.values(session.steps || {}) as any[];
  const completed = steps.filter(step => step.status === 'completed').length;
  // 汇总各步骤已落库的费用（后端每步完成后写入 cost.total_cny）
  const totalCost = steps.reduce((sum, step) => {
    const amount = Number(step?.cost?.total_cny);
    return Number.isFinite(amount) ? sum + amount : sum;
  }, 0);
  return {
    key: `vibe-${id}`,
    source: 'vibe',
    rawId: id,
    project: 'vibe',
    title: String(topic.title || params.idea || id),
    status: vibeStatus(session),
    progress: steps.length ? Math.round((completed / steps.length) * 100) : 0,
    ts: toTimestamp(session.updated_at || session.created_at),
    href: `/pipelines/vibe?session=${encodeURIComponent(id)}`,
    cancellable: vibeStatus(session) === 'running',
    cost: totalCost > 0 ? { total_cny: Number(totalCost.toFixed(2)) } : null,
  };
}

function formatTime(ts: number) {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function TaskCard({
  item,
  cancelling,
  onCancel,
  actionBusy,
  onRerun,
  onExport,
}: {
  item: HistoryItem;
  cancelling: boolean;
  onCancel: (item: HistoryItem) => void;
  actionBusy?: string | null;
  onRerun?: (item: HistoryItem) => void;
  onExport?: (item: HistoryItem) => void;
}) {
  const meta = projectMeta(item.project);
  const status = STATUS_META[(item.status as StatusFilter)] || { label: item.status, badge: 'bg-white/[0.06] text-white/50', icon: ListOrdered };
  const StatusIcon = status.icon;
  const progress = Math.max(0, Math.min(100, Number(item.progress || 0)));

  return (
    <div className="hover-lift flex flex-col rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 transition-colors hover:border-[rgba(255,45,85,0.3)] hover:bg-white/[0.06]">
      <div className="flex items-center gap-2">
        <span className={clsx('rounded-md px-2 py-0.5 text-[11px] font-medium', meta.accent)}>{meta.label}</span>
        <span className={clsx('ml-auto flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium', status.badge)}>
          <StatusIcon className={clsx('h-3 w-3', item.status === 'running' && 'animate-spin')} />
          {status.label}
        </span>
        {item.cancellable && (
          <button
            type="button"
            onClick={() => onCancel(item)}
            disabled={cancelling}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-white/40 transition hover:bg-[rgba(248,81,73,0.14)] hover:text-[#ff8080] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cancelling ? '取消中…' : '取消'}
          </button>
        )}
      </div>

      <div className="mt-2.5 line-clamp-2 min-h-[2.5rem] text-[13px] font-medium leading-5 text-white/75">
        {item.title}
      </div>

      {(item.images?.length || item.video) && (
        <div className="mt-3 flex gap-1.5 overflow-hidden">
          {item.images?.slice(0, 4).map((src, index) => (
            <div
              key={`${src}-${index}`}
              className="relative h-16 w-16 flex-shrink-0 overflow-hidden rounded-lg border border-white/10 bg-white/[0.05]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" className="h-full w-full object-cover" loading="lazy" />
              {index === 3 && item.images && item.images.length > 4 && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-[11px] font-medium text-white">
                  +{item.images.length - 4}
                </span>
              )}
            </div>
          ))}
          {item.video && (
            <video
              src={item.video}
              className="h-16 w-24 flex-shrink-0 rounded-lg border border-white/10 bg-black object-cover"
              controls
              preload="metadata"
            />
          )}
        </div>
      )}

      <div className="mt-2 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
          <div
            className={clsx('h-full rounded-full', item.status === 'failed' ? 'bg-[#ff6b6b]' : 'bg-[linear-gradient(90deg,#ff2d55,#ff8a3d)]')}
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="w-9 text-right text-[10px] tabular-nums text-white/35">{progress}%</span>
      </div>

      <div className="mt-3 flex items-center gap-2 text-[11px] text-white/35">
        <span>创建于 {formatTime(item.ts)}</span>
        {formatCost(item.cost) ? (
          <span className="rounded bg-[rgba(255,184,0,0.12)] px-1.5 py-0.5 font-medium text-[#ffcf70]">
            花费 {formatCost(item.cost)}
          </span>
        ) : null}
        {item.status === 'pending' && item.queuePosition ? (
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-white/45">队列第 {item.queuePosition} 位</span>
        ) : null}
        {onRerun && item.source === 'pipeline' && (
          <button
            type="button"
            onClick={() => onRerun(item)}
            disabled={actionBusy === item.key}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-white/45 transition hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {actionBusy === item.key ? '提交中…' : '重跑'}
          </button>
        )}
        {onExport && item.source === 'pipeline' && item.status === 'completed' && (
          <button
            type="button"
            onClick={() => onExport(item)}
            className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-white/45 transition hover:bg-white/[0.08] hover:text-white"
          >
            <Download className="h-3 w-3" />
            导出
          </button>
        )}
        {item.href && (
          <Link href={item.href} className="ml-auto font-medium text-[#ff8b9c] hover:text-white">
            打开
          </Link>
        )}
      </div>
    </div>
  );
}

export default function HistoryPage() {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  // 一键重跑：用原任务参数重新提交一次生成（产品3）
  const handleRerun = async (item: HistoryItem) => {
    if (item.source !== 'pipeline') return;
    setActionBusy(item.key);
    try {
      await rerunPipeline(item.project, item.rawId);
      notifySuccess('已重新提交任务，可在本页查看进度');
      await load(true);
    } catch (e) {
      notifyError(e, '重新提交任务失败');
    } finally {
      setActionBusy(null);
    }
  };

  // 批量导出：把任务全部产物打包成 zip 下载（产品4）
  const handleExport = async (item: HistoryItem) => {
    try {
      const resp = await fetch(`/api/pipelines/${encodeURIComponent(item.rawId)}/export`);
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        notifyError(new Error(err.detail || '该任务没有可导出的产物文件'), '导出失败');
        return;
      }
      const blob = await resp.blob();
      const disposition = resp.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const filename = match ? decodeURIComponent(match[1]) : `${item.title || item.rawId}.zip`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      notifySuccess('产物已打包下载');
    } catch (e) {
      notifyError(e, '导出失败');
    }
  };

  const load = useCallback(async (silent: boolean) => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!silent) setRefreshing(true);
    try {
      const [pipelineTasks, sandboxTasks, sandboxHistory, sessions, vibeSessions, imageTextRecords] = await Promise.all([
        fetchPipelineTasks(300).catch(() => [] as PipelineTask[]),
        fetchSandboxTasks().catch(() => [] as SandboxTask[]),
        fetchSandboxHistory().catch(() => [] as SandboxHistoryRecord[]),
        fetchSessions().catch(() => [] as any[]),
        fetchVibeSessions(50).catch(() => [] as any[]),
        fetchImageTextHistory({ page: 1, pageSize: 100 })
          .then((data) => data.records)
          .catch(() => [] as any[]),
      ]);
      const activeSandboxIds = new Set(sandboxTasks.map(task => task.id));
      const merged = [
        ...pipelineTasks.map(pipelineItem),
        ...sandboxTasks.map(sandboxItem),
        ...sandboxHistory
          .filter(record => !activeSandboxIds.has(record.id))
          .map(sandboxHistoryItem),
        ...sessions.map(sessionItem),
        ...vibeSessions.map(vibeItem),
        ...imageTextRecords.map(imageTextHistoryItem),
      ].sort((a, b) => b.ts - a.ts);
      setItems(merged);
    } catch {
      // 保持上一次数据，等待下一轮轮询
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(true);
    const timer = window.setInterval(() => load(true), 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = { all: items.length, pending: 0, running: 0, waiting: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const item of items) {
      const key = item.status as StatusFilter;
      if (key in counts && key !== 'all') counts[key] += 1;
    }
    return counts;
  }, [items]);

  const projectOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const key of PROJECT_KEYS) counts.set(key, 0);
    for (const item of items) {
      counts.set(item.project, (counts.get(item.project) || 0) + 1);
    }
    // 未知流程追加在末尾，避免任务丢失
    return Array.from(counts.entries());
  }, [items]);

  const filtered = useMemo(() => {
    return items.filter(item => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (projectFilter !== 'all' && item.project !== projectFilter) return false;
      return true;
    });
  }, [items, statusFilter, projectFilter]);

  const groups = useMemo(() => {
    const map = new Map<string, HistoryItem[]>();
    for (const key of PROJECT_KEYS) map.set(key, []);
    for (const item of filtered) {
      if (!map.has(item.project)) map.set(item.project, []);
      map.get(item.project)!.push(item);
    }
    return Array.from(map.entries()).filter(([, list]) => list.length > 0);
  }, [filtered]);

  const handleCancel = async (item: HistoryItem) => {
    if (!window.confirm('确定取消该任务？正在执行的任务会立即中断。')) return;
    setCancelling(item.key);
    try {
      if (item.source === 'pipeline') {
        await cancelPipelineTask(item.rawId);
      } else if (item.source === 'sandbox') {
        await cancelSandboxTask(item.rawId);
      } else if (item.source === 'free_create') {
        await stopProject(item.rawId);
      } else if (item.source === 'vibe') {
        await cancelVibeSession(item.rawId);
      } else if (item.source === 'image_text') {
        await cancelImageTextGeneration(item.rawId);
      }
      await load(true);
    } catch (error: any) {
      notifyError(error, '取消任务失败');
    } finally {
      setCancelling(null);
    }
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <BrandHeader />

      <div className="w-full max-w-5xl px-5 pb-14 pt-6 sm:px-8 sm:pt-8">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-2">
          {STATUS_ORDER.map(key => {
            const meta = STATUS_META[key];
            const active = statusFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[13px] font-medium transition',
                  active
                    ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                    : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
                )}
              >
                {meta.label}
                <span className={clsx('rounded-full px-1.5 text-[11px]', active ? 'bg-[rgba(255,45,85,0.25)] text-[#ff9aa8]' : 'bg-white/[0.07] text-white/40')}>
                  {statusCounts[key]}
                </span>
              </button>
            );
          })}
          </div>
          <button
            type="button"
            onClick={() => load(false)}
            disabled={refreshing}
            className="ml-auto flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-[13px] font-medium text-white/60 transition hover:bg-white/[0.09] hover:text-white disabled:opacity-60"
          >
            <RefreshCw className={clsx('h-4 w-4', refreshing && 'animate-spin')} />
            刷新
          </button>
        </div>

        <div className="mt-4">
          <QueueOverview />
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setProjectFilter('all')}
            className={clsx(
              'rounded-full border px-3 py-1 text-[11px] font-medium transition',
              projectFilter === 'all'
                ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
            )}
          >
            全部流程 · {items.length}
          </button>
          {projectOptions.map(([project, count]) => {
            const meta = projectMeta(project);
            const active = projectFilter === project;
            return (
              <button
                key={project}
                type="button"
                onClick={() => setProjectFilter(project)}
                className={clsx(
                  'rounded-full border px-3 py-1 text-[11px] font-medium transition',
                  active ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
                )}
              >
                {meta.label} · {count}
              </button>
            );
          })}
        </div>

        <div className="mt-8 space-y-8">
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : groups.length ? (
            groups.map(([project, groupItems]) => {
              const meta = projectMeta(project);
              return (
                <section key={project}>
                  <div className="mb-2.5 flex items-center gap-2">
                    <h2 className="text-[13px] font-medium text-white/60">{meta.label}</h2>
                    <span className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[11px] text-white/45">{groupItems.length}</span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {groupItems.map(item => (
                      <TaskCard
                        key={item.key}
                        item={item}
                        cancelling={cancelling === item.key}
                        onCancel={handleCancel}
                        actionBusy={actionBusy}
                        onRerun={handleRerun}
                        onExport={handleExport}
                      />
                    ))}
                  </div>
                </section>
              );
            })
          ) : (
            <div className="flex h-40 items-center justify-center rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              当前筛选条件下暂无任务
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
