'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Image as ImageIcon,
  Loader2,
  Mic,
  Music,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import BrandHeader from '@/components/BrandHeader';
import PageHeader from '@/components/ui/PageHeader';
import {
  cancelPipelineTask,
  deletePipelineTask,
  fetchPipelineTask,
  fetchPipelineTasks,
  fetchTtsProviders,
  startTalkExplainerPipeline,
  subscribePipelineTask,
  uploadMedia,
  type PipelineTask,
  type PipelineTaskEvent,
  type TtsProviderInfo,
} from '@/lib/workflowApi';
import { notifyError } from '@/lib/notify';
import TalkTaskSection from './TalkTaskSection';
import TalkHistorySection from './TalkHistorySection';
import RatioHintModal from './RatioHintModal';

const RATIOS = ['16:9', '9:16', '1:1'] as const;
const MAX_IMAGES = 6;
const MAX_VIDEOS = 6;
const MAX_IMAGE_MB = 20;
const MAX_VIDEO_MB = 200;

const EDGE_VOICES = [
  { id: 'zh-CN-YunjianNeural', label: '云健 · 男声' },
  { id: 'zh-CN-YunxiNeural', label: '云希 · 男声' },
  { id: 'zh-CN-YunyangNeural', label: '云扬 · 男声' },
  { id: 'zh-CN-YunxiaNeural', label: '云夏 · 男声' },
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 女声' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 女声' },
];


type ImageItem = { path: string; name: string; preview: string };
type VideoItem = { path: string; name: string; preview: string };

export default function TalkExplainerPage() {
  const searchParams = useSearchParams();
  const deepTaskId = searchParams.get('task') || '';

  const [topic, setTopic] = useState('');
  const [audience, setAudience] = useState('');
  const [tone, setTone] = useState('');
  const [narration, setNarration] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [accentColor, setAccentColor] = useState('#4a7dff');
  const [brandName, setBrandName] = useState('口播讲解');
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>('16:9');
  const [ratioHintOpen, setRatioHintOpen] = useState(false);
  const [duration, setDuration] = useState(60);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [bgm, setBgm] = useState<{ path: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const [ttsProviders, setTtsProviders] = useState<TtsProviderInfo[]>([]);
  const [ttsProvider, setTtsProvider] = useState('edge');
  const [ttsVoice, setTtsVoice] = useState('zh-CN-YunjianNeural');
  const [ttsSpeed, setTtsSpeed] = useState(1.0);
  const [subtitle, setSubtitle] = useState(true);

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
  const videoInputRef = useRef<HTMLInputElement>(null);
  const bgmInputRef = useRef<HTMLInputElement>(null);
  // 记录本地预览用的 blob URL，移除或卸载时统一释放
  const objectUrls = useRef<Set<string>>(new Set());

  const trackUrl = (url: string) => {
    objectUrls.current.add(url);
    return url;
  };

  const releaseUrl = (url?: string) => {
    if (!url || !url.startsWith('blob:')) return;
    URL.revokeObjectURL(url);
    objectUrls.current.delete(url);
  };

  useEffect(() => {
    return () => {
      objectUrls.current.forEach(url => URL.revokeObjectURL(url));
      objectUrls.current.clear();
    };
  }, []);

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const records = await fetchPipelineTasks(100, 'talk_explainer');
      setTasks(records);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadHistory().catch((error) => notifyError(error, '加载历史记录失败'));
  }, []);

  useEffect(() => {
    let alive = true;
    fetchTtsProviders()
      .then(resp => {
        if (!alive) return;
        setTtsProviders(resp.providers || []);
      })
      .catch((error) => notifyError(error, '获取语音厂商列表失败'));
    return () => {
      alive = false;
    };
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

  const removeImage = (index: number) => {
    releaseUrl(images[index]?.preview);
    setImages(prev => prev.filter((_, i) => i !== index));
  };

  const removeVideo = (index: number) => {
    releaseUrl(videos[index]?.preview);
    setVideos(prev => prev.filter((_, i) => i !== index));
  };

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const remain = MAX_IMAGES - images.length;
    if (remain <= 0) {
      setError(`最多上传 ${MAX_IMAGES} 张参考图`);
      return;
    }
    const notes: string[] = [];
    const picked = Array.from(files);
    if (picked.length > remain) notes.push(`最多上传 ${MAX_IMAGES} 张，仅处理前 ${remain} 张`);
    const valid: File[] = [];
    for (const file of picked.slice(0, remain)) {
      if (!file.type.startsWith('image/')) {
        notes.push(`${file.name} 不是图片`);
      } else if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
        notes.push(`${file.name} 超过 ${MAX_IMAGE_MB}MB`);
      } else {
        valid.push(file);
      }
    }
    if (!valid.length) {
      setError(notes.join('；') || '没有可上传的图片');
      if (imageInputRef.current) imageInputRef.current.value = '';
      return;
    }
    setUploading(true);
    setError('');
    const uploaded: ImageItem[] = [];
    const failed: string[] = [];
    try {
      for (const file of valid) {
        try {
          const res = await uploadMedia(file);
          uploaded.push({
            path: res.file_path,
            name: res.filename || file.name,
            preview: trackUrl(URL.createObjectURL(file)),
          });
        } catch {
          failed.push(file.name);
        }
      }
      if (uploaded.length) setImages(prev => [...prev, ...uploaded]);
    } finally {
      setUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
    if (failed.length) notes.push(`上传失败：${failed.join('、')}`);
    if (notes.length) setError(notes.join('；'));
  };

  const addVideos = async (files: FileList | null) => {
    if (!files?.length) return;
    const remain = MAX_VIDEOS - videos.length;
    if (remain <= 0) {
      setError(`最多上传 ${MAX_VIDEOS} 段视频素材`);
      return;
    }
    const notes: string[] = [];
    const picked = Array.from(files);
    if (picked.length > remain) notes.push(`最多上传 ${MAX_VIDEOS} 段，仅处理前 ${remain} 段`);
    const valid: File[] = [];
    for (const file of picked.slice(0, remain)) {
      if (!file.type.startsWith('video/')) {
        notes.push(`${file.name} 不是视频`);
      } else if (file.size > MAX_VIDEO_MB * 1024 * 1024) {
        notes.push(`${file.name} 超过 ${MAX_VIDEO_MB}MB`);
      } else {
        valid.push(file);
      }
    }
    if (!valid.length) {
      setError(notes.join('；') || '没有可上传的视频');
      if (videoInputRef.current) videoInputRef.current.value = '';
      return;
    }
    setUploading(true);
    setError('');
    const uploaded: VideoItem[] = [];
    const failed: string[] = [];
    try {
      for (const file of valid) {
        try {
          const res = await uploadMedia(file);
          uploaded.push({
            path: res.file_path,
            name: res.filename || file.name,
            preview: trackUrl(URL.createObjectURL(file)),
          });
        } catch {
          failed.push(file.name);
        }
      }
      if (uploaded.length) setVideos(prev => [...prev, ...uploaded]);
    } finally {
      setUploading(false);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
    if (failed.length) notes.push(`上传失败：${failed.join('、')}`);
    if (notes.length) setError(notes.join('；'));
  };

  const addBgm = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      setError('请上传音频文件');
      if (bgmInputRef.current) bgmInputRef.current.value = '';
      return;
    }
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
    if (!topic.trim()) {
      setError('请填写讲解主题');
      return;
    }
    if (running || uploading) return;

    setRunning(true);
    setError('');
    try {
      const started = await startTalkExplainerPipeline({
        topic: topic.trim(),
        audience: audience.trim() || undefined,
        tone: tone.trim() || undefined,
        narration: narration.trim() || undefined,
        source_text: sourceText.trim() || undefined,
        accent_color: accentColor,
        brand_name: brandName.trim() || undefined,
        ratio,
        duration,
        references: images.map(item => item.path),
        videos: videos.map(item => item.path),
        bgm_path: bgm?.path || undefined,
        tts_provider: ttsProvider,
        tts_voice: ttsVoice,
        tts_speed: ttsSpeed,
        subtitle,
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
    setError('');
    try {
      await deletePipelineTask(taskId);
      setTasks(prev => prev.filter(item => item.task_id !== taskId));
      if (task?.task_id === taskId) setTask(null);
    } catch (e: any) {
      setError(e.message || '删除任务失败');
    } finally {
      setDeletingId(null);
    }
  };

  const cancelTask = async (taskId: string) => {
    setCancellingId(taskId);
    setError('');
    try {
      await cancelPipelineTask(taskId);
      await loadHistory();
    } catch (e: any) {
      setError(e.message || '取消任务失败');
    } finally {
      setCancellingId(null);
    }
  };

  const busy = running || task?.status === 'pending' || task?.status === 'running';
  const voiceOptions = ttsProvider === 'edge' ? EDGE_VOICES : [];

  return (
    <div className="min-h-screen overflow-y-auto">
      <BrandHeader />

      <div className="mx-auto flex min-h-[calc(100vh-68px)] w-full max-w-5xl flex-col justify-center px-5 pb-10 pt-10 sm:px-8 sm:pt-14">
        <PageHeader
          className="mb-8"
          icon={Mic}
          eyebrow="TALK EXPLAINER VIDEO"
          title="口播讲解"
          description="填写讲解主题与受众，AI 生成口播稿与分镜，自动配音并渲染讲解视频"
        />

        <div className="grid grid-cols-1 gap-5 items-start lg:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]">
          <section className="glass-soft rounded-2xl border border-white/10 p-5 space-y-4">
            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                讲解主题 <span className="text-red-400">*</span>
              </label>
              <input
                value={topic}
                onChange={e => setTopic(e.target.value)}
                placeholder="例如：三分钟看懂大模型训练流程"
                className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                文章 / 文本 <span className="text-gray-400">（可选）</span>
              </label>
              <textarea
                value={sourceText}
                onChange={e => setSourceText(e.target.value)}
                rows={5}
                placeholder="粘贴文章或参考资料，AI 会先改写成口播稿，再生成分镜"
                className="w-full rounded-lg border border-white/10 px-3 py-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none resize-y"
              />
              <p className="mt-1 text-[11px] text-gray-400">与下方口播稿二选一：已填写口播稿时以口播稿为准。</p>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                口播稿 <span className="text-gray-400">（可选）</span>
              </label>
              <textarea
                value={narration}
                onChange={e => setNarration(e.target.value)}
                rows={5}
                placeholder="留空则由 AI 生成口播稿"
                className="w-full rounded-lg border border-white/10 px-3 py-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none resize-y"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">目标受众</label>
                <input
                  value={audience}
                  onChange={e => setAudience(e.target.value)}
                  placeholder="例如：刚入门的内容创作者"
                  className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">讲解语气</label>
                <input
                  value={tone}
                  onChange={e => setTone(e.target.value)}
                  placeholder="例如：自然、专业、有亲和力"
                  className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">品牌名称</label>
                <input
                  value={brandName}
                  onChange={e => setBrandName(e.target.value)}
                  placeholder="显示在镜头卡上的品牌名"
                  className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">主色调</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={accentColor}
                    onChange={e => setAccentColor(e.target.value)}
                    className="h-10 w-14 cursor-pointer rounded-lg border border-white/10 bg-white p-1"
                  />
                  <input
                    value={accentColor}
                    onChange={e => setAccentColor(e.target.value)}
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
                        setRatio(item);
                        if (item !== '16:9') setRatioHintOpen(true);
                      }}
                      className={clsx(
                        'rounded-md transition-colors',
                        ratio === item ? 'bg-white text-blue-600 ' : 'text-gray-500',
                      )}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                  目标时长 <span className="text-blue-600">{duration}s</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={15}
                    max={300}
                    step={5}
                    value={duration}
                    onChange={e => setDuration(Number(e.target.value))}
                    className="flex-1 accent-blue-500"
                  />
                  <input
                    type="number"
                    min={15}
                    max={300}
                    value={duration}
                    onChange={e => {
                      const next = Number(e.target.value);
                      if (Number.isFinite(next)) setDuration(Math.max(15, Math.min(300, Math.round(next))));
                    }}
                    className="h-10 w-20 rounded-lg border border-white/10 px-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">配音厂商</label>
                <select
                  value={ttsProvider}
                  onChange={e => {
                    const next = e.target.value;
                    setTtsProvider(next);
                    if (next === 'edge') setTtsVoice('zh-CN-YunjianNeural');
                  }}
                  className="h-10 w-full rounded-lg border border-white/10 bg-white px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                >
                  {(ttsProviders.length ? ttsProviders : [{ id: 'edge', label: 'Edge 语音', supports_clone: false, implemented: true }]).map(item => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">音色</label>
                {voiceOptions.length ? (
                  <select
                    value={ttsVoice}
                    onChange={e => setTtsVoice(e.target.value)}
                    className="h-10 w-full rounded-lg border border-white/10 bg-white px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                  >
                    {voiceOptions.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={ttsVoice}
                    onChange={e => setTtsVoice(e.target.value)}
                    placeholder="音色 ID"
                    className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                  语速 <span className="text-blue-600">{ttsSpeed.toFixed(2)}x</span>
                </label>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={ttsSpeed}
                  onChange={e => setTtsSpeed(Number(e.target.value))}
                  className="mt-2 w-full accent-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">字幕</label>
                <label className="flex h-10 items-center gap-2 rounded-lg border border-white/10 px-3 text-[13px] text-gray-600">
                  <input
                    type="checkbox"
                    checked={subtitle}
                    onChange={e => setSubtitle(e.target.checked)}
                    className="h-4 w-4 accent-blue-500"
                  />
                  烧录字幕到成片
                </label>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                参考图 <span className="text-gray-400">（最多 {MAX_IMAGES} 张，可选）</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {images.map((item, index) => (
                  <div key={`${item.path}-${index}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-gray-50">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.preview} alt={item.name} className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removeImage(index)}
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
              <label className="block text-[11px] font-medium text-gray-500 mb-1.5">
                视频素材 <span className="text-gray-400">（最多 {MAX_VIDEOS} 段，可选）</span>
              </label>
              <p className="mb-1.5 text-[11px] text-gray-400">
                按上传顺序依次用作前若干个分镜的画面，未覆盖的分镜继续使用图文镜头卡。
              </p>
              <div className="flex flex-wrap gap-2">
                {videos.map((item, index) => (
                  <div key={`${item.path}-${index}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-gray-900">
                    <video src={item.preview} muted preload="metadata" className="h-full w-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 py-0.5 text-[9px] text-white" title={item.name}>
                      {index + 1}. {item.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeVideo(index)}
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
                      title="移除"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {videos.length < MAX_VIDEOS && (
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={uploading}
                    className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/[0.18] bg-gray-50 text-gray-400 transition-colors hover:border-blue-300 hover:text-blue-600"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                    <span className="text-[10px]">添加视频</span>
                  </button>
                )}
              </div>
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                multiple
                className="hidden"
                onChange={e => addVideos(e.target.files).catch((error) => notifyError(error, '上传视频失败'))}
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
                disabled={busy || uploading || !topic.trim()}
                className={clsx(
                  'primary-cta flex h-10 items-center gap-2 rounded-lg px-5 text-[13px] font-semibold transition-colors',
                  busy || uploading || !topic.trim() ? 'cursor-not-allowed opacity-40' : '',
                )}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                {busy ? '生成中…' : '生成口播讲解'}
              </button>
            </div>
          </section>

          <TalkTaskSection
            task={task}
            busy={busy}
            cancelling={cancelling}
            topic={topic}
            cancel={cancel}
          />
        </div>
      </div>

      <TalkHistorySection
        tasks={tasks}
        task={task}
        setTask={setTask}
        manageMode={manageMode}
        setManageMode={setManageMode}
        loadingHistory={loadingHistory}
        loadHistory={loadHistory}
        removeTask={removeTask}
        cancelTask={cancelTask}
        deletingId={deletingId}
        cancellingId={cancellingId}
      />

      {ratioHintOpen && <RatioHintModal ratio={ratio} setRatio={setRatio} onClose={() => setRatioHintOpen(false)} />}
    </div>
  );
}