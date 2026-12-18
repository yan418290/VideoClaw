'use client';

import { useEffect, useRef, useState } from 'react';
import { notifyError } from '@/lib/notify';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Clapperboard,
  Clock,
  Coins,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  Music,
  RefreshCw,
  Sparkles,
  Upload,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import BrandHeader from '@/components/BrandHeader';
import PageHeader from '@/components/ui/PageHeader';
import AddToAssetButton from '@/components/assets/AddToAssetButton';
import {
  cancelPipelineTask,
  deletePipelineTask,
  fetchPipelineTask,
  fetchPipelineTasks,
  startProductPromoPipeline,
  subscribePipelineTask,
  uploadMedia,
  type PipelineTask,
  type PipelineTaskEvent,
} from '@/lib/workflowApi';
import { formatCny } from '@/lib/cost';

const RATIOS = ['16:9', '9:16', '1:1'] as const;
const MAX_IMAGES = 6;

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-gray-100 text-gray-500',
  running: 'bg-blue-50 text-blue-600',
  completed: 'bg-emerald-50 text-emerald-600',
  failed: 'bg-red-50 text-red-500',
  cancelled: 'bg-gray-100 text-gray-400',
};

function statusText(status?: string) {
  if (status === 'pending') return '排队中';
  if (status === 'running') return '生成中';
  if (status === 'completed') return '已完成';
  if (status === 'failed') return '失败';
  if (status === 'cancelled') return '已取消';
  return status || '未知';
}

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

type ImageItem = { path: string; name: string; preview: string };

export default function ProductPromoPage() {
  const searchParams = useSearchParams();
  const deepTaskId = searchParams.get('task') || '';

  const [productName, setProductName] = useState('');
  const [description, setDescription] = useState('');
  const [audience, setAudience] = useState('');
  const [tone, setTone] = useState('');
  const [cta, setCta] = useState('');
  const [brandName, setBrandName] = useState('黑虎AI');
  const [brandColor, setBrandColor] = useState('#4a7dff');
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>('16:9');
  const [duration, setDuration] = useState(24);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [bgm, setBgm] = useState<{ path: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const [task, setTask] = useState<PipelineTask | null>(null);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');

  const [tasks, setTasks] = useState<PipelineTask[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const bgmInputRef = useRef<HTMLInputElement>(null);

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const records = await fetchPipelineTasks(100);
      setTasks(records.filter(item => item.pipeline === 'product_promo'));
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadHistory().catch((error) => notifyError(error, '加载历史记录失败'));
  }, []);

  // 支持 ?task= 深链：从分镜编辑器保存后跳回并直接展示该任务
  useEffect(() => {
    if (!deepTaskId) return;
    fetchPipelineTask(deepTaskId)
      .then(fresh => {
        setTask(fresh);
        if (!['pending', 'running'].includes(fresh.status)) setRunning(false);
      })
      .catch((error) => notifyError(error, '加载任务失败'));
  }, [deepTaskId]);

  useEffect(() => {
    if (!task || !['pending', 'running'].includes(task.status)) return;

    const refreshTask = async () => {
      const fresh = await fetchPipelineTask(task.task_id);
      setTask(fresh);
      if (!['pending', 'running'].includes(fresh.status)) {
        setRunning(false);
        loadHistory().catch((error) => notifyError(error, '加载历史记录失败'));
      }
    };

    const handleEvent = (event: PipelineTaskEvent) => {
      if (event.type === 'snapshot' || event.type === 'progress') {
        setTask(prev =>
          prev && prev.task_id === event.task_id
            ? { ...prev, status: event.status || prev.status, progress: event.progress ?? prev.progress }
            : prev,
        );
        return;
      }
      refreshTask().catch(() => setRunning(false));
    };

    return subscribePipelineTask(task.task_id, handleEvent, () => {
      if (task.status === 'pending' || task.status === 'running') setRunning(false);
    });
  }, [task?.task_id, task?.status]);

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const remain = MAX_IMAGES - images.length;
    if (remain <= 0) {
      setError(`最多上传 ${MAX_IMAGES} 张产品图`);
      return;
    }
    setUploading(true);
    setError('');
    try {
      const picked = Array.from(files).slice(0, remain);
      const uploaded: ImageItem[] = [];
      for (const file of picked) {
        const res = await uploadMedia(file);
        uploaded.push({
          path: res.file_path,
          name: res.filename || file.name,
          preview: URL.createObjectURL(file),
        });
      }
      setImages(prev => [...prev, ...uploaded].slice(0, MAX_IMAGES));
    } catch (e: any) {
      setError(e.message || '图片上传失败');
    } finally {
      setUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const addBgm = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const res = await uploadMedia(file);
      setBgm({ path: res.file_path, name: res.filename || file.name });
    } catch (e: any) {
      setError(e.message || '背景音乐上传失败');
    } finally {
      setUploading(false);
      if (bgmInputRef.current) bgmInputRef.current.value = '';
    }
  };

  const start = async () => {
    if (!productName.trim()) {
      setError('请填写产品名称');
      return;
    }
    if (running || uploading) return;

    setRunning(true);
    setError('');
    try {
      const started = await startProductPromoPipeline({
        product_name: productName.trim(),
        product_description: description.trim() || undefined,
        target_audience: audience.trim() || undefined,
        tone: tone.trim() || undefined,
        cta: cta.trim() || undefined,
        brand_name: brandName.trim() || undefined,
        brand_color: brandColor,
        ratio,
        duration,
        product_images: images.map(item => item.path),
        bgm_path: bgm?.path || undefined,
      });
      const fresh = await fetchPipelineTask(started.task_id);
      setTask(fresh);
      loadHistory().catch((error) => notifyError(error, '加载历史记录失败'));
    } catch (e: any) {
      setError(e.message || '启动失败');
      setRunning(false);
    }
  };

  const cancel = async () => {
    if (!task || cancelling || !['pending', 'running'].includes(task.status)) return;
    setCancelling(true);
    setError('');
    try {
      const fresh = await cancelPipelineTask(task.task_id);
      setTask(fresh);
      setRunning(false);
    } catch (e: any) {
      setError(e.message || '取消失败');
    } finally {
      setCancelling(false);
    }
  };

  const removeTask = async (taskId: string) => {
    setDeletingId(taskId);
    try {
      await deletePipelineTask(taskId);
      setTasks(prev => prev.filter(item => item.task_id !== taskId));
      if (task?.task_id === taskId) setTask(null);
    } finally {
      setDeletingId(null);
    }
  };

  const cancelTask = async (taskId: string) => {
    setCancellingId(taskId);
    try {
      await cancelPipelineTask(taskId);
      await loadHistory();
    } finally {
      setCancellingId(null);
    }
  };

  const output = task?.output || {};
  const shots: any[] = Array.isArray(output.shots) ? output.shots : [];
  const finalVideo: string = output.video || task?.artifacts?.find(item => item.kind === 'video')?.path || '';
  const busy = running || task?.status === 'pending' || task?.status === 'running';

  return (
    <div className="min-h-screen overflow-y-auto">
      <BrandHeader />

      <div className="mx-auto flex min-h-[calc(100vh-68px)] w-full max-w-5xl flex-col justify-center px-5 pb-10 pt-10 sm:px-8 sm:pt-14">
        <PageHeader
          className="mb-8"
          icon={Megaphone}
          eyebrow="PRODUCT PROMO VIDEO"
          title="产品宣传片"
          description="填写产品信息与卖点，AI 生成分镜脚本并渲染品牌宣传片"
        />

        <div className="grid grid-cols-1 gap-5 items-start lg:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]">
          <section className="glass-soft rounded-2xl border border-white/10 p-5 space-y-4">
            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                产品名称 <span className="text-red-400">*</span>
              </label>
              <input
                value={productName}
                onChange={e => setProductName(e.target.value)}
                placeholder="例如：黑虎AI创作台"
                className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">产品描述 / 核心卖点</label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                rows={4}
                placeholder="介绍产品解决什么问题、关键功能与差异化优势，可分行填写多个卖点"
                className="w-full rounded-lg border border-white/10 px-3 py-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none resize-y"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">目标人群</label>
                <input
                  value={audience}
                  onChange={e => setAudience(e.target.value)}
                  placeholder="例如：短视频创作者、内容团队"
                  className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">语气风格</label>
                <input
                  value={tone}
                  onChange={e => setTone(e.target.value)}
                  placeholder="例如：高级、克制、有质感"
                  className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">行动号召（结尾 CTA）</label>
              <input
                value={cta}
                onChange={e => setCta(e.target.value)}
                placeholder="例如：立即体验 / 限时预约"
                className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">品牌名称</label>
                <input
                  value={brandName}
                  onChange={e => setBrandName(e.target.value)}
                  placeholder="显示在片尾的品牌名"
                  className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">品牌主色</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={brandColor}
                    onChange={e => setBrandColor(e.target.value)}
                    className="h-10 w-14 cursor-pointer rounded-lg border border-white/10 bg-white p-1"
                  />
                  <input
                    value={brandColor}
                    onChange={e => setBrandColor(e.target.value)}
                    className="flex-1 h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">画幅比例</label>
                <div className="grid h-10 grid-cols-3 rounded-lg bg-gray-100 p-1 text-[13px]">
                  {RATIOS.map(item => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        if (item !== '16:9' && ratio !== item) {
                          const ok = window.confirm(
                            '为了更好的视频效果，建议选择 16:9。\n确定要用其他比例吗？',
                          );
                          if (!ok) return;
                        }
                        setRatio(item);
                      }}
                      className={clsx(
                        'rounded-md transition-colors',
                        ratio === item ? 'bg-white text-blue-600 ' : 'text-gray-500',
                      )}
                      title={item === '16:9' ? '推荐' : '非推荐比例'}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                  视频时长 <span className="text-blue-600">{duration}s</span>
                </label>
                <input
                  type="range"
                  min={10}
                  max={60}
                  step={2}
                  value={duration}
                  onChange={e => setDuration(Number(e.target.value))}
                  className="w-full accent-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                产品图片 <span className="text-gray-400">（最多 {MAX_IMAGES} 张，可选）</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {images.map((item, index) => (
                  <div key={`${item.path}-${index}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-gray-50">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.preview} alt={item.name} className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setImages(prev => prev.filter((_, i) => i !== index))}
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
                      title="移除"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {images.length < MAX_IMAGES && (
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    disabled={uploading}
                    className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/[0.18] bg-gray-50 text-gray-400 transition-colors hover:border-blue-300 hover:text-blue-600"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}
                    <span className="text-[10px]">添加图片</span>
                  </button>
                )}
              </div>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={e => addImages(e.target.files).catch((error) => notifyError(error, '上传图片失败'))}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">背景音乐（可选）</label>
              {bgm ? (
                <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-gray-50 px-3 py-2">
                  <Music className="h-4 w-4 text-gray-400" />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-gray-600">{bgm.name}</span>
                  <button
                    type="button"
                    onClick={() => setBgm(null)}
                    className="text-gray-400 transition-colors hover:text-red-500"
                    title="移除"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => bgmInputRef.current?.click()}
                  disabled={uploading}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/[0.18] bg-gray-50 text-[13px] text-gray-400 transition-colors hover:border-blue-300 hover:text-blue-600"
                >
                  <Upload className="h-4 w-4" />
                  上传音频文件
                </button>
              )}
              <input
                ref={bgmInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={e => addBgm(e.target.files).catch((error) => notifyError(error, '上传背景音乐失败'))}
              />
            </div>

            {error && (
              <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-600">{error}</div>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
              <span className="flex items-center gap-1.5 text-[11px] text-gray-400">
                <Sparkles className="h-3.5 w-3.5" />
                费用按智能体模型实际用量结算，完成后可在任务卡片查看
              </span>
              <button
                type="button"
                onClick={() => start().catch((error) => notifyError(error, '启动任务失败'))}
                disabled={busy || uploading || !productName.trim()}
                className={clsx(
                  'primary-cta flex h-10 items-center gap-2 rounded-lg px-5 text-[13px] font-semibold transition-colors',
                  busy || uploading || !productName.trim()
                    ? 'cursor-not-allowed opacity-40'
                    : '',
                )}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Megaphone className="h-4 w-4" />}
                {busy ? '生成中…' : '生成宣传片'}
              </button>
            </div>
          </section>

          <section className="glass-soft rounded-2xl border border-white/10 p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <Video className="h-4 w-4 text-gray-400" />
                <h2 className="text-[13px] font-semibold text-gray-700">任务状态</h2>
              </div>
              <span className="text-[11px] font-medium text-gray-400">{Math.max(0, Math.min(100, task?.progress || 0))}%</span>
            </div>

            <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-gray-100">
              <div
                className="h-full rounded-full bg-blue-500 transition-all"
                style={{ width: `${Math.max(0, Math.min(100, task?.progress || 0))}%` }}
              />
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className={clsx('rounded px-1.5 py-0.5 text-[10px]', STATUS_STYLE[task?.status || 'pending'] || STATUS_STYLE.pending)}>
                {statusText(task?.status)}
              </span>
              {task?.cost?.total_cny !== undefined && task?.cost?.total_cny !== null && (
                <span className="inline-flex items-center gap-1 text-[10px] text-gray-400">
                  <Coins className="h-3 w-3" />
                  {formatCny(task.cost.total_cny)}
                </span>
              )}
              {['pending', 'running'].includes(task?.status || '') && (
                <button
                  type="button"
                  onClick={() => cancel().catch((error) => notifyError(error, '取消任务失败'))}
                  disabled={cancelling}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-[11px] text-gray-500 transition-colors hover:bg-red-50 hover:text-red-600"
                >
                  {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                  取消任务
                </button>
              )}
            </div>

            {!task ? (
              <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-white/10 bg-gray-50 text-[13px] text-gray-400">
                等待启动
              </div>
            ) : (
              <div className="space-y-4">
                <p className="line-clamp-2 text-[13px] text-gray-500">{task.message || '任务已提交，等待执行'}</p>

                {finalVideo ? (
                  <div className="overflow-hidden rounded-xl border border-white/10 bg-white">
                    <video src={assetHref(finalVideo)} controls poster={assetHref(output.cover)} className="w-full max-h-72 bg-black object-contain" />
                    <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] px-2 py-1.5">
                      <span className="truncate text-[11px] text-gray-400">
                        {output.resolution || ''} {output.duration ? `· ${output.duration}s` : ''}
                      </span>
                      <div className="flex flex-shrink-0 items-center gap-1.5">
                        {!!shots.length && task?.task_id && (
                          <Link
                            href={`/pipelines/product-promo/editor?task=${task.task_id}`}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-[11px] text-blue-600 transition-colors hover:bg-blue-100"
                          >
                            <Clapperboard className="h-3 w-3" />
                            编辑分镜
                          </Link>
                        )}
                        <AddToAssetButton sourcePath={finalVideo} defaultName={output.title || productName || '产品宣传片'} defaultCategory="other" compact />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-white/10 bg-gray-50 text-[13px] text-gray-400">
                    {busy ? '正在渲染镜头…' : '成片生成后显示'}
                  </div>
                )}

                {!!output.summary && (
                  <div className="rounded-xl border border-blue-100 bg-blue-50/40 px-3 py-2 text-[13px] text-gray-600">
                    {output.summary}
                  </div>
                )}

                {(output.storyboard || output.brief) && (
                  <div className="flex flex-wrap gap-2">
                    {output.storyboard && (
                      <a
                        href={assetHref(output.storyboard)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-200"
                      >
                        分镜脚本 JSON
                      </a>
                    )}
                    {output.brief && (
                      <a
                        href={assetHref(output.brief)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-200"
                      >
                        创意简报
                      </a>
                    )}
                  </div>
                )}

                {!!shots.length && (
                  <div>
                    <h3 className="mb-2 text-[11px] font-medium text-gray-500">分镜镜头（{shots.length}）</h3>
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {shots.map((shot, index) => (
                        <div key={shot.index || index} className="flex items-start gap-2 rounded-lg border border-white/10 p-2">
                          <div className="h-12 w-16 flex-shrink-0 overflow-hidden rounded bg-gray-100">
                            {shot.poster ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={assetHref(shot.poster)} alt={shot.title || ''} className="h-full w-full object-cover" />
                            ) : null}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-blue-600">{shot.type_label || `镜头 ${index + 1}`}</span>
                              <span className="text-[10px] text-gray-400">{shot.duration ? `${shot.duration}s` : ''}</span>
                            </div>
                            <div className="truncate text-[11px] font-medium text-gray-700">{shot.title || '—'}</div>
                            {shot.subtitle && <div className="truncate text-[11px] text-gray-400">{shot.subtitle}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {!!tasks.length && (
        <section className="w-full max-w-6xl mx-auto px-6 pb-12">
          <div className="mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4 text-gray-400" />
            <h3 className="text-[13px] font-medium text-gray-600">历史记录</h3>
            <button
              onClick={() => setManageMode(value => !value)}
              className={clsx(
                'ml-auto h-8 rounded-lg px-2.5 text-[11px] font-medium transition-colors',
                manageMode ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-gray-100 text-gray-500 hover:bg-gray-200',
              )}
            >
              {manageMode ? '完成' : '管理'}
            </button>
            <button
              onClick={() => loadHistory().catch((error) => notifyError(error, '加载历史记录失败'))}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-100 text-gray-500 hover:bg-gray-200"
              title="刷新历史"
            >
              <RefreshCw className={clsx('h-3.5 w-3.5', loadingHistory && 'animate-spin')} />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {tasks.map(item => {
              const title = item.output?.title || item.input?.product_name || item.task_id;
              return (
                <div
                  key={item.task_id}
                  onClick={() => !manageMode && setTask(item)}
                  className={clsx(
                    'group rounded-xl border bg-white p-4 text-left transition-all hover:border-blue-300 ',
                    manageMode ? 'cursor-default' : 'cursor-pointer',
                    task?.task_id === item.task_id ? 'border-blue-300 ring-2 ring-blue-50' : 'border-white/10',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-gray-700 transition-colors group-hover:text-blue-600">
                        {String(title).slice(0, 48)}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span className={clsx('rounded px-1.5 py-0.5 text-[10px]', STATUS_STYLE[item.status] || STATUS_STYLE.pending)}>
                          {statusText(item.status)}
                        </span>
                        <span className="text-[10px] text-gray-400">
                          {item.created_at ? new Date(item.created_at).toLocaleString('zh-CN') : item.task_id}
                        </span>
                      </div>
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-gray-100">
                        <div className="h-full rounded-full bg-blue-500" style={{ width: `${item.progress || 0}%` }} />
                      </div>
                    </div>
                    {manageMode ? (
                      <button
                        onClick={event => {
                          event.stopPropagation();
                          removeTask(item.task_id).catch((error) => notifyError(error, '删除任务失败'));
                        }}
                        disabled={deletingId === item.task_id}
                        className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-500 hover:bg-red-100"
                        title="删除任务"
                      >
                        {deletingId === item.task_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                      </button>
                    ) : ['pending', 'running'].includes(item.status) ? (
                      <button
                        onClick={event => {
                          event.stopPropagation();
                          cancelTask(item.task_id).catch((error) => notifyError(error, '取消任务失败'));
                        }}
                        disabled={cancellingId === item.task_id}
                        className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500 hover:bg-red-50 hover:text-red-600"
                        title="取消任务"
                      >
                        {cancellingId === item.task_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                      </button>
                    ) : item.status === 'completed' && Array.isArray(item.output?.shots) && item.output.shots.length ? (
                      <div className="flex flex-shrink-0 items-center gap-1">
                        <Link
                          href={`/pipelines/product-promo/editor?task=${item.task_id}`}
                          onClick={event => event.stopPropagation()}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1 text-[11px] text-blue-600 transition-colors hover:bg-blue-100"
                        >
                          <Clapperboard className="h-3 w-3" />
                          编辑分镜
                        </Link>
                        <ArrowRight className="h-4 w-4 text-gray-300 group-hover:text-blue-600" />
                      </div>
                    ) : (
                      <ArrowRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-300 group-hover:text-blue-600" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
