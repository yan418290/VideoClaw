'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Play,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Video as VideoIcon,
  XCircle,
  Clapperboard,
} from 'lucide-react';
import clsx from 'clsx';
import {
  cancelShortDramaSession,
  deleteShortDramaSession,
  fetchShortDramaSession,
  patchShortDramaStepArtifact,
  runShortDramaStep,
  type ShortDramaSession,
  type ShortDramaStepState,
} from '@/lib/workflowApi';

const STEP_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  plan: Layers,
  research: Search,
  proposal: FileText,
  assets: ImageIcon,
  video: VideoIcon,
  package: Package,
};

const STEP_HINTS: Record<string, string> = {
  plan: '拆解总时长与分段结构，确定每段时长、比例和短剧类型。',
  research: '按产品名调研卖点、目标人群与竞品说法，为剧情提供素材。',
  proposal: '生成完整短剧创意：标题、钩子、节拍、台词、品牌露出镜头。',
  assets: '生成商品参考图、开场首帧与封面图。',
  video: '逐段生成视频并自动拼接；结尾强制品牌/产品 hero shot 露出。',
  package: '整理标题、标签、转化口播与制作计划，输出最终成片信息。',
};

const ASSET_ITEMS = [
  { id: 'all', label: '全部素材' },
  { id: 'product_reference', label: '商品参考图' },
  { id: 'hook_first_frame', label: '开场首帧' },
  { id: 'cover', label: '封面图' },
];

function assetHref(path?: string) {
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

function StatusPill({ status }: { status: ShortDramaStepState['status'] }) {
  const map: Record<ShortDramaStepState['status'], { label: string; className: string; icon: React.ReactNode }> = {
    pending: { label: '待开始', className: 'bg-gray-100 text-gray-500', icon: <Clock className="h-3 w-3" /> },
    running: { label: '生成中', className: 'bg-blue-50 text-blue-600', icon: <Loader2 className="h-3 w-3 animate-spin" /> },
    completed: { label: '已完成', className: 'bg-emerald-50 text-emerald-600', icon: <CheckCircle2 className="h-3 w-3" /> },
    error: { label: '失败', className: 'bg-red-50 text-red-500', icon: <XCircle className="h-3 w-3" /> },
    cancelled: { label: '已取消', className: 'bg-gray-100 text-gray-500', icon: <XCircle className="h-3 w-3" /> },
  };
  const item = map[status] || map.pending;
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', item.className)}>
      {item.icon}
      {item.label}
    </span>
  );
}

function MediaThumb({ label, path, kind }: { label: string; path?: string; kind: 'image' | 'video' }) {
  if (!path) return null;
  return (
    <figure className="overflow-hidden rounded-lg border border-white/10 bg-gray-50">
      {kind === 'image' ? (
        <img src={assetHref(path)} alt={label} className="h-32 w-full bg-white object-contain" />
      ) : (
        <video src={assetHref(path)} controls className="h-32 w-full bg-black object-contain" />
      )}
      <figcaption className="truncate px-2 py-1 text-[11px] text-gray-500">{label}</figcaption>
    </figure>
  );
}

function ArtifactEditor({
  step,
  artifact,
  disabled,
  onSave,
}: {
  step: string;
  artifact: any;
  disabled: boolean;
  onSave: (artifact: any) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const raw = useMemo(() => (artifact ? JSON.stringify(artifact, null, 2) : ''), [artifact]);

  useEffect(() => {
    if (!open) setDraft(raw);
  }, [raw, open]);

  if (!artifact) return null;

  const save = async () => {
    let parsed: any;
    try {
      parsed = JSON.parse(draft);
    } catch {
      setNotice('JSON 格式有误，请检查后再保存');
      return;
    }
    if (parsed && typeof parsed === 'object' && 'preview' in parsed) {
      delete parsed.preview;
    }
    setSaving(true);
    setNotice('');
    try {
      await onSave(parsed);
      setNotice('已保存，后续步骤会使用修改后的结果');
    } catch (e: any) {
      setNotice(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-white/10">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center gap-1 px-3 py-2 text-left text-[11px] font-medium text-gray-500 hover:text-gray-700"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        查看 / 编辑本步产物
      </button>
      {open && (
        <div className="border-t border-white/[0.07] p-3">
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            spellCheck={false}
            className="h-56 w-full resize-y rounded-lg border border-white/10 bg-gray-50 px-3 py-2 font-mono text-[11px] leading-5 text-gray-700 outline-none focus:border-[rgba(255,45,85,0.5)]"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={save}
              disabled={disabled || saving}
              className={clsx(
                'inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-medium',
                disabled || saving
                  ? 'cursor-not-allowed bg-gray-100 text-gray-400'
                  : 'bg-blue-500 text-white hover:bg-blue-600',
              )}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              保存修改
            </button>
            <button
              type="button"
              onClick={() => setDraft(raw)}
              disabled={saving}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-[11px] text-gray-500 hover:bg-gray-50"
            >
              还原
            </button>
            {notice && <span className="text-[11px] text-gray-500">{notice}</span>}
          </div>
          <p className="mt-1 text-[11px] text-gray-400">当前步骤：{step}。保存后可直接重跑后续步骤。</p>
        </div>
      )}
    </div>
  );
}

function PlanSummary({ artifact }: { artifact: any }) {
  if (!artifact) return null;
  const plan = Array.isArray(artifact.segment_plan) ? artifact.segment_plan : [];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 text-[11px] text-gray-500">
        <span className="rounded-md bg-gray-100 px-2 py-1">总时长 {artifact.effective_duration ?? '-'}s</span>
        <span className="rounded-md bg-gray-100 px-2 py-1">比例 {artifact.video_ratio || '-'}</span>
        <span className="rounded-md bg-gray-100 px-2 py-1">类型 {artifact.drama_type || '-'}</span>
        <span className="rounded-md bg-gray-100 px-2 py-1">{plan.length} 段</span>
      </div>
      {plan.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-white/10">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-2 py-1.5 font-medium">段</th>
                <th className="px-2 py-1.5 font-medium">时长</th>
                <th className="px-2 py-1.5 font-medium">作用</th>
              </tr>
            </thead>
            <tbody>
              {plan.map((item: any, index: number) => (
                <tr key={index} className="border-t border-white/[0.07] text-gray-600">
                  <td className="px-2 py-1.5">{item.index ?? index + 1}</td>
                  <td className="px-2 py-1.5">{item.duration}s</td>
                  <td className="px-2 py-1.5">{item.role || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ProposalSummary({ artifact }: { artifact: any }) {
  if (!artifact) return null;
  return (
    <div className="space-y-1.5 text-[11px] leading-5 text-gray-600">
      {artifact.title && <div><span className="text-gray-400">标题：</span>{artifact.title}</div>}
      {artifact.logline && <div><span className="text-gray-400">一句话：</span>{artifact.logline}</div>}
      {artifact.hook_text && <div><span className="text-gray-400">开场钩子：</span>{artifact.hook_text}</div>}
      {artifact.conversion_line && <div><span className="text-gray-400">结尾口播：</span>{artifact.conversion_line}</div>}
      {artifact.product_exposure && <div><span className="text-gray-400">产品露出：</span>{artifact.product_exposure}</div>}
      {Array.isArray(artifact.beats) && (
        <div className="text-gray-400">共 {artifact.beats.length} 个节拍</div>
      )}
    </div>
  );
}

function StepCard({
  step,
  state,
  sessionRunning,
  onRun,
  onSave,
}: {
  step: string;
  state: ShortDramaStepState;
  sessionRunning: boolean;
  onRun: (step: string, options: { instruction?: string; item?: string; segment_index?: number }) => Promise<void>;
  onSave: (step: string, artifact: any) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(step === 'plan');
  const [instruction, setInstruction] = useState('');
  const [item, setItem] = useState('all');
  const [segment, setSegment] = useState('all');
  const [busy, setBusy] = useState(false);
  const Icon = STEP_ICONS[step] || Clapperboard;
  const artifact = state.artifact;
  const status = state.status || 'pending';
  const segmentCount = Array.isArray(artifact?.segments) ? artifact.segments.length : 0;

  const run = async () => {
    const options: { instruction?: string; item?: string; segment_index?: number } = {};
    if (instruction.trim()) options.instruction = instruction.trim();
    if (step === 'assets' && item !== 'all') options.item = item;
    if (step === 'video' && segment !== 'all') options.segment_index = Number(segment);
    setBusy(true);
    try {
      await onRun(step, options);
    } finally {
      setBusy(false);
    }
  };

  const disabled = busy || sessionRunning;

  return (
    <div
      className={clsx(
        'rounded-xl border transition-colors',
        status === 'running' ? 'border-blue-200 bg-blue-50/30' : 'glass-soft',
      )}
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {expanded ? <ChevronDown className="h-4 w-4 shrink-0 text-gray-300" /> : <ChevronRight className="h-4 w-4 shrink-0 text-gray-300" />}
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500">
            <Icon className="h-4 w-4" />
          </span>
          <span className="truncate text-[13px] font-medium text-gray-700">
            {sessionStepLabel(step)}
          </span>
          <StatusPill status={status} />
        </button>
        <button
          type="button"
          onClick={run}
          disabled={disabled}
          className={clsx(
            'inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-medium',
            disabled
              ? 'cursor-not-allowed bg-gray-100 text-gray-400'
              : status === 'pending'
                ? 'bg-blue-500 text-white hover:bg-blue-600'
                : 'border border-white/10 text-gray-600 hover:bg-gray-50',
          )}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : status === 'pending' ? (
            <Play className="h-3.5 w-3.5" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {status === 'pending' ? '开始此步' : '重新生成'}
        </button>
      </div>

      {expanded && (
        <div className="space-y-3 border-t border-white/[0.07] px-3 py-3">
          <p className="text-[11px] text-gray-400">{STEP_HINTS[step]}</p>
          {state.error && <p className="text-[11px] text-red-500">{state.error}</p>}
          {Array.isArray(state.warnings) && state.warnings.length > 0 && (
            <ul className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
              {state.warnings.map((warning, index) => <li key={index}>· {warning}</li>)}
            </ul>
          )}

          {step === 'plan' && <PlanSummary artifact={artifact} />}
          {step === 'proposal' && <ProposalSummary artifact={artifact} />}

          {step === 'assets' && artifact && (
            <div className="grid grid-cols-2 gap-2">
              <MediaThumb label="商品参考图" path={artifact.product_reference} kind="image" />
              <MediaThumb label="开场首帧" path={artifact.hook_first_frame} kind="image" />
              <MediaThumb label="封面图" path={artifact.cover} kind="image" />
              <MediaThumb label="产品原图" path={artifact.product_image} kind="image" />
            </div>
          )}

          {step === 'video' && artifact && (
            <div className="space-y-2">
              <MediaThumb label="最终成片" path={artifact.final_video} kind="video" />
              {Array.isArray(artifact.segments) && artifact.segments.length > 1 && (
                <div className="grid grid-cols-2 gap-2">
                  {artifact.segments.map((seg: any) => (
                    <MediaThumb
                      key={seg.index}
                      label={`第 ${seg.index} 段 · ${seg.duration}s`}
                      path={seg.path}
                      kind="video"
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {step === 'package' && artifact && (
            <div className="space-y-2 text-[11px] text-gray-600">
              <MediaThumb label="最终成片" path={artifact.final_video} kind="video" />
              {Array.isArray(artifact.titles) && artifact.titles.length > 0 && (
                <div><span className="text-gray-400">标题：</span>{artifact.titles.join(' / ')}</div>
              )}
              {Array.isArray(artifact.tags) && artifact.tags.length > 0 && (
                <div><span className="text-gray-400">标签：</span>{artifact.tags.join(' ')}</div>
              )}
              {artifact.conversion_line && (
                <div><span className="text-gray-400">结尾口播：</span>{artifact.conversion_line}</div>
              )}
              {artifact.product_exposure && (
                <div><span className="text-gray-400">产品露出：</span>{artifact.product_exposure}</div>
              )}
            </div>
          )}

          <div className="space-y-2 rounded-lg bg-gray-50 px-3 py-2">
            <textarea
              value={instruction}
              onChange={e => setInstruction(e.target.value)}
              placeholder="本次重新生成的额外要求（可选），如：结尾多给产品 2 秒特写"
              className="min-h-[54px] w-full resize-none rounded-lg border glass-soft px-2.5 py-2 text-[11px] text-gray-700 outline-none focus:border-[rgba(255,45,85,0.5)]"
            />
            {step === 'assets' && (
              <select
                value={item}
                onChange={e => setItem(e.target.value)}
                className="h-8 rounded-lg border glass-soft px-2 text-[11px] text-gray-600 outline-none"
              >
                {ASSET_ITEMS.map(option => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
            )}
            {step === 'video' && segmentCount > 0 && (
              <select
                value={segment}
                onChange={e => setSegment(e.target.value)}
                className="h-8 rounded-lg border glass-soft px-2 text-[11px] text-gray-600 outline-none"
              >
                <option value="all">重新生成全部段落</option>
                {Array.from({ length: segmentCount }).map((_, index) => (
                  <option key={index} value={String(index + 1)}>只重新生成第 {index + 1} 段</option>
                ))}
              </select>
            )}
          </div>

          {artifact && <ArtifactEditor step={step} artifact={artifact} disabled={disabled} onSave={data => onSave(step, data)} />}
        </div>
      )}
    </div>
  );
}

function sessionStepLabel(step: string) {
  const labels: Record<string, string> = {
    plan: '分段规划',
    research: '产品调研',
    proposal: '创意方案',
    assets: '视觉素材',
    video: '分段成片',
    package: '包装输出',
  };
  return labels[step] || step;
}

export default function ShortDramaWorkflow({
  session,
  onChange,
  onDeleted,
}: {
  session: ShortDramaSession;
  onChange: (session: ShortDramaSession) => void;
  onDeleted?: () => void;
}) {
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const running = useMemo(() => {
    if (session.running) return true;
    return Object.values(session.steps || {}).some(step => step.status === 'running');
  }, [session]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      onChange(await fetchShortDramaSession(session.session_id));
    } catch (e: any) {
      setError(e.message || '刷新失败');
    } finally {
      setRefreshing(false);
    }
  }, [session.session_id, onChange]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      fetchShortDramaSession(session.session_id)
        .then(onChange)
        // 轮询每 2.5 秒触发一次，失败保持静默，避免 Toast 刷屏
        .catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [running, session.session_id, onChange]);

  const run = useCallback(
    async (step: string, options: { instruction?: string; item?: string; segment_index?: number }) => {
      setError('');
      try {
        onChange(await runShortDramaStep(session.session_id, step, options));
      } catch (e: any) {
        setError(e.message || '步骤启动失败');
        throw e;
      }
    },
    [session.session_id, onChange],
  );

  const save = useCallback(
    async (step: string, artifact: any) => {
      onChange(await patchShortDramaStepArtifact(session.session_id, step, artifact));
    },
    [session.session_id, onChange],
  );

  const cancel = async () => {
    setCancelling(true);
    setError('');
    try {
      onChange(await cancelShortDramaSession(session.session_id));
    } catch (e: any) {
      setError(e.message || '取消失败');
    } finally {
      setCancelling(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteShortDramaSession(session.session_id);
      onDeleted?.();
    } catch (e: any) {
      setError(e.message || '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const order = session.step_order?.length
    ? session.step_order
    : ['plan', 'research', 'proposal', 'assets', 'video', 'package'];
  const params = session.params || {};

  return (
    <section className="rounded-2xl border glass-soft p-5 ">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <Clapperboard className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-[13px] font-semibold text-gray-800">微短剧逐步创作</h2>
            <p className="text-[11px] text-gray-400">
              {params.product_name || '未命名'} · {params.duration || '-'}s · {params.video_ratio || '-'}
            </p>
          </div>
        </div>
        {running && (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] text-blue-600">
            <Loader2 className="h-3 w-3 animate-spin" />
            正在生成
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {running && (
            <button
              type="button"
              onClick={cancel}
              disabled={cancelling}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-gray-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cancelling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
              取消当前步骤
            </button>
          )}
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-gray-500 hover:bg-gray-50"
          >
            {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            刷新
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={deleting || running}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-gray-500 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300"
          >
            {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            删除
          </button>
        </div>
      </header>

      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-[11px] text-red-500">{error}</p>}

      <div className="space-y-2.5">
        {order.map(step => (
          <StepCard
            key={step}
            step={step}
            state={session.steps?.[step] || { status: 'pending' }}
            sessionRunning={Boolean(session.running)}
            onRun={run}
            onSave={save}
          />
        ))}
      </div>

      <p className="mt-3 text-[11px] leading-5 text-gray-400">
        提示：每一步都可以修改产物或重新生成；重新生成某一步后，依赖它的后续步骤需要重新运行。
      </p>
    </section>
  );
}
