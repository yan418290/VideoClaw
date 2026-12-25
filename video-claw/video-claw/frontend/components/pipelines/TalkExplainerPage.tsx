'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Mic,
  Music,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import BrandHeader from '@/components/BrandHeader';
import PageHeader from '@/components/ui/PageHeader';
import VoiceField from '@/components/ui/VoiceField';
import { resolveMimoTtsModel } from '@/app/settings/constants';
import {
  cancelPipelineTask,
  deletePipelineTask,
  fetchAssets,
  fetchPipelineTasks,
  fetchTtsProviders,
  startTalkExplainerPipeline,
  uploadFile,
  uploadMedia,
  type AssetItem,
  type PipelineTask,
  type TtsProviderInfo,
} from '@/lib/workflowApi';
import { notifyError } from '@/lib/notify';
import { tempMediaUrl, usePersistedState } from '@/lib/persistedForm';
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
  const router = useRouter();

  const [topic, setTopic] = usePersistedState('te:topic', '');
  const [audience, setAudience] = usePersistedState('te:audience', '');
  const [tone, setTone] = usePersistedState('te:tone', '');
  const [narration, setNarration] = usePersistedState('te:narration', '');
  const [sourceText, setSourceText] = usePersistedState('te:sourceText', '');
  const [accentColor, setAccentColor] = usePersistedState('te:accentColor.v2', '');
  const [brandName, setBrandName] = usePersistedState('te:brandName', '');
  const [ratio, setRatio] = usePersistedState<(typeof RATIOS)[number]>('te:ratio', '16:9');
  const [ratioHintOpen, setRatioHintOpen] = useState(false);
  const [autoDuration, setAutoDuration] = usePersistedState('te:autoDuration.v2', true);
  const [duration, setDuration] = usePersistedState('te:duration.v2', 60);
  const [images, setImages] = usePersistedState<ImageItem[]>('te:images', []);
  const [videos, setVideos] = usePersistedState<VideoItem[]>('te:videos', []);
  const [attachments, setAttachments] = usePersistedState<{ path: string; name: string }[]>('te:attachments', []);
  const [bgm, setBgm] = usePersistedState<{ path: string; name: string } | null>('te:bgm', null);
  const [uploading, setUploading] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [ttsProviders, setTtsProviders] = useState<TtsProviderInfo[]>([]);
  const [voiceAssets, setVoiceAssets] = useState<AssetItem[]>([]);
  const [ttsProvider, setTtsProvider] = usePersistedState('te:ttsProvider', 'mimo');
  const [ttsVoice, setTtsVoice] = usePersistedState('te:ttsVoice', 'mimo_default');
  const [ttsSpeed, setTtsSpeed] = usePersistedState('te:ttsSpeed', 1.0);
  const [subtitle, setSubtitle] = usePersistedState('te:subtitle', true);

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
    Promise.all([
      fetchTtsProviders(),
      fetchAssets('voice').catch(() => ({ items: [] as AssetItem[] })),
    ])
      .then(([resp, assetResp]) => {
        if (!alive) return;
        setTtsProviders(resp.providers || []);
        setVoiceAssets(assetResp.items || []);
      })
      .catch((error) => notifyError(error, '获取语音厂商列表失败'));
    return () => {
      alive = false;
    };
  }, []);

  const removeImage = (index: number) => {
    setImages(prev => prev.filter((_, i) => i !== index));
  };

  const removeVideo = (index: number) => {
    setVideos(prev => prev.filter((_, i) => i !== index));
  };

  const DOC_EXTS = ['.doc', '.docx', '.txt', '.md', '.pdf', '.html', '.htm'];

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const notes: string[] = [];
    const failed: string[] = [];
    const imageRemain = Math.max(0, MAX_IMAGES - images.length);
    const videoRemain = Math.max(0, MAX_VIDEOS - videos.length);
    const imageFiles: File[] = [];
    const videoFiles: File[] = [];
    const audioFiles: File[] = [];
    const docFiles: File[] = [];
    for (const file of Array.from(files)) {
      const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
      if (DOC_EXTS.includes(ext)) {
        docFiles.push(file);
      } else if (file.type.startsWith('image/')) {
        if (imageFiles.length < imageRemain) {
          if (file.size > MAX_IMAGE_MB * 1024 * 1024) notes.push(`${file.name} 超过 ${MAX_IMAGE_MB}MB`);
          else imageFiles.push(file);
        } else notes.push(`参考图最多 ${MAX_IMAGES} 张，已跳过 ${file.name}`);
      } else if (file.type.startsWith('video/')) {
        if (videoFiles.length < videoRemain) {
          if (file.size > MAX_VIDEO_MB * 1024 * 1024) notes.push(`${file.name} 超过 ${MAX_VIDEO_MB}MB`);
          else videoFiles.push(file);
        } else notes.push(`视频素材最多 ${MAX_VIDEOS} 段，已跳过 ${file.name}`);
      } else if (file.type.startsWith('audio/')) {
        audioFiles.push(file);
      } else {
        notes.push(`${file.name} 暂不支持`);
      }
    }
    if (!imageFiles.length && !videoFiles.length && !audioFiles.length && !docFiles.length) {
      setError(notes.join('；') || '没有可识别的素材');
      if (mediaInputRef.current) mediaInputRef.current.value = '';
      return;
    }
    setUploading(true);
    setError('');
    try {
      const newImages: ImageItem[] = [];
      for (const file of imageFiles) {
        try {
          const res = await uploadMedia(file);
          newImages.push({
            path: res.file_path,
            name: res.filename || file.name,
            preview: tempMediaUrl(res.file_path),
          });
        } catch {
          failed.push(file.name);
        }
      }
      if (newImages.length) setImages(prev => [...prev, ...newImages]);

      const newVideos: VideoItem[] = [];
      for (const file of videoFiles) {
        try {
          const res = await uploadMedia(file);
          newVideos.push({
            path: res.file_path,
            name: res.filename || file.name,
            preview: tempMediaUrl(res.file_path),
          });
        } catch {
          failed.push(file.name);
        }
      }
      if (newVideos.length) setVideos(prev => [...prev, ...newVideos]);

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

      const newAttachments: { path: string; name: string }[] = [];
      for (const file of docFiles) {
        try {
          const res = await uploadFile(file);
          newAttachments.push({ path: res.file_path, name: res.filename || file.name });
        } catch {
          failed.push(file.name);
        }
      }
      if (newAttachments.length) setAttachments(prev => [...prev, ...newAttachments]);
    } finally {
      setUploading(false);
      if (mediaInputRef.current) mediaInputRef.current.value = '';
    }
    if (failed.length) notes.push(`上传失败：${failed.join('、')}`);
    if (notes.length) setError(notes.join('；'));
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
        accent_color: accentColor.trim() || undefined,
        brand_name: brandName.trim() || undefined,
        ratio,
        duration: autoDuration ? undefined : duration,
        references: images.map(item => item.path),
        videos: videos.map(item => item.path),
        attachment_files: attachments.map(item => item.path),
        bgm_path: bgm?.path || undefined,
        tts_provider: ttsProvider,
        tts_model: ttsProvider === 'mimo' ? resolveMimoTtsModel(ttsVoice, voiceAssets) : undefined,
        tts_voice: ttsVoice,
        tts_speed: ttsSpeed,
        subtitle,
      });
      router.push(`/pipelines/talk-explainer/editor?task=${started.task_id}`);
    } catch (e: any) {
      setError(e.message || '启动失败');
      setRunning(false);
    }
  };

  const removeTask = async (taskId: string) => {
    setDeletingId(taskId);
    setError('');
    try {
      await deletePipelineTask(taskId);
      setTasks(prev => prev.filter(item => item.task_id !== taskId));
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

  const busy = running || uploading;
  const providerInfo = ttsProviders.find(item => item.id === ttsProvider);
  const voiceOptions = ttsProvider === 'edge'
    ? EDGE_VOICES
    : [
        ...(providerInfo?.voices || [])
          .filter(item => item.id)
          .map(item => ({ id: item.id, label: item.label || item.id })),
        ...voiceAssets
          .filter(item => item.voice?.provider === ttsProvider && !!item.voice?.voice_id)
          .map(item => ({
            id: item.voice?.voice_id || '',
            label: `${item.name}${item.voice?.status === 'designed' || item.voice?.model === 'mimo-v2.5-tts-voicedesign' ? '（设计）' : '（克隆）'}`,
          })),
      ];

  return (
    <div className="min-h-screen overflow-y-auto">
      <BrandHeader />

      <div className="mx-auto flex min-h-[calc(100vh-68px)] w-full max-w-4xl flex-col justify-center px-5 pb-10 pt-10 sm:px-8 sm:pt-14">
        <PageHeader
          className="mb-8"
          icon={Mic}
          eyebrow="TALK EXPLAINER VIDEO"
          title="口播讲解"
          description="填写讲解主题与受众，AI 生成口播稿与分镜，自动配音并渲染讲解视频"
        />

        <div className="mx-auto w-full max-w-3xl">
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

            <div className="rounded-lg border border-white/[0.08] bg-gray-50/60">
              <button
                type="button"
                onClick={() => setAdvancedOpen(prev => !prev)}
                className="flex h-10 w-full items-center justify-between px-3 text-[13px] font-medium text-gray-600"
              >
                <span>
                  更多选项{' '}
                  <span className="text-[11px] font-normal text-gray-400">
                    （受众、语气、品牌、主色、时长，均可留空）
                  </span>
                </span>
                {advancedOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
                )}
              </button>
              {advancedOpen && (
                <div className="space-y-3 border-t border-white/[0.08] p-3">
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
                        placeholder="默认显示在镜头卡上"
                        className="w-full h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-gray-500 mb-1.5">主色调</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={accentColor || '#4a7dff'}
                          onChange={e => setAccentColor(e.target.value)}
                          className="h-10 w-14 cursor-pointer rounded-lg border border-white/10 bg-white p-1"
                        />
                        <input
                          value={accentColor}
                          onChange={e => setAccentColor(e.target.value)}
                          placeholder="留空自动匹配（如 #4a7dff）"
                          className="flex-1 h-10 rounded-lg border border-white/10 px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                        />
                        {accentColor && (
                          <button
                            type="button"
                            onClick={() => setAccentColor('')}
                            className="h-10 rounded-lg border border-white/10 px-2 text-[12px] text-gray-500 hover:text-gray-700"
                            title="清空"
                          >
                            清空
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-gray-500">
                        目标时长 <span className="text-blue-600">{autoDuration ? '自动' : `${duration}s`}</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-gray-500">
                        <input
                          type="checkbox"
                          checked={autoDuration}
                          onChange={e => setAutoDuration(e.target.checked)}
                          className="accent-blue-500"
                        />
                        自动（由智能体决定）
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={15}
                        max={300}
                        step={5}
                        value={duration}
                        disabled={autoDuration}
                        onChange={e => setDuration(Number(e.target.value))}
                        className="flex-1 accent-blue-500 disabled:opacity-40"
                      />
                      <input
                        type="number"
                        min={15}
                        max={300}
                        value={duration}
                        disabled={autoDuration}
                        onChange={e => {
                          const next = Number(e.target.value);
                          if (Number.isFinite(next)) setDuration(Math.max(15, Math.min(300, Math.round(next))));
                        }}
                        className="h-10 w-20 rounded-lg border border-white/10 px-2 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none disabled:opacity-40"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1.5">配音厂商</label>
                <select
                  value={ttsProvider}
                  onChange={e => {
                    const next = e.target.value;
                    setTtsProvider(next);
                    const info = ttsProviders.find(item => item.id === next);
                    setTtsVoice(info?.default_voice || (next === 'mimo' ? 'mimo_default' : next === 'edge' ? 'zh-CN-YunjianNeural' : ''));
                  }}
                  className="h-10 w-full rounded-lg border border-white/10 bg-white px-3 text-[13px] text-gray-700 focus:border-[rgba(255,45,85,0.5)] focus:outline-none"
                >
                  {(ttsProviders.length ? ttsProviders : [
                    { id: 'mimo', label: '小米 MiMo（限时免费）', supports_clone: true, implemented: true, default_model: 'mimo-v2.5-tts', default_voice: 'mimo_default' },
                    { id: 'edge', label: '微软 Edge TTS（免费）', supports_clone: false, implemented: true, default_voice: 'zh-CN-YunjianNeural' },
                  ]).map(item => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <VoiceField
                label="音色"
                value={ttsVoice}
                onChange={setTtsVoice}
                options={voiceOptions.map(item => ({ value: item.id, label: item.label }))}
                placeholder="选择预置音色 / 克隆音色，或输入音色 ID / 音色描述"
                hint={
                  ttsProvider === 'mimo'
                    ? `MiMo 自动模型：${resolveMimoTtsModel(ttsVoice, voiceAssets)}`
                    : undefined
                }
                selectPlaceholder="从下拉列表选择音色…"
                labelClassName="text-[11px] font-medium text-gray-500"
                theme="light"
              />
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
                素材 <span className="text-gray-400">（可选：图片、视频、音频、资料文件）</span>
              </label>
              <p className="mb-1.5 text-[11px] text-gray-400">
                参考图与视频按上传顺序依次用作分镜画面；资料文件支持 Word / TXT / MD / PDF，正文会并入讲解文本。
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {images.map((item, index) => (
                  <div key={`img-${item.path}-${index}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-gray-50">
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
                {videos.map((item, index) => (
                  <div key={`vid-${item.path}-${index}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-gray-900">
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
                {attachments.map((item, index) => (
                  <div
                    key={`doc-${item.path}-${index}`}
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
                背景音乐仅保留一首，后传的覆盖先传的。
              </p>
              <input
                ref={mediaInputRef}
                type="file"
                accept="image/*,video/*,audio/*,.doc,.docx,.txt,.md,.pdf,.html,.htm"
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
        </div>
      </div>

      <TalkHistorySection
        tasks={tasks}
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