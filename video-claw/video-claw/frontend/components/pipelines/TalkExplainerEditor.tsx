'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Info,
  Loader2,
  Play,
  Plus,
  Save,
  Trash2,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import BrandHeader from '@/components/BrandHeader';
import { notifyError } from '@/lib/notify';
import {
  cancelPipelineTask,
  fetchPipelineTask,
  fetchPipelineTasks,
  fetchTalkExplainerThumbnails,
  previewTalkExplainerCard,
  startTalkExplainerPipeline,
  subscribePipelineTask,
  type PipelineTask,
  type PipelineTaskEvent,
} from '@/lib/workflowApi';

const RATIOS = ['16:9', '9:16', '1:1'] as const;
const MAX_SHOTS = 12;

type EditorShot = {
  title: string;
  narration: string;
  keywords: string[];
  image: number;
  duration: number;
};

type ProjectMeta = {
  topic: string;
  audience: string;
  tone: string;
  narration: string;
  sourceText: string;
  accentColor: string;
  brandName: string;
  ratio: string;
  duration: number;
  references: string[];
  videos: string[];
  bgmPath: string;
  ttsProvider: string;
  ttsVoice: string;
  ttsSpeed: number;
  subtitle: boolean;
};

const DEFAULT_META: ProjectMeta = {
  topic: '',
  audience: '',
  tone: '',
  narration: '',
  sourceText: '',
  accentColor: '#4a7dff',
  brandName: '口播讲解',
  ratio: '16:9',
  duration: 60,
  references: [],
  videos: [],
  bgmPath: '',
  ttsProvider: 'mimo',
  ttsVoice: 'mimo_default',
  ttsSpeed: 1.0,
  subtitle: true,
};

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

/** 把动画脚本注入镜头卡 HTML，让预览按镜头时长循环播放。 */
function injectAnim(html: string, duration: number) {
  if (!html) return '';
  const seconds = Math.max(0.8, Number(duration) || 3);
  const script = `<script>(function(){var d=${seconds.toFixed(2)};var t0=performance.now();function f(now){var p=((now-t0)/(d*1000))%1;document.body.style.setProperty('--t',p.toFixed(4));requestAnimationFrame(f);}requestAnimationFrame(f);})();</script>`;
  return html.includes('</body>') ? html.replace('</body>', `${script}</body>`) : html + script;
}

function previewWidthClass(ratio: string) {
  if (ratio === '9:16') return 'max-w-[280px]';
  if (ratio === '1:1') return 'max-w-[420px]';
  return 'max-w-full';
}

function parseKeywords(text: string) {
  return text
    .split(/[,，、]/)
    .map(item => item.trim())
    .filter(Boolean)
    .slice(0, 3);
}

export default function TalkExplainerEditor() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTask = searchParams.get('task') || '';

  const [meta, setMeta] = useState<ProjectMeta>(DEFAULT_META);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [shots, setShots] = useState<EditorShot[]>([]);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [selected, setSelected] = useState(0);
  const [sourceTask, setSourceTask] = useState<PipelineTask | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ratioHintOpen, setRatioHintOpen] = useState(false);
  const [error, setError] = useState('');
  const [pendingTask, setPendingTask] = useState<PipelineTask | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [cancellingPending, setCancellingPending] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);

  const totalDuration = useMemo(
    () => shots.reduce((sum, shot) => sum + Math.max(0.5, shot.duration), 0),
    [shots],
  );
  const selectedShot = shots[selected];

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        let target: PipelineTask | undefined;
        if (requestedTask) {
          try {
            target = await fetchPipelineTask(requestedTask);
          } catch {
            target = undefined;
          }
        }
        if (!target) {
          const records = await fetchPipelineTasks(100);
          target = records.find(
            item =>
              item.pipeline === 'talk_explainer' &&
              item.status === 'completed' &&
              Array.isArray(item.output?.shots) &&
              item.output.shots.length > 0,
          );
        }
        if (!alive) return;

        if (target && ['pending', 'running'].includes(target.status)) {
          setPendingTask(target);
          setShots([]);
          return;
        }
        setPendingTask(null);

        const output = target?.output || {};
        const rawShots: any[] = Array.isArray(output.shots) ? output.shots : [];
        if (!target || !rawShots.length) {
          setError(
            target?.error ||
              (target?.status === 'cancelled' ? '任务已取消' : '没有找到可分镜编辑的已完成口播讲解，请先回到创作页生成一条。'),
          );
          setShots([]);
          return;
        }

        const input = target.input || {};
        const references = Array.isArray(input.references)
          ? input.references.filter((path: any) => typeof path === 'string' && path)
          : [];
        const videos = Array.isArray(input.videos)
          ? input.videos.filter((path: any) => typeof path === 'string' && path)
          : [];
        setSourceTask(target);
        setMeta({
          topic: input.topic || output.topic || '',
          audience: input.audience || '',
          tone: input.tone || '',
          narration: input.narration || '',
          sourceText: input.source_text || '',
          accentColor: input.accent_color || output.accent_color || '#4a7dff',
          brandName: input.brand_name || output.brand_name || '口播讲解',
          ratio: input.ratio || output.ratio || '16:9',
          duration: Number(input.duration) > 0 ? Number(input.duration) : 60,
          references,
          videos,
          bgmPath: input.bgm_path || '',
          ttsProvider: input.tts_provider || 'mimo',
          ttsVoice: input.tts_voice || 'mimo_default',
          ttsSpeed: typeof input.tts_speed === 'number' ? input.tts_speed : 1.0,
          subtitle: typeof input.subtitle === 'boolean' ? input.subtitle : true,
        });
        setThumbnails(references.map(() => ''));
        setTitle(output.title || input.topic || '');
        setSummary(output.summary || '');
        setShots(
          rawShots.map((shot: any) => ({
            title: typeof shot.title === 'string' ? shot.title : '',
            narration: typeof shot.narration === 'string' ? shot.narration : '',
            keywords: Array.isArray(shot.keywords) ? shot.keywords.slice(0, 3).map((item: any) => String(item)) : [],
            image: Number.isFinite(Number(shot.image)) ? Number(shot.image) : 0,
            duration: Number(shot.duration) > 0 ? Number(shot.duration) : 6,
          })),
        );
        setSelected(0);

        if (references.length) {
          fetchTalkExplainerThumbnails(references)
            .then(images => {
              if (alive) setThumbnails(images);
            })
            .catch((error) => notifyError(error, '加载缩略图失败'));
        }
      } catch (e: any) {
        if (alive) setError(e?.message || '加载分镜失败');
      } finally {
        if (alive) setLoading(false);
      }
    };
    load().catch((error) => notifyError(error, '加载分镜失败'));
    return () => {
      alive = false;
    };
  }, [requestedTask, reloadTick]);

  // 任务未完成时订阅进度；完成后重新载入分镜
  useEffect(() => {
    if (!pendingTask || !['pending', 'running'].includes(pendingTask.status)) return;
    const taskId = pendingTask.task_id;
    const sync = async () => {
      try {
        const fresh = await fetchPipelineTask(taskId);
        if (fresh.status === 'completed') {
          setPendingTask(null);
          setReloadTick(value => value + 1);
        } else if (!['pending', 'running'].includes(fresh.status)) {
          setPendingTask(null);
          setError(fresh.error || (fresh.status === 'cancelled' ? '任务已取消' : '任务生成失败'));
        } else {
          setPendingTask(prev => (prev && prev.task_id === taskId ? fresh : prev));
        }
      } catch {
        // 单次轮询失败忽略，定时器与 SSE 会继续同步
      }
    };
    const timer = setInterval(() => {
      sync().catch(() => undefined);
    }, 3000);
    const unsubscribe = subscribePipelineTask(
      taskId,
      (event: PipelineTaskEvent) => {
        if (event.type === 'snapshot' || event.type === 'progress') {
          setPendingTask(prev =>
            prev && prev.task_id === event.task_id
              ? { ...prev, status: event.status || prev.status, progress: event.progress ?? prev.progress }
              : prev,
          );
          return;
        }
        sync().catch(() => undefined);
      },
      () => undefined,
    );
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [pendingTask?.task_id, pendingTask?.status]);

  const cancelPending = async () => {
    if (!pendingTask || cancellingPending) return;
    setCancellingPending(true);
    try {
      const fresh = await cancelPipelineTask(pendingTask.task_id);
      if (fresh.status === 'completed') {
        setPendingTask(null);
        setReloadTick(value => value + 1);
      } else {
        setPendingTask(null);
        setError('任务已取消');
      }
    } catch (e: any) {
      notifyError(e, '取消生成失败');
    } finally {
      setCancellingPending(false);
    }
  };

  useEffect(() => {
    const shot = shots[selected];
    if (!shot) {
      setPreviewHtml('');
      return;
    }
    const total = shots.reduce((sum, item) => sum + Math.max(0.5, item.duration), 0) || 1;
    let acc = 0;
    for (let index = 0; index < selected; index += 1) acc += Math.max(0.5, shots[index].duration);
    const start = acc / total;
    const end = Math.min(1, start + Math.max(0.5, shot.duration) / total);

    const timer = setTimeout(() => {
      setPreviewLoading(true);
      previewTalkExplainerCard({
        shot: { ...shot, keywords: shot.keywords.filter(item => item.trim()) },
        references: meta.references,
        accent_color: meta.accentColor,
        brand_name: meta.brandName,
        ratio: meta.ratio,
        progress_start: start,
        progress_end: end,
      })
        .then(html => setPreviewHtml(injectAnim(html, shot.duration)))
        .catch((error) => notifyError(error, '生成预览失败'))
        .finally(() => setPreviewLoading(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [shots, selected, meta.references, meta.accentColor, meta.brandName, meta.ratio]);

  const patchMeta = (patch: Partial<ProjectMeta>) => setMeta(prev => ({ ...prev, ...patch }));

  const patchShot = (index: number, patch: Partial<EditorShot>) => {
    setShots(prev => prev.map((shot, i) => (i === index ? { ...shot, ...patch } : shot)));
  };

  const moveShot = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= shots.length) return;
    setShots(prev => prev.map((shot, i) => (i === index ? prev[target] : i === target ? prev[index] : shot)));
    setSelected(target);
  };

  const removeShot = (index: number) => {
    if (shots.length <= 1) {
      setError('至少保留 1 个分镜');
      return;
    }
    setError('');
    setShots(prev => prev.filter((_, i) => i !== index));
    setSelected(prev => (prev === index ? Math.max(0, index - 1) : prev > index ? prev - 1 : prev));
  };

  const addShot = () => {
    if (shots.length >= MAX_SHOTS) {
      setError(`最多 ${MAX_SHOTS} 个分镜`);
      return;
    }
    setError('');
    const insertAt = Math.min(shots.length - 1, selected + 1);
    setShots(prev => {
      const next = [...prev];
      next.splice(insertAt, 0, {
        title: '新的分镜',
        narration: '',
        keywords: [],
        image: 0,
        duration: 6,
      });
      return next;
    });
    setSelected(insertAt);
  };

  const save = async () => {
    if (saving || !shots.length) return;
    if (!meta.topic.trim()) {
      setError('缺少讲解主题，无法重新渲染');
      return;
    }
    const emptyIndex = shots.findIndex(shot => !shot.narration.trim());
    if (emptyIndex >= 0) {
      setError(`分镜 ${emptyIndex + 1} 的口播解说词不能为空`);
      setSelected(emptyIndex);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const started = await startTalkExplainerPipeline({
        topic: meta.topic.trim(),
        audience: meta.audience || undefined,
        tone: meta.tone || undefined,
        narration: meta.narration || undefined,
        source_text: meta.sourceText || undefined,
        accent_color: meta.accentColor,
        brand_name: meta.brandName || undefined,
        ratio: meta.ratio,
        duration: Math.max(15, Math.min(300, Math.round(totalDuration))),
        references: meta.references,
        videos: meta.videos,
        bgm_path: meta.bgmPath || undefined,
        tts_provider: meta.ttsProvider,
        tts_voice: meta.ttsVoice,
        tts_speed: meta.ttsSpeed,
        subtitle: meta.subtitle,
        storyboard: {
          title: title.trim() || meta.topic.trim(),
          summary: summary.trim(),
          shots: shots.map(shot => ({
            title: shot.title.trim(),
            narration: shot.narration.trim(),
            keywords: shot.keywords.filter(item => item.trim()),
            duration: shot.duration,
            image: shot.image,
          })),
        },
      });
      router.replace(`/pipelines/talk-explainer/editor?task=${started.task_id}`);
      setSaving(false);
    } catch (e: any) {
      setError(e?.message || '保存失败');
      setSaving(false);
    }
  };

  const durationOutOfRange = totalDuration < 15 || totalDuration > 300;
  const finalVideoHref = assetHref(sourceTask?.output?.video as string | undefined);

  return (
    <div className="min-h-screen bg-gray-50/50 overflow-y-auto">
      <BrandHeader />

      <div className="w-full max-w-6xl mx-auto px-6 pt-10 pb-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link
              href="/pipelines/talk-explainer"
              className="mb-2 inline-flex items-center gap-1 text-xs text-gray-400 transition-colors hover:text-blue-600"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回口播讲解
            </Link>
            <div className="flex items-center gap-2">
              <Clapperboard className="h-6 w-6 text-blue-600" />
              <h1 className="text-xl font-bold text-gray-800">分镜编辑器</h1>
              {sourceTask && (
                <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-400">
                  源任务 {sourceTask.task_id.slice(0, 8)}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-gray-500">
              调整每个分镜的标题、口播稿、关键词、时长与配图，保存后按新分镜重新渲染成片
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className={clsx('text-xs', durationOutOfRange ? 'text-red-500' : 'text-gray-400')}>
              总时长 {totalDuration.toFixed(1)}s
            </span>
            {finalVideoHref && (
              <a
                href={finalVideoHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs text-blue-600 transition-colors hover:bg-blue-100"
              >
                <Play className="h-3.5 w-3.5" />
                查看上次成片
              </a>
            )}
            <button
              type="button"
              onClick={() => save().catch((error) => notifyError(error, '保存分镜失败'))}
              disabled={saving || loading || !shots.length}
              className={clsx(
                'primary-cta flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors',
                saving || loading || !shots.length ? 'cursor-not-allowed opacity-40' : '',
              )}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? '提交中…' : '保存并生成'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在载入分镜…
          </div>
        ) : pendingTask ? (
          <div className="rounded-2xl border border-gray-200 bg-white p-10 shadow-sm">
            <div className="mx-auto flex max-w-md flex-col items-center gap-3 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              <div className="text-sm text-gray-600">
                {pendingTask.status === 'pending'
                  ? '任务排队中，马上开始生成…'
                  : pendingTask.message || 'AI 正在生成口播稿与分镜并渲染成片…'}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                <div
                  className="h-full rounded-full bg-blue-500 transition-all"
                  style={{ width: `${Math.max(0, Math.min(100, pendingTask.progress || 0))}%` }}
                />
              </div>
              <div className="flex items-center gap-3 text-[11px] text-gray-400">
                <span>{Math.max(0, Math.min(100, pendingTask.progress || 0))}% · 完成后自动进入编辑</span>
                <button
                  type="button"
                  onClick={() => cancelPending().catch((error) => notifyError(error, '取消生成失败'))}
                  disabled={cancellingPending}
                  className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-[11px] text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                >
                  {cancellingPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                  取消生成
                </button>
              </div>
            </div>
          </div>
        ) : !shots.length ? (
          <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-500">
            {error || '没有可编辑的分镜'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 items-start lg:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.85fr)]">
            <div className="space-y-4">
              <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-gray-700">视频标题与简介</h2>
                <input
                  value={title}
                  maxLength={20}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="视频标题（≤20字）"
                  className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                />
                <input
                  value={summary}
                  maxLength={30}
                  onChange={e => setSummary(e.target.value)}
                  placeholder="一句话简介（≤30字）"
                  className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-500">品牌名称</label>
                    <input
                      value={meta.brandName}
                      maxLength={30}
                      onChange={e => patchMeta({ brandName: e.target.value })}
                      className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-500">主色调</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={meta.accentColor}
                        onChange={e => patchMeta({ accentColor: e.target.value })}
                        className="h-10 w-12 cursor-pointer rounded-lg border border-gray-200 bg-white p-1"
                      />
                      <input
                        value={meta.accentColor}
                        onChange={e => patchMeta({ accentColor: e.target.value })}
                        className="h-10 flex-1 rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-500">画幅比例</label>
                    <div className="grid h-10 grid-cols-3 rounded-lg bg-gray-100 p-1 text-sm">
                      {RATIOS.map(item => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            patchMeta({ ratio: item });
                            if (item !== '16:9') setRatioHintOpen(true);
                          }}
                          className={clsx(
                            'rounded-md transition-colors',
                            meta.ratio === item ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500',
                          )}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-gray-700">分镜（{shots.length}）</h2>
                  <button
                    type="button"
                    onClick={addShot}
                    disabled={shots.length >= MAX_SHOTS}
                    className={clsx(
                      'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                      shots.length >= MAX_SHOTS
                        ? 'cursor-not-allowed bg-gray-100 text-gray-300'
                        : 'bg-blue-50 text-blue-600 hover:bg-blue-100',
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增分镜
                  </button>
                </div>
                <div className="space-y-2">
                  {shots.map((shot, index) => (
                    <div
                      key={index}
                      onClick={() => setSelected(index)}
                      className={clsx(
                        'flex cursor-pointer items-center gap-2 rounded-lg border p-2 transition-colors',
                        selected === index
                          ? 'border-blue-300 bg-blue-50/40'
                          : 'border-gray-200 hover:border-gray-300',
                      )}
                    >
                      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded bg-gray-100 text-[11px] font-medium text-gray-500">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-blue-600">分镜 {index + 1}</span>
                          <span className="text-[10px] text-gray-400">{shot.duration.toFixed(1)}s</span>
                        </div>
                        <div className="truncate text-xs font-medium text-gray-700">
                          {shot.title || shot.narration.slice(0, 14) || '未命名分镜'}
                        </div>
                      </div>
                      <div className="flex flex-shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          title="上移"
                          disabled={index === 0}
                          onClick={event => {
                            event.stopPropagation();
                            moveShot(index, -1);
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:cursor-not-allowed disabled:text-gray-200"
                        >
                          <ChevronUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="下移"
                          disabled={index === shots.length - 1}
                          onClick={event => {
                            event.stopPropagation();
                            moveShot(index, 1);
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:cursor-not-allowed disabled:text-gray-200"
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="删除"
                          disabled={shots.length <= 1}
                          onClick={event => {
                            event.stopPropagation();
                            removeShot(index);
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:text-gray-200"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {selectedShot && (
                <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-gray-700">分镜 {selected + 1} 编辑</h2>
                    <span className="text-[11px] text-gray-400">口播解说词为必填</span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-gray-500">分镜标题</label>
                      <input
                        value={selectedShot.title}
                        maxLength={14}
                        onChange={e => patchShot(selected, { title: e.target.value })}
                        placeholder="不超过 14 字"
                        className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-gray-500">
                        镜头时长 <span className="text-blue-600">{selectedShot.duration.toFixed(1)}s</span>
                      </label>
                      <input
                        type="range"
                        min={2}
                        max={20}
                        step={0.5}
                        value={selectedShot.duration}
                        onChange={e => patchShot(selected, { duration: Number(e.target.value) })}
                        className="mt-2 w-full accent-blue-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-500">
                      口播解说词 <span className="text-red-400">*</span>
                    </label>
                    <textarea
                      value={selectedShot.narration}
                      maxLength={400}
                      onChange={e => patchShot(selected, { narration: e.target.value })}
                      rows={4}
                      placeholder="分镜的口播解说词，建议 40-90 字"
                      className="w-full resize-y rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-500">
                      关键词 <span className="text-gray-400">（逗号分隔，最多 3 个）</span>
                    </label>
                    <input
                      value={selectedShot.keywords.join('，')}
                      onChange={e => patchShot(selected, { keywords: parseKeywords(e.target.value) })}
                      placeholder="例如：效率，方法论，实操"
                      className="h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-500">参考配图</label>
                    <select
                      value={selectedShot.image}
                      onChange={e => patchShot(selected, { image: Number(e.target.value) })}
                      className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:border-blue-300 focus:outline-none"
                    >
                      {meta.references.length ? (
                        meta.references.map((_, index) => (
                          <option key={index} value={index}>
                            参考图 {index + 1}
                          </option>
                        ))
                      ) : (
                        <option value={0}>默认占位</option>
                      )}
                    </select>
                    {!!meta.references.length && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {meta.references.map((path, index) => {
                          const src = thumbnails[index] || assetHref(path);
                          return (
                            <button
                              key={`${path}-${index}`}
                              type="button"
                              onClick={() => patchShot(selected, { image: index })}
                              className={clsx(
                                'flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border-2 bg-gray-50 text-[11px] text-gray-400 transition-colors',
                                selectedShot.image === index
                                  ? 'border-blue-300'
                                  : 'border-transparent hover:border-gray-300',
                              )}
                              title={`参考图 ${index + 1}`}
                            >
                              {src ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={src} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <span>图 {index + 1}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {error && (
                <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">
                  {error}
                </div>
              )}
            </div>

            <section className="space-y-4 lg:sticky lg:top-6">
              <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-gray-700">实时预览</h2>
                  <span className="flex items-center gap-1 text-[11px] text-gray-400">
                    {previewLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                    分镜 {selected + 1} / {shots.length}
                  </span>
                </div>
                <div
                  className={clsx(
                    'mx-auto w-full overflow-hidden rounded-xl border border-gray-200 bg-black',
                    previewWidthClass(meta.ratio),
                  )}
                  style={{ aspectRatio: meta.ratio.replace(':', ' / ') }}
                >
                  {previewHtml ? (
                    <iframe
                      title="分镜预览"
                      srcDoc={previewHtml}
                      sandbox="allow-scripts"
                      className="h-full w-full border-0"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-gray-500">
                      预览生成中…
                    </div>
                  )}
                </div>
                <p className="mt-2 text-center text-[11px] text-gray-400">
                  {meta.brandName} · {meta.ratio} · 与成片使用同一套镜头卡
                </p>
              </div>

              <div className="space-y-1.5 rounded-2xl border border-gray-200 bg-white p-4 text-xs text-gray-500 shadow-sm">
                <div className="flex justify-between">
                  <span>分镜数</span>
                  <span className="text-gray-700">{shots.length}</span>
                </div>
                <div className="flex justify-between">
                  <span>分镜总时长</span>
                  <span className={durationOutOfRange ? 'text-red-500' : 'text-gray-700'}>
                    {totalDuration.toFixed(1)}s
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>目标时长</span>
                  <span className="text-gray-700">{meta.duration}s</span>
                </div>
                <p className="pt-1 text-[11px] leading-relaxed text-gray-400">
                  保存后将按此分镜重新渲染，跳过智能体文案生成；总时长建议控制在 15-300 秒。
                </p>
              </div>
            </section>
          </div>
        )}
      </div>

      {ratioHintOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setRatioHintOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <Info className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-gray-800">建议使用 16:9 画幅</h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-500">
                  为了更好的视频效果，建议选择 16:9。当前已选择 {meta.ratio}，仍可继续生成。
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRatioHintOpen(false)}
                className="h-9 rounded-lg border border-gray-200 px-3 text-sm text-gray-600 transition-colors hover:bg-gray-50"
              >
                继续使用 {meta.ratio}
              </button>
              <button
                type="button"
                onClick={() => {
                  patchMeta({ ratio: '16:9' });
                  setRatioHintOpen(false);
                }}
                className="primary-cta h-9 rounded-lg px-4 text-sm font-semibold transition-colors"
              >
                改用 16:9
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}