'use client';

import { useEffect, useRef, useState } from 'react';
import { notifyError } from '@/lib/notify';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Clock,
  FileText,
  Loader2,
  Megaphone,
  Music,
  RefreshCw,
  Sparkles,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import BrandHeader from '@/components/BrandHeader';
import PageHeader from '@/components/ui/PageHeader';
import {
  cancelPipelineTask,
  deletePipelineTask,
  fetchPipelineTasks,
  getProductPromoOptions,
  startProductPromoPipeline,
  uploadFile,
  uploadMedia,
  type PipelineTask,
  type ProductPromoMusicOption,
  type ProductPromoTemplateOption,
} from '@/lib/workflowApi';
import { tempMediaUrl, usePersistedState } from '@/lib/persistedForm';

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

type ImageItem = { path: string; name: string; preview: string };

export default function ProductPromoPage() {
  const router = useRouter();

  const [productName, setProductName] = usePersistedState('pp:productName', '');
  const [description, setDescription] = usePersistedState('pp:description', '');
  const [ratio, setRatio] = usePersistedState<(typeof RATIOS)[number]>('pp:ratio', '16:9');
  const [template, setTemplate] = usePersistedState('pp:template', 'auto');
  const [musicTrack, setMusicTrack] = usePersistedState('pp:musicTrack', 'auto');
  const [narration, setNarration] = usePersistedState('pp:narration', true);
  const [templateOptions, setTemplateOptions] = useState<ProductPromoTemplateOption[]>([]);
  const [musicOptions, setMusicOptions] = useState<ProductPromoMusicOption[]>([]);
  const [templateDetailsOpen, setTemplateDetailsOpen] = useState(false);
  const [images, setImages] = usePersistedState<ImageItem[]>('pp:images', []);
  const [attachments, setAttachments] = usePersistedState<{ path: string; name: string }[]>('pp:attachments', []);
  const [bgm, setBgm] = usePersistedState<{ path: string; name: string } | null>('pp:bgm', null);
  const [uploading, setUploading] = useState(false);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const [tasks, setTasks] = useState<PipelineTask[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const mediaInputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    getProductPromoOptions()
      .then((options) => {
        setTemplateOptions(options.templates || []);
        setMusicOptions(options.music || []);
      })
      .catch(() => undefined);
  }, []);

  const DOC_EXTS = ['.doc', '.docx', '.txt', '.md', '.pdf', '.html', '.htm'];

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const notes: string[] = [];
    const failed: string[] = [];
    const remain = MAX_IMAGES - images.length;
    const imageFiles: File[] = [];
    const audioFiles: File[] = [];
    const docFiles: File[] = [];
    for (const file of Array.from(files)) {
      const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
      if (DOC_EXTS.includes(ext)) docFiles.push(file);
      else if (file.type.startsWith('image/')) {
        if (imageFiles.length < Math.max(0, remain)) imageFiles.push(file);
        else notes.push(`产品图最多 ${MAX_IMAGES} 张，已跳过 ${file.name}`);
      } else if (file.type.startsWith('audio/')) audioFiles.push(file);
      else notes.push(`${file.name} 暂不支持`);
    }
    if (!imageFiles.length && !audioFiles.length && !docFiles.length) {
      setError(notes.join('；') || '没有可识别的素材');
      if (mediaInputRef.current) mediaInputRef.current.value = '';
      return;
    }
    setUploading(true);
    setError('');
    try {
      const uploaded: ImageItem[] = [];
      for (const file of imageFiles) {
        try {
          const res = await uploadMedia(file);
          uploaded.push({ path: res.file_path, name: res.filename || file.name, preview: tempMediaUrl(res.file_path) });
        } catch {
          failed.push(file.name);
        }
      }
      if (uploaded.length) setImages(prev => [...prev, ...uploaded].slice(0, MAX_IMAGES));

      if (audioFiles.length) {
        const file = audioFiles[audioFiles.length - 1];
        try {
          const res = await uploadMedia(file);
          setBgm({ path: res.file_path, name: res.filename || file.name });
          if (audioFiles.length > 1) notes.push('背景音乐仅保留一首，已采用最后一个音频');
        } catch {
          failed.push(file.name);
        }
      }

      const docs: { path: string; name: string }[] = [];
      for (const file of docFiles) {
        try {
          const res = await uploadFile(file);
          docs.push({ path: res.file_path, name: res.filename || file.name });
        } catch {
          failed.push(file.name);
        }
      }
      if (docs.length) setAttachments(prev => [...prev, ...docs]);
    } finally {
      setUploading(false);
      if (mediaInputRef.current) mediaInputRef.current.value = '';
    }
    if (failed.length) notes.push(`上传失败：${failed.join('、')}`);
    if (notes.length) setError(notes.join('；'));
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
        attachment_files: attachments.map(item => item.path),
        ratio,
        template: template !== 'auto' ? template : undefined,
        music_track: musicTrack !== 'auto' ? musicTrack : undefined,
        narration,
        product_images: images.map(item => item.path),
        bgm_path: bgm?.path || undefined,
      });
      router.push(`/pipelines/product-promo/editor?task=${started.task_id}`);
    } catch (e: any) {
      setError(e.message || '启动失败');
      setRunning(false);
    }
  };

  const removeTask = async (taskId: string) => {
    setDeletingId(taskId);
    try {
      await deletePipelineTask(taskId);
      setTasks(prev => prev.filter(item => item.task_id !== taskId));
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

  const busy = running || uploading;

  return (
    <div className="min-h-screen overflow-y-auto">
      <BrandHeader />

      <div className="mx-auto flex min-h-[calc(100vh-68px)] w-full max-w-4xl flex-col justify-center px-5 pb-10 pt-10 sm:px-8 sm:pt-14">
        <PageHeader
          className="mb-8"
          icon={Megaphone}
          eyebrow="PRODUCT PROMO VIDEO"
          title="产品宣传片"
          description="选择视觉模板与配乐，上传真实截图/素材，导演智能体生成节奏表并一次渲染整片"
        />

        <div className="mx-auto w-full max-w-3xl">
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
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <label className="block text-[11px] font-medium text-gray-500">
                  视觉模板 <span className="text-gray-400">（决定整片动效语言）</span>
                </label>
                <button
                  type="button"
                  onClick={() => setTemplateDetailsOpen(prev => !prev)}
                  className="flex items-center gap-0.5 text-[11px] text-gray-400 hover:text-gray-600"
                >
                  {templateDetailsOpen ? '收起' : '展开详情'}
                  {templateDetailsOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setTemplate('auto')}
                  className={clsx(
                    'rounded-lg border px-3 py-2 text-left transition-colors',
                    template === 'auto'
                      ? 'border-blue-300 bg-blue-50/60'
                      : 'border-white/10 bg-gray-50/60 hover:border-blue-200',
                  )}
                >
                  <span className="block text-[12px] font-medium text-gray-700">自动（导演智能体选择）</span>
                  {templateDetailsOpen && (
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-gray-400">
                      按产品与描述从模板库里挑最合适的一套
                    </span>
                  )}
                </button>
                {templateOptions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTemplate(item.id)}
                    className={clsx(
                      'rounded-lg border px-3 py-2 text-left transition-colors',
                      template === item.id
                        ? 'border-blue-300 bg-blue-50/60'
                        : 'border-white/10 bg-gray-50/60 hover:border-blue-200',
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-[12px] font-medium text-gray-700">
                      {item.title}
                      {templateDetailsOpen && (
                        <span className="text-[10px] font-normal text-gray-400">{item.id}</span>
                      )}
                    </span>
                    {templateDetailsOpen && (
                      <>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-gray-400">{item.summary}</span>
                        <span className="mt-0.5 block text-[10px] text-gray-400">适合：{item.best_for}</span>
                      </>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                配乐 <span className="text-gray-400">（内置真实曲库，留自动则由智能体选曲或合成配乐）</span>
              </label>
              <select
                value={musicTrack}
                onChange={(e) => setMusicTrack(e.target.value)}
                className="h-10 w-full rounded-lg border border-white/10 bg-white px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
              >
                <option value="auto">自动（按气质智能体选曲 / 合成配乐）</option>
                {musicOptions.map((track) => (
                  <option key={track.id} value={track.id}>
                    {track.label} · {track.name}（{track.mood}，{track.bpm}BPM）
                  </option>
                ))}
              </select>
              {bgm && (
                <p className="mt-1 text-[11px] text-amber-600">已上传自有配乐，将优先使用自有配乐；移除素材中的音频后恢复曲库选择。</p>
              )}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-gray-50/60 px-3 py-2.5">
              <div>
                <p className="text-[12px] font-medium text-gray-700">旁白配音</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-gray-400">
                  按「设置 → 语音合成」的音色逐场景合成旁白，自动对齐画面节奏并生成字幕
                </p>
              </div>
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-gray-500">
                <input
                  type="checkbox"
                  checked={narration}
                  onChange={(e) => setNarration(e.target.checked)}
                  className="accent-blue-500"
                />
                启用
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                真实素材 <span className="text-gray-400">（可选：产品截图、Logo、资料文件、自有背景音乐）</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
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
                {attachments.map((item, index) => (
                  <div
                    key={`${item.path}-${index}`}
                    className="group relative flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-white/10 bg-gray-50 px-1"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-gray-400" />
                    <span className="w-full truncate text-center text-[9px] text-gray-500" title={item.name}>
                      {item.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachments(prev => prev.filter((_, i) => i !== index))}
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
                      title="移除"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {bgm && (
                  <div className="group relative flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-white/10 bg-gray-50 px-1">
                    <Music className="h-4 w-4 shrink-0 text-gray-400" />
                    <span className="w-full truncate text-center text-[9px] text-gray-500" title={bgm.name}>
                      {bgm.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setBgm(null)}
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
                      title="移除"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  disabled={uploading}
                  className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/[0.18] bg-gray-50 text-gray-400 transition-colors hover:border-blue-300 hover:text-blue-600"
                >
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  <span className="text-[10px]">添加素材</span>
                </button>
              </div>
              <p className="mt-1 text-[11px] text-gray-400">
                支持 Word / TXT / MD / PDF（正文并入产品描述）、图片与音频；背景音乐仅保留一首，后传的覆盖先传的。
              </p>
              <input
                ref={mediaInputRef}
                type="file"
                accept="image/*,audio/*,.doc,.docx,.txt,.md,.pdf,.html,.htm"
                multiple
                className="hidden"
                onChange={e => addFiles(e.target.files).catch((error) => notifyError(error, '上传素材失败'))}
              />
            </div>

            {error && (
              <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-600">{error}</div>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
              <span className="flex items-center gap-1.5 text-[11px] text-gray-400">
                <Sparkles className="h-3.5 w-3.5" />
                费用按智能体模型实际用量结算，完成后可在编辑器查看成片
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
                  onClick={() => {
                    if (manageMode || ['failed', 'cancelled'].includes(item.status)) return;
                    router.push(`/pipelines/product-promo/editor?task=${item.task_id}`);
                  }}
                  className={clsx(
                    'group rounded-xl border border-white/10 bg-white p-4 text-left transition-all hover:border-blue-300 ',
                    manageMode || ['failed', 'cancelled'].includes(item.status) ? 'cursor-default' : 'cursor-pointer',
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
                          编辑影片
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
