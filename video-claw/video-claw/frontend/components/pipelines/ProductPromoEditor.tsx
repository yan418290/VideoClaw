'use client';

import { createElement, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Loader2,
  Play,
  Plus,
  Save,
  Sparkles,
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
  fetchProductPromoThumbnails,
  getProductPromoOptions,
  previewProductPromoFilm,
  reviseProductPromoStoryboard,
  startProductPromoPipeline,
  subscribePipelineTask,
  type PipelineTask,
  type PipelineTaskEvent,
  type ProductPromoMusicOption,
  type ProductPromoTemplateOption,
} from '@/lib/workflowApi';

const RATIOS = ['16:9', '9:16', '1:1'] as const;
const MAX_SHOTS = 8;
const TYPE_OPTIONS = [
  { value: 'hero', label: '开场标题（模板 title cue）' },
  { value: 'feature', label: '卖点场景（卡片 / 要点 / 截图）' },
  { value: 'statement', label: '重点强调（高亮 / 手绘）' },
  { value: 'cta', label: '收尾号召' },
] as const;

type EditorShot = {
  type: string;
  title: string;
  subtitle: string;
  bullets: string[];
  voice: string;
  image: number;
  duration: number;
};

type ProjectMeta = {
  productName: string;
  productDescription: string;
  targetAudience: string;
  tone: string;
  cta: string;
  brandName: string;
  brandColor: string;
  ratio: string;
  bgmPath: string;
  narration: boolean;
  productImages: string[];
};

const DEFAULT_META: ProjectMeta = {
  productName: '',
  productDescription: '',
  targetAudience: '',
  tone: '',
  cta: '',
  brandName: '',
  brandColor: '',
  ratio: '16:9',
  bgmPath: '',
  narration: true,
  productImages: [],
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

function typeLabel(value: string) {
  return TYPE_OPTIONS.find(option => option.value === value)?.label.split('（')[0] || '场景';
}

/** 与后端 _normalize_storyboard 保持一致：首场景为 hero、末场景为 cta。 */
function enforceTypes(list: EditorShot[]): EditorShot[] {
  return list.map((shot, index) => {
    if (index === 0 && shot.type !== 'hero') return { ...shot, type: 'hero' };
    if (index === list.length - 1 && shot.type !== 'cta') return { ...shot, type: 'cta' };
    return shot;
  });
}

function previewWidthClass(ratio: string) {
  if (ratio === '9:16') return 'max-w-[280px]';
  if (ratio === '1:1') return 'max-w-[420px]';
  return 'max-w-full';
}

export default function ProductPromoEditor() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTask = searchParams.get('task') || '';

  const [meta, setMeta] = useState<ProjectMeta>(DEFAULT_META);
  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [shots, setShots] = useState<EditorShot[]>([]);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [selected, setSelected] = useState(0);
  const [sourceTask, setSourceTask] = useState<PipelineTask | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pendingTask, setPendingTask] = useState<PipelineTask | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [cancellingPending, setCancellingPending] = useState(false);
  const [template, setTemplate] = useState('auto');
  const [musicTrack, setMusicTrack] = useState('auto');
  const [templateOptions, setTemplateOptions] = useState<ProductPromoTemplateOption[]>([]);
  const [musicOptions, setMusicOptions] = useState<ProductPromoMusicOption[]>([]);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [reviseInput, setReviseInput] = useState('');
  const [revising, setRevising] = useState(false);

  const totalDuration = useMemo(
    () => shots.reduce((sum, shot) => sum + Math.max(0.5, shot.duration), 0),
    [shots],
  );
  const selectedShot = shots[selected];
  const selectedTemplateOption = templateOptions.find(item => item.id === template);

  useEffect(() => {
    getProductPromoOptions()
      .then(options => {
        setTemplateOptions(options.templates || []);
        setMusicOptions(options.music || []);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || customElements.get('om-player')) return;
    if (document.querySelector('script[data-om-player]')) return;
    const script = document.createElement('script');
    script.src = '/om-player.js';
    script.async = true;
    script.dataset.omPlayer = '1';
    document.body.appendChild(script);
  }, []);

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
              item.pipeline === 'product_promo' &&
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
              (target?.status === 'cancelled' ? '任务已取消' : '没有找到可编辑的已完成宣传片，请先回到创作页生成一条。'),
          );
          setShots([]);
          return;
        }

        const input = target.input || {};
        const productImages = Array.isArray(input.product_images)
          ? input.product_images.filter((path: any) => typeof path === 'string' && path)
          : [];
        setSourceTask(target);
        setMeta({
          productName: input.product_name || output.product_name || '',
          productDescription: input.product_description || '',
          targetAudience: input.target_audience || '',
          tone: input.tone || '',
          cta: input.cta || '',
          brandName: input.brand_name || input.product_name || output.product_name || '',
          brandColor: input.brand_color || output.brand_color || '',
          ratio: input.ratio || output.ratio || '16:9',
          bgmPath: input.bgm_path || '',
          narration: input.narration !== false,
          productImages,
        });
        setThumbnails(productImages.map(() => ''));
        setTemplate(typeof output.template === 'string' && output.template ? output.template : 'auto');
        setMusicTrack(typeof output.music_track === 'string' && output.music_track ? output.music_track : 'auto');
        setTitle(output.title || input.product_name || '');
        setTagline(output.summary || '');
        const mapped = enforceTypes(
          rawShots.map((shot: any) => ({
            type: typeof shot.type === 'string' ? shot.type : 'feature',
            title: typeof shot.title === 'string' ? shot.title : '',
            subtitle: typeof shot.subtitle === 'string' ? shot.subtitle : '',
            bullets: Array.isArray(shot.bullets)
              ? shot.bullets.slice(0, 3).map((item: any) => String(item))
              : [],
            voice: typeof shot.voice === 'string' ? shot.voice : '',
            image: Number.isFinite(Number(shot.image)) ? Number(shot.image) : 0,
            duration: Number(shot.duration) > 0 ? Number(shot.duration) : 3,
          })),
        );
        setShots(mapped);
        setDirty(false);
        setSelected(0);

        if (productImages.length) {
          fetchProductPromoThumbnails(productImages)
            .then(images => {
              if (alive) setThumbnails(images);
            })
            .catch((error) => notifyError(error, '加载缩略图失败'));
        }
      } catch (e: any) {
        if (alive) setError(e?.message || '加载影片方案失败');
      } finally {
        if (alive) setLoading(false);
      }
    };
    load().catch((error) => notifyError(error, '加载影片方案失败'));
    return () => {
      alive = false;
    };
  }, [requestedTask, reloadTick]);

  // 任务未完成时订阅进度；完成后重新载入节奏表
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
    if (!shots.length) {
      setPreviewUrl('');
      return;
    }
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      previewProductPromoFilm({
        storyboard: {
          title: title.trim(),
          tagline: tagline.trim(),
          shots: shots.map(shot => ({ ...shot, bullets: shot.bullets.filter(item => item.trim()) })),
        },
        product_images: meta.productImages,
        brand_color: meta.brandColor || undefined,
        brand_name: meta.brandName,
        product_name: meta.productName,
        product_description: meta.productDescription,
        tone: meta.tone,
        cta: meta.cta,
        ratio: meta.ratio,
        template: template !== 'auto' ? template : undefined,
        duration: Math.round(totalDuration),
      })
        .then(url => setPreviewUrl(url))
        .catch((error) => notifyError(error, '生成影片预览失败'))
        .finally(() => setPreviewLoading(false));
    }, 500);
    return () => clearTimeout(timer);
  }, [shots, title, tagline, totalDuration, template, meta.productImages, meta.brandColor, meta.brandName, meta.productName, meta.productDescription, meta.tone, meta.cta, meta.ratio]);

  const patchMeta = (patch: Partial<ProjectMeta>) => setMeta(prev => ({ ...prev, ...patch }));

  const patchShot = (index: number, patch: Partial<EditorShot>) => {
    setShots(prev => prev.map((shot, i) => (i === index ? { ...shot, ...patch } : shot)));
    setDirty(true);
  };

  const moveShot = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= shots.length) return;
    setShots(prev =>
      enforceTypes(
        prev.map((shot, i) => (i === index ? prev[target] : i === target ? prev[index] : shot)),
      ),
    );
    setDirty(true);
    setSelected(target);
  };

  const removeShot = (index: number) => {
    if (shots.length <= 2) {
      setError('至少保留 2 个场景');
      return;
    }
    setError('');
    setShots(prev => enforceTypes(prev.filter((_, i) => i !== index)));
    setDirty(true);
    setSelected(prev => (prev === index ? Math.max(0, index - 1) : prev > index ? prev - 1 : prev));
  };

  const revise = async () => {
    const instruction = reviseInput.trim();
    if (!instruction) {
      setError('请先填写修改需求，例如“文案更年轻活泼、突出精准获客数据、缩短到 6 个场景”。');
      return;
    }
    if (revising) return;
    setError('');
    setRevising(true);
    try {
      const result = await reviseProductPromoStoryboard({
        instruction,
        storyboard: {
          title: title.trim(),
          tagline: tagline.trim(),
          shots: shots.map(shot => ({
            type: shot.type,
            title: shot.title,
            subtitle: shot.subtitle,
            bullets: shot.bullets,
            voice: shot.voice,
            image: shot.image,
            duration: shot.duration,
          })),
        },
        product_name: meta.productName.trim() || undefined,
        product_description: meta.productDescription || undefined,
        target_audience: meta.targetAudience || undefined,
        tone: meta.tone || undefined,
        cta: meta.cta || undefined,
        ratio: meta.ratio,
        template: template !== 'auto' ? template : undefined,
        duration: Math.round(totalDuration),
        product_images: meta.productImages,
      });
      if (result.template && templateOptions.some(item => item.id === result.template)) setTemplate(result.template);
      if (result.music_track && musicOptions.some(item => item.id === result.music_track)) setMusicTrack(result.music_track);
      const revised = enforceTypes(
        (Array.isArray(result?.shots) ? result.shots : []).map((shot: any) => ({
          type: typeof shot.type === 'string' ? shot.type : 'feature',
          title: typeof shot.title === 'string' ? shot.title : '',
          subtitle: typeof shot.subtitle === 'string' ? shot.subtitle : '',
          bullets: Array.isArray(shot.bullets) ? shot.bullets.slice(0, 3).map((item: any) => String(item)) : [],
          voice: typeof shot.voice === 'string' ? shot.voice : '',
          image: Number.isFinite(Number(shot.image)) ? Number(shot.image) : 0,
          duration: Number(shot.duration) > 0 ? Number(shot.duration) : 3,
        })),
      );
      if (!revised.length) {
        setError('智能体没有返回有效节奏表，请换个说法再试。');
        return;
      }
      if (result.title) setTitle(result.title);
      if (result.tagline) setTagline(result.tagline);
      setShots(revised);
      setSelected(0);
      setDirty(true);
      setReviseInput('');
    } catch (e: any) {
      setError(e?.message || '节奏表修改失败');
    } finally {
      setRevising(false);
    }
  };

  const addShot = () => {
    if (shots.length >= MAX_SHOTS) {
      setError(`最多 ${MAX_SHOTS} 个场景`);
      return;
    }
    setError('');
    const insertAt = Math.min(shots.length - 1, selected + 1);
    setShots(prev => {
      const next = [...prev];
      next.splice(insertAt, 0, {
        type: 'feature',
        title: '新的卖点',
        subtitle: '一句话补充说明',
        bullets: [],
        voice: '',
        image: 0,
        duration: 3,
      });
      return enforceTypes(next);
    });
    setDirty(true);
    setSelected(insertAt);
  };

  const save = async () => {
    if (saving || !shots.length) return;
    if (!meta.productName.trim()) {
      setError('缺少产品名称，无法重新渲染');
      return;
    }
    if (totalDuration < 10) {
      setError(`当前节奏表总时长 ${totalDuration.toFixed(1)}s，需不少于 10 秒`);
      return;
    }
    if (totalDuration > 120) {
      setError(`当前节奏表总时长 ${totalDuration.toFixed(1)}s，需不超过 120 秒`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const started = await startProductPromoPipeline({
        product_name: meta.productName.trim(),
        product_description: meta.productDescription || undefined,
        target_audience: meta.targetAudience || undefined,
        tone: meta.tone || undefined,
        cta: meta.cta || undefined,
        brand_name: meta.brandName || undefined,
        brand_color: meta.brandColor || undefined,
        ratio: meta.ratio,
        template: template !== 'auto' ? template : undefined,
        music_track: musicTrack !== 'auto' ? musicTrack : undefined,
        narration: meta.narration,
        duration: Math.round(totalDuration),
        product_images: meta.productImages,
        bgm_path: meta.bgmPath || undefined,
        storyboard: {
          title: title.trim() || meta.productName.trim(),
          tagline: tagline.trim(),
          shots,
        },
      });
      router.replace(`/pipelines/product-promo/editor?task=${started.task_id}`);
      setSaving(false);
      setDirty(false);
    } catch (e: any) {
      setError(e?.message || '保存失败');
      setSaving(false);
    }
  };

  const durationOutOfRange = totalDuration < 10 || totalDuration > 120;
  const finalVideoHref = assetHref(sourceTask?.output?.video as string | undefined);

  return (
    <div className="min-h-screen bg-gray-50/50 overflow-y-auto">
      <BrandHeader />

      <div className="w-full max-w-6xl mx-auto px-6 pt-10 pb-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link
              href="/pipelines/product-promo"
              className="mb-2 inline-flex items-center gap-1 text-[11px] text-gray-400 transition-colors hover:text-blue-600"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回产品宣传片
            </Link>
            <div className="flex items-center gap-2">
              <Clapperboard className="h-6 w-6 text-blue-600" />
              <h1 className="text-xl font-bold text-gray-800">影片编辑器</h1>
              {sourceTask && (
                <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-400">
                  源任务 {sourceTask.task_id.slice(0, 8)}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-gray-500">
              选模板与曲库、调整节奏表场景文案；右侧整片实时预览，点「保存并合成成片」后一次渲染出片
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className={clsx('text-[11px]', durationOutOfRange ? 'text-red-500' : 'text-gray-400')}>
              总时长 {totalDuration.toFixed(1)}s
            </span>
            {finalVideoHref && (
              <a
                href={finalVideoHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border glass-soft px-3 text-[12px] text-gray-600 transition-colors hover:text-blue-600"
              >
                <Play className="h-3.5 w-3.5" />
                查看上次成片
              </a>
            )}
            <button
              type="button"
              onClick={() => save().catch((error) => notifyError(error, '保存影片失败'))}
              disabled={saving || loading || !shots.length}
              className={clsx(
                'primary-cta flex h-10 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition-colors',
                saving || loading || !shots.length ? 'cursor-not-allowed opacity-40' : '',
              )}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? '提交合成中…' : '保存并合成成片'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-[13px] text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在载入影片方案…
          </div>
        ) : pendingTask ? (
          <div className="rounded-2xl border glass-soft p-10">
            <div className="mx-auto flex max-w-md flex-col items-center gap-3 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              <div className="text-[13px] text-gray-600">
                {pendingTask.status === 'pending'
                  ? '任务排队中，马上开始生成…'
                  : pendingTask.message || '智能体正在生成节奏表并渲染成片…'}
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
          <div className="rounded-2xl border glass-soft p-10 text-center text-[13px] text-gray-500">
            {error || '没有可编辑的影片方案'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 items-start lg:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.85fr)]">
            <div className="space-y-4">
              <section className="space-y-3 rounded-2xl border glass-soft p-5 ">
                <h2 className="text-[13px] font-semibold text-gray-700">片名与创意主张</h2>
                <input
                  value={title}
                  maxLength={20}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="片名（≤20字）"
                  className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
                <input
                  value={tagline}
                  maxLength={24}
                  onChange={e => setTagline(e.target.value)}
                  placeholder="创意主张 / 一句话总结（≤24字）"
                  className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">品牌名称</label>
                    <input
                      value={meta.brandName}
                      maxLength={30}
                      onChange={e => patchMeta({ brandName: e.target.value })}
                      className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">品牌主色</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={meta.brandColor}
                        onChange={e => patchMeta({ brandColor: e.target.value })}
                        className="h-10 w-12 cursor-pointer rounded-lg border glass-soft p-1"
                      />
                      <input
                        value={meta.brandColor}
                        onChange={e => patchMeta({ brandColor: e.target.value })}
                        className="h-10 flex-1 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">画幅比例</label>
                    <div className="grid h-10 grid-cols-3 rounded-lg bg-gray-100 p-1 text-[13px]">
                      {RATIOS.map(item => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => patchMeta({ ratio: item })}
                          className={clsx(
                            'rounded-md transition-colors',
                            meta.ratio === item ? 'bg-white text-blue-600 ' : 'text-gray-500',
                          )}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <section className="space-y-3 rounded-2xl border glass-soft p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold text-gray-700">模板与配乐</h2>
                  <span className="text-[11px] text-gray-400">模板决定整片动效语法与场景语义</span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">视觉模板</label>
                    <select
                      value={template}
                      onChange={e => {
                        setTemplate(e.target.value);
                        setDirty(true);
                      }}
                      className="h-10 w-full rounded-lg border glass-soft px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    >
                      <option value="auto">自动（智能体按产品与描述选择）</option>
                      {templateOptions.map(item => (
                        <option key={item.id} value={item.id}>
                          {item.title}（{item.id}）
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] leading-relaxed text-gray-400">
                      {selectedTemplateOption
                        ? `${selectedTemplateOption.summary} 适合：${selectedTemplateOption.best_for}`
                        : '自动会用描述关键词与导演建议选择 keynote-ui / kinetic-type / whiteboard / vox-collage'}
                    </p>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">配乐</label>
                    <select
                      value={musicTrack}
                      disabled={!!meta.bgmPath}
                      onChange={e => {
                        setMusicTrack(e.target.value);
                        setDirty(true);
                      }}
                      className="h-10 w-full rounded-lg border glass-soft px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none disabled:bg-gray-50 disabled:text-gray-400"
                    >
                      <option value="auto">自动（按气质选曲 / 合成配乐）</option>
                      {musicOptions.map(track => (
                        <option key={track.id} value={track.id}>
                          {track.label} · {track.name}（{track.mood}）
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] leading-relaxed text-gray-400">
                      {meta.bgmPath
                        ? '源任务上传了自有配乐，保存时优先使用自有配乐。'
                        : '曲目来自内置真实曲库，保存后自动完成配乐、卡点与音效。'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-gray-50/60 px-3 py-2">
                  <span className="text-[11px] text-gray-500">
                    旁白配音 <span className="text-gray-400">（用「设置 → 语音合成」配置逐场景合成，改完旁白文案后保存生效）</span>
                  </span>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-gray-500">
                    <input
                      type="checkbox"
                      checked={meta.narration}
                      onChange={e => patchMeta({ narration: e.target.checked })}
                      className="accent-blue-500"
                    />
                    启用
                  </label>
                </div>
              </section>

              <section className="rounded-2xl border glass-soft p-5 ">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-gray-700">
                    节奏表场景（{shots.length}）
                    {template !== 'auto' && <span className="ml-1.5 text-[11px] font-normal text-gray-400">{template}</span>}
                  </h2>
                  <button
                    type="button"
                    onClick={addShot}
                    disabled={shots.length >= MAX_SHOTS}
                    className={clsx(
                      'inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] transition-colors',
                      shots.length >= MAX_SHOTS
                        ? 'cursor-not-allowed bg-gray-100 text-gray-300'
                        : 'bg-blue-50 text-blue-600 hover:bg-blue-100',
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增场景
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
                          : 'border-white/10 hover:border-white/[0.18]',
                      )}
                    >
                      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded bg-gray-100 text-[11px] font-medium text-gray-500">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-blue-600">{typeLabel(shot.type)}</span>
                          <span className="text-[10px] text-gray-400">{shot.duration.toFixed(1)}s</span>
                        </div>
                        <div className="truncate text-[11px] font-medium text-gray-700">
                          {shot.title || '未命名场景'}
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
                          disabled={shots.length <= 2}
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
                <section className="space-y-3 rounded-2xl border glass-soft p-5 ">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-semibold text-gray-700">场景 {selected + 1} 编辑</h2>
                    <span className="text-[11px] text-gray-400">
                      {selected === 0
                        ? '首场景固定为开场标题（模板 title cue）'
                        : selected === shots.length - 1
                          ? '末场景固定为收尾号召'
                          : '场景类型决定模板映射的 cue 形式'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-gray-500">场景类型</label>
                      <select
                        value={selectedShot.type}
                        onChange={e => patchShot(selected, { type: e.target.value })}
                        disabled={selected === 0 || selected === shots.length - 1}
                        className="h-10 w-full rounded-lg border glass-soft px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none disabled:bg-gray-50 disabled:text-gray-400"
                      >
                        {TYPE_OPTIONS.map(option => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-gray-500">
                        场景时长 <span className="text-blue-600">{selectedShot.duration.toFixed(1)}s</span>
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={15}
                        step={0.5}
                        value={selectedShot.duration}
                        onChange={e => patchShot(selected, { duration: Number(e.target.value) })}
                        className="mt-2 w-full accent-blue-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">主文案（模板主标题 / 卡片标题）</label>
                    <input
                      value={selectedShot.title}
                      maxLength={14}
                      onChange={e => patchShot(selected, { title: e.target.value })}
                      className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">辅助文案（卡片说明 / 手绘字幕）</label>
                    <input
                      value={selectedShot.subtitle}
                      maxLength={30}
                      onChange={e => patchShot(selected, { subtitle: e.target.value })}
                      className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">
                      要点短句 <span className="text-gray-400">（每行一条，最多 3 条，每条 ≤20 字；用于高亮词、图标判断与卡片要点）</span>
                    </label>
                    <textarea
                      value={selectedShot.bullets.join('\n')}
                      onChange={e =>
                        patchShot(selected, {
                          bullets: e.target.value
                            .split('\n')
                            .slice(0, 3)
                            .map(line => line.slice(0, 20)),
                        })
                      }
                      rows={3}
                      placeholder="可留空；模板会把要点映射为高亮/手绘/卡片内容"
                      className="w-full resize-y rounded-lg border border-white/10 px-3 py-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">
                      旁白文案 <span className="text-gray-400">（一句、句号结尾，≤ 场景时长×4.5 字；用「设置 → 语音合成」音色播出）</span>
                    </label>
                    <input
                      value={selectedShot.voice}
                      maxLength={60}
                      onChange={e => patchShot(selected, { voice: e.target.value })}
                      placeholder="留空则该场景不配音"
                      className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  {!!meta.productImages.length && (
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-gray-500">产品图</label>
                      <div className="flex flex-wrap gap-2">
                        {meta.productImages.map((path, index) => {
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
                                  : 'border-transparent hover:border-white/[0.18]',
                              )}
                              title={`产品图 ${index + 1}`}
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
                    </div>
                  )}
                </section>
              )}

              {error && (
                <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-600">
                  {error}
                </div>
              )}

              <section className="space-y-3 rounded-2xl border glass-soft p-5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-blue-600" />
                  <h2 className="text-[13px] font-semibold text-gray-700">AI 按需求修改节奏表</h2>
                </div>
                <textarea
                  value={reviseInput}
                  onChange={e => setReviseInput(e.target.value)}
                  rows={3}
                  placeholder="例如：整体更卡点有冲击力，突出“3 分钟精准获客”，把 4 个场景改成 5 个，换成白板手绘模板，结尾号召改成“免费试用”。"
                  className="w-full resize-y rounded-lg border border-white/10 px-3 py-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-gray-400">
                    AI 会按你的要求重写整份节奏表，保留真实素材、模板与时长约束，覆盖当前编辑
                  </span>
                  <button
                    type="button"
                    onClick={() => revise().catch((error) => notifyError(error, 'AI 修改失败'))}
                    disabled={revising || !reviseInput.trim()}
                    className={clsx(
                      'inline-flex h-9 flex-shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-medium transition-colors',
                      revising || !reviseInput.trim()
                        ? 'cursor-not-allowed bg-gray-100 text-gray-300'
                        : 'bg-blue-50 text-blue-600 hover:bg-blue-100',
                    )}
                  >
                    {revising ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {revising ? 'AI 重写中…' : '按需求修改节奏表'}
                  </button>
                </div>
              </section>
            </div>

            <section className="space-y-4 lg:sticky lg:top-6">
              <div className="rounded-2xl border glass-soft p-4 ">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold text-gray-700">整片预览</h2>
                  <span className="flex items-center gap-1 text-[11px] text-gray-400">
                    {previewLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                    {totalDuration.toFixed(1)}s · {shots.length} 场景
                  </span>
                </div>
                <div
                  className={clsx(
                    'mx-auto w-full overflow-hidden rounded-xl border border-white/10 bg-black',
                    previewWidthClass(meta.ratio),
                  )}
                  style={{ aspectRatio: meta.ratio.replace(':', ' / ') }}
                >
                  {previewUrl ? (
                    createElement('om-player' as any, {
                      key: previewUrl,
                      src: previewUrl,
                      controls: '',
                      loop: '',
                      autoplay: '',
                      muted: '',
                      style: { width: '100%', height: '100%', display: 'block' },
                    })
                  ) : (
                    <div className="flex h-full items-center justify-center text-[11px] text-gray-500">
                      预览生成中…
                    </div>
                  )}
                </div>
                <p className="mt-2 text-center text-[11px] text-gray-400">
                  {meta.brandName} · {meta.ratio} · {template !== 'auto' ? template : '自动模板'} · 点击播放可听配乐，保存后由 om render 渲染成片
                </p>
              </div>

              <div className="space-y-1.5 rounded-2xl border glass-soft p-4 text-[11px] text-gray-500 ">
                <div className="flex justify-between">
                  <span>场景数</span>
                  <span className="text-gray-700">{shots.length}</span>
                </div>
                <div className="flex justify-between">
                  <span>视觉模板</span>
                  <span className="text-gray-700">{selectedTemplateOption?.title || template}</span>
                </div>
                <div className="flex justify-between">
                  <span>节奏表总时长</span>
                  <span className={durationOutOfRange ? 'text-red-500' : 'text-gray-700'}>
                    {totalDuration.toFixed(1)}s
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>成片时长</span>
                  <span className="text-gray-700">{Math.round(totalDuration)}s</span>
                </div>
                <p className="pt-1 text-[11px] leading-relaxed text-gray-400">
                  保存后按模板工程 + GSAP 时间轴整片渲染，并由真实曲库或自动配乐引擎完成配乐、卡点与音效，不产生模型调用费用。
                </p>
                {finalVideoHref && (
                  <a
                    href={finalVideoHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 pt-1 text-[11px] text-blue-600 hover:underline"
                  >
                    <Play className="h-3 w-3" />
                    打开上次合成的成片视频
                  </a>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
