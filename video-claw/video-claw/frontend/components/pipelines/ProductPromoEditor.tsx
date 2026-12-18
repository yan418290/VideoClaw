'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Loader2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import clsx from 'clsx';
import BrandHeader from '@/components/BrandHeader';
import { notifyError } from '@/lib/notify';
import {
  fetchPipelineTask,
  fetchPipelineTasks,
  fetchProductPromoThumbnails,
  previewProductPromoCard,
  startProductPromoPipeline,
  type PipelineTask,
} from '@/lib/workflowApi';

const RATIOS = ['16:9', '9:16', '1:1'] as const;
const MAX_SHOTS = 8;
const TYPE_OPTIONS = [
  { value: 'hero', label: '开场主视觉' },
  { value: 'feature', label: '卖点聚焦' },
  { value: 'statement', label: '观点强调' },
  { value: 'cta', label: '结尾行动号召' },
] as const;

type EditorShot = {
  type: string;
  title: string;
  subtitle: string;
  bullets: string[];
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
  productImages: string[];
};

const DEFAULT_META: ProjectMeta = {
  productName: '',
  productDescription: '',
  targetAudience: '',
  tone: '',
  cta: '',
  brandName: '黑虎AI创作台',
  brandColor: '#4a7dff',
  ratio: '16:9',
  bgmPath: '',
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
  return TYPE_OPTIONS.find(option => option.value === value)?.label || '镜头';
}

/** 与后端 _normalize_storyboard 保持一致：首镜头为 hero、末镜头为 cta。 */
function enforceTypes(list: EditorShot[]): EditorShot[] {
  return list.map((shot, index) => {
    if (index === 0 && shot.type !== 'hero') return { ...shot, type: 'hero' };
    if (index === list.length - 1 && shot.type !== 'cta') return { ...shot, type: 'cta' };
    return shot;
  });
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
              item.pipeline === 'product_promo' &&
              item.status === 'completed' &&
              Array.isArray(item.output?.shots) &&
              item.output.shots.length > 0,
          );
        }
        if (!alive) return;

        const output = target?.output || {};
        const rawShots: any[] = Array.isArray(output.shots) ? output.shots : [];
        if (!target || !rawShots.length) {
          setError('没有找到可分镜编辑的已完成宣传片，请先回到创作页生成一条。');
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
          brandName: input.brand_name || '黑虎AI创作台',
          brandColor: input.brand_color || '#4a7dff',
          ratio: input.ratio || output.ratio || '16:9',
          bgmPath: input.bgm_path || '',
          productImages,
        });
        setThumbnails(productImages.map(() => ''));
        setTitle(output.title || input.product_name || '');
        setTagline(output.summary || '');
        setShots(
          enforceTypes(
            rawShots.map((shot: any) => ({
              type: typeof shot.type === 'string' ? shot.type : 'feature',
              title: typeof shot.title === 'string' ? shot.title : '',
              subtitle: typeof shot.subtitle === 'string' ? shot.subtitle : '',
              bullets: Array.isArray(shot.bullets)
                ? shot.bullets.slice(0, 3).map((item: any) => String(item))
                : [],
              image: Number.isFinite(Number(shot.image)) ? Number(shot.image) : 0,
              duration: Number(shot.duration) > 0 ? Number(shot.duration) : 3,
            })),
          ),
        );
        setSelected(0);

        if (productImages.length) {
          fetchProductPromoThumbnails(productImages)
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
  }, [requestedTask]);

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
      previewProductPromoCard({
        shot: { ...shot, bullets: shot.bullets.filter(item => item.trim()) },
        product_images: meta.productImages,
        brand_color: meta.brandColor,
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
  }, [shots, selected, meta.productImages, meta.brandColor, meta.brandName, meta.ratio]);

  const patchMeta = (patch: Partial<ProjectMeta>) => setMeta(prev => ({ ...prev, ...patch }));

  const patchShot = (index: number, patch: Partial<EditorShot>) => {
    setShots(prev => prev.map((shot, i) => (i === index ? { ...shot, ...patch } : shot)));
  };

  const moveShot = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= shots.length) return;
    setShots(prev =>
      enforceTypes(
        prev.map((shot, i) => (i === index ? prev[target] : i === target ? prev[index] : shot)),
      ),
    );
    setSelected(target);
  };

  const removeShot = (index: number) => {
    if (shots.length <= 2) {
      setError('至少保留 2 个镜头');
      return;
    }
    setError('');
    setShots(prev => enforceTypes(prev.filter((_, i) => i !== index)));
    setSelected(prev => (prev === index ? Math.max(0, index - 1) : prev > index ? prev - 1 : prev));
  };

  const addShot = () => {
    if (shots.length >= MAX_SHOTS) {
      setError(`最多 ${MAX_SHOTS} 个镜头`);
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
        image: 0,
        duration: 3,
      });
      return enforceTypes(next);
    });
    setSelected(insertAt);
  };

  const save = async () => {
    if (saving || !shots.length) return;
    if (!meta.productName.trim()) {
      setError('缺少产品名称，无法重新渲染');
      return;
    }
    if (totalDuration < 10) {
      setError(`当前分镜总时长 ${totalDuration.toFixed(1)}s，需不少于 10 秒`);
      return;
    }
    if (totalDuration > 60) {
      setError(`当前分镜总时长 ${totalDuration.toFixed(1)}s，需不超过 60 秒`);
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
        brand_color: meta.brandColor,
        ratio: meta.ratio,
        duration: Math.round(totalDuration),
        product_images: meta.productImages,
        bgm_path: meta.bgmPath || undefined,
        storyboard: {
          title: title.trim() || meta.productName.trim(),
          tagline: tagline.trim(),
          shots,
        },
      });
      router.push(`/pipelines/product-promo?task=${started.task_id}`);
    } catch (e: any) {
      setError(e?.message || '保存失败');
      setSaving(false);
    }
  };

  const durationOutOfRange = totalDuration < 10 || totalDuration > 60;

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
              <h1 className="text-xl font-bold text-gray-800">分镜编辑器</h1>
              {sourceTask && (
                <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-400">
                  源任务 {sourceTask.task_id.slice(0, 8)}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-gray-500">
              调整镜头文案、卖点、时长与顺序，保存后按新分镜重新渲染成片
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className={clsx('text-[11px]', durationOutOfRange ? 'text-red-500' : 'text-gray-400')}>
              总时长 {totalDuration.toFixed(1)}s
            </span>
            <button
              type="button"
              onClick={() => save().catch((error) => notifyError(error, '保存分镜失败'))}
              disabled={saving || loading || !shots.length}
              className={clsx(
                'primary-cta flex h-10 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition-colors',
                saving || loading || !shots.length ? 'cursor-not-allowed opacity-40' : '',
              )}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? '提交中…' : '保存并重新渲染'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-[13px] text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在载入分镜…
          </div>
        ) : !shots.length ? (
          <div className="rounded-2xl border glass-soft p-10 text-center text-[13px] text-gray-500">
            {error || '没有可编辑的分镜'}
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

              <section className="rounded-2xl border glass-soft p-5 ">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-gray-700">镜头（{shots.length}）</h2>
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
                    新增镜头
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
                          {shot.title || '未命名镜头'}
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
                    <h2 className="text-[13px] font-semibold text-gray-700">镜头 {selected + 1} 编辑</h2>
                    <span className="text-[11px] text-gray-400">
                      {selected === 0
                        ? '首镜头固定为开场主视觉'
                        : selected === shots.length - 1
                          ? '末镜头固定为结尾行动号召'
                          : '镜头类型可自由切换'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-medium text-gray-500">镜头类型</label>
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
                        镜头时长 <span className="text-blue-600">{selectedShot.duration.toFixed(1)}s</span>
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
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">主标题</label>
                    <input
                      value={selectedShot.title}
                      maxLength={14}
                      onChange={e => patchShot(selected, { title: e.target.value })}
                      className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">副标题</label>
                    <input
                      value={selectedShot.subtitle}
                      maxLength={30}
                      onChange={e => patchShot(selected, { subtitle: e.target.value })}
                      className="h-10 w-full rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-gray-500">
                      卖点 <span className="text-gray-400">（每行一条，最多 3 条，每条 ≤20 字）</span>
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
                      placeholder="仅卖点聚焦镜头展示，可留空"
                      className="w-full resize-y rounded-lg border border-white/10 px-3 py-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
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
            </div>

            <section className="space-y-4 lg:sticky lg:top-6">
              <div className="rounded-2xl border glass-soft p-4 ">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-gray-700">实时预览</h2>
                  <span className="flex items-center gap-1 text-[11px] text-gray-400">
                    {previewLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                    镜头 {selected + 1} / {shots.length}
                  </span>
                </div>
                <div
                  className={clsx(
                    'mx-auto w-full overflow-hidden rounded-xl border border-white/10 bg-black',
                    previewWidthClass(meta.ratio),
                  )}
                  style={{ aspectRatio: meta.ratio.replace(':', ' / ') }}
                >
                  {previewHtml ? (
                    <iframe
                      title="镜头预览"
                      srcDoc={previewHtml}
                      sandbox="allow-scripts"
                      className="h-full w-full border-0"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[11px] text-gray-500">
                      预览生成中…
                    </div>
                  )}
                </div>
                <p className="mt-2 text-center text-[11px] text-gray-400">
                  {meta.brandName} · {meta.ratio} · 与成片使用同一套镜头模板
                </p>
              </div>

              <div className="space-y-1.5 rounded-2xl border glass-soft p-4 text-[11px] text-gray-500 ">
                <div className="flex justify-between">
                  <span>镜头数</span>
                  <span className="text-gray-700">{shots.length}</span>
                </div>
                <div className="flex justify-between">
                  <span>分镜总时长</span>
                  <span className={durationOutOfRange ? 'text-red-500' : 'text-gray-700'}>
                    {totalDuration.toFixed(1)}s
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>成片时长</span>
                  <span className="text-gray-700">{Math.round(totalDuration)}s</span>
                </div>
                <p className="pt-1 text-[11px] leading-relaxed text-gray-400">
                  保存后将按此分镜重新渲染，跳过智能体生成，不产生额外模型调用费用。
                </p>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
