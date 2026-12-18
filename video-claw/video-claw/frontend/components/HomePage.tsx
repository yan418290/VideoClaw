'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Sparkles, Play, Settings2, Clock, ArrowRight, Zap, CheckCircle, Trash2, X, Globe, ListOrdered, Upload, Loader2, Wand2, FolderOpen } from 'lucide-react';
import clsx from 'clsx';
import { PROMPT_EXAMPLES } from '@/config/examples';
import AssetPicker from '@/components/assets/AssetPicker';
import type { AssetItem } from '@/lib/workflowApi';
import {
  STYLES,
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  VIDEO_GENERATION_MODES,
  type VideoGenerationMode,
} from '@/config/models';
import { STAGES } from './TopBar';
import GlassSelect from '@/components/ui/GlassSelect';
import PageHeader from '@/components/ui/PageHeader';

export interface ProjectParams {
  idea: string;
  file_path?: string; // 上传的文件路径 (由后端返回的文件名)
  reference_assets?: Array<{
    id: string;
    name: string;
    category: string;
    kind: string;
    path: string;
    url?: string;
    description?: string;
  }>;
  style: string;
  video_ratio: string;
  video_resolution: string;
  llm_model: string;
  vlm_model: string;
  image_t2i_model: string;
  image_it2i_model: string;
  video_model: string;
  video_first_frame_model: string;
  video_start_end_model: string;
  video_reference_model: string;
  video_generation_mode: VideoGenerationMode;
  expand_idea?: boolean;
  enable_concurrency?: boolean;
  web_search?: boolean;
  episodes?: number;
}

interface HistoryItem {
  id: string;
  idea: string;
  style?: string;
  date: string;
  status: string;
  stages?: Record<string, string>;
}

interface HomePageProps {
  onStartProject: (params: ProjectParams, autoMode?: boolean) => void;
  onResumeProject: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  history: HistoryItem[];
}

/* 根据 status 映射生成进度文本 */
function stageProgressLabel(statusMap?: Record<string, string>): { text: string; color: string } {
  const map = statusMap || {};
  const completed = Object.keys(map).filter(k => ["completed", "session_completed"].includes(map[k]));
  if (completed.length === 0) return { text: '未开始', color: 'text-white/35' };
  if (completed.length >= STAGES.length) return { text: '已完成', color: 'text-[#8df0b7]' };

  // 对比 STAGES 获取最后一个已完成的
  const lastStageId = STAGES.filter(s => completed.includes(s.id)).pop()?.id || completed[completed.length - 1];
  const stageDef = STAGES.find(s => s.id === lastStageId);
  const name = stageDef?.shortName || lastStageId;
  return { text: `已完成: ${name} (${completed.length}/${STAGES.length})`, color: 'text-[#ff9aa8]' };
}

export default function HomePage({ onStartProject, onResumeProject, onDeleteSession, history }: HomePageProps) {
  const [idea, setIdea] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState('custom');
  const [customStyle, setCustomStyle] = useState('');
  const [selectedLLM, setSelectedLLM] = useState('');
  const [selectedVLM, setSelectedVLM] = useState('');
  const [selectedT2I, setSelectedT2I] = useState('');
  const [selectedI2I, setSelectedI2I] = useState('');
  const [selectedFirstFrameVideo, setSelectedFirstFrameVideo] = useState('');
  const [selectedStartEndVideo, setSelectedStartEndVideo] = useState('');
  const [selectedReferenceVideo, setSelectedReferenceVideo] = useState('');
  const [selectedVideoMode, setSelectedVideoMode] = useState<VideoGenerationMode>('first_frame');
  const [selectedRatio, setSelectedRatio] = useState('');
  const [selectedResolution, setSelectedResolution] = useState('720P');
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [enableConcurrency, setEnableConcurrency] = useState(true);
  const [webSearch, setWebSearch] = useState(false);
  const [episodes, setEpisodes] = useState(1);
  const [showEpisodesPanel, setShowEpisodesPanel] = useState(false);

  // 上传相关状态
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<{name: string, path: string} | null>(null);
  // 参考资产
  const [selectedAssets, setSelectedAssets] = useState<AssetItem[]>([]);
  const [assetPickerOpen, setAssetPickerOpen] = useState(false);

  // 管理模式状态
  const [manageMode, setManageMode] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const activeVideoModel =
    selectedVideoMode === 'start_end_frame'
      ? selectedStartEndVideo
      : selectedVideoMode === 'reference'
        ? selectedReferenceVideo
        : selectedFirstFrameVideo;
  const modelConfigReady = Boolean(selectedLLM && selectedVLM && selectedT2I && selectedI2I && activeVideoModel && selectedRatio && selectedResolution);
  const canStart = Boolean((idea.trim() || uploadedFile) && modelConfigReady && !configLoading);

  useEffect(() => {
    let cancelled = false;
    const loadDefaultConfig = async () => {
      setConfigLoading(true);
      setConfigError('');
      try {
        const resp = await fetch('/api/config');
        if (!resp.ok) throw new Error('读取默认模型配置失败');
        const data = await resp.json();
        const models = data.config?.models || {};
        const generation = data.config?.generation || {};
        // Legacy config compatibility: older config.yaml only has models.video, so treat it as first-frame video.
        const firstFrameModel = models.video_first_frame || models.video;
        const startEndModel = models.video_start_end || 'wan2.7-i2v';
        const referenceModel = models.video_reference || 'wan2.7-r2v';
        const videoMode = (generation.video_generation_mode || 'first_frame') as VideoGenerationMode;
        const selectedModel = videoMode === 'start_end_frame' ? startEndModel : videoMode === 'reference' ? referenceModel : firstFrameModel;
        if (!models.llm || !models.vlm || !models.image_t2i || !models.image_it2i || !selectedModel) {
          throw new Error('backend/config.yaml 缺少主流程默认模型');
        }
        if (cancelled) return;
        setSelectedLLM(models.llm);
        setSelectedVLM(models.vlm);
        setSelectedT2I(models.image_t2i);
        setSelectedI2I(models.image_it2i);
        setSelectedVideoMode(videoMode);
        setSelectedFirstFrameVideo(firstFrameModel);
        setSelectedStartEndVideo(startEndModel);
        setSelectedReferenceVideo(referenceModel);
        setSelectedRatio(generation.video_ratio || '16:9');
        setSelectedResolution(generation.video_resolution || '720P');
      } catch (e: any) {
        if (!cancelled) setConfigError(e.message || '读取默认模型配置失败');
      } finally {
        if (!cancelled) setConfigLoading(false);
      }
    };
    loadDefaultConfig();
    return () => { cancelled = true; };
  }, []);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await onDeleteSession(deleteTarget);
      setDeleteTarget(null);
    } catch (e: any) {
      setDeleteError(e.message || '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const handleStart = (auto?: boolean) => {
    if (!canStart) return;
    onStartProject({
      idea,
      file_path: uploadedFile?.path, // 如果上传了文件，传给后端
      reference_assets: selectedAssets.map(asset => ({
        id: asset.id,
        name: asset.name,
        category: asset.category,
        kind: asset.kind,
        path: asset.path,
        url: asset.url,
        description: asset.description,
      })),
      style: selectedStyle === 'custom' ? (customStyle.trim() || 'realistic') : selectedStyle,
      video_ratio: selectedRatio,
      video_resolution: selectedResolution,
      llm_model: selectedLLM,
      vlm_model: selectedVLM,
      image_t2i_model: selectedT2I,
      image_it2i_model: selectedI2I,
      video_generation_mode: selectedVideoMode,
      video_first_frame_model: selectedFirstFrameVideo,
      video_start_end_model: selectedStartEndVideo,
      video_reference_model: selectedReferenceVideo,
      video_model: activeVideoModel,
      enable_concurrency: enableConcurrency,
      web_search: webSearch,
      episodes,
    }, auto);
  };

  const handleExampleClick = (text: string) => {
    setIdea(text);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedExtensions = ['.doc', '.docx', '.txt', '.md', '.pdf'];
    const extension = file.name.substring(file.name.lastIndexOf('.')).toLowerCase();

    if (!allowedExtensions.includes(extension)) {
      alert(`仅支持 ${allowedExtensions.join(', ')} 格式的文件`);
      return;
    }

    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000'}/api/upload_file`, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        throw new Error('文件上传失败');
      }

      const data = await response.json();
      if (data.file_path) {
        // 记录已上传的文件信息，不修改输入框
        setUploadedFile({
          name: file.name,
          path: data.file_path
        });
      }
    } catch (error) {
      console.error('上传错误:', error);
      alert('上传提取内容失败，请重试');
    } finally {
      setUploading(false);
      // 清空 input 方便下次选择同一文件
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      {/* 主区域 - 居中 */}
      <div className="w-full max-w-5xl px-5 pb-10 pt-10 sm:px-8 sm:pt-14">
        {/* 标题 */}
        <PageHeader
          className="mb-8"
          icon={Sparkles}
          eyebrow="AI VIDEO STUDIO"
          title="把一句灵感，变成一部影片"
          description="从一句创意到成片。输入你的想法，AI 将带你完成剧本、角色、分镜、视频与后期的全流程创作。"
        />

        {/* 输入区域 */}
        <div className="glass-panel reveal-up relative mb-6 overflow-visible rounded-[26px] p-4 sm:p-5" style={{ animationDelay: '80ms' }}>
          <div className="pointer-events-none absolute inset-x-10 -top-px h-px bg-[linear-gradient(90deg,transparent,rgba(255,45,85,0.7),transparent)]" />
          <div className="mb-2 flex items-center gap-2 px-1">
            <Sparkles className="h-3.5 w-3.5 text-[#ff8b9c]" />
            <span className="text-[11px] font-medium tracking-wide text-white/40">描述你的创意</span>
          </div>
          <textarea
            value={idea}
            onChange={e => setIdea(e.target.value)}
            placeholder="例如：一只叫 Luna 的猫意外进入太空站，遇到一个孤独的宇航员，他们一起修复飞船并返回地球…"
            className="min-h-[118px] w-full resize-none bg-transparent px-1 text-[15px] leading-relaxed text-white placeholder:text-white/25 outline-none"
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && (idea.trim() || uploadedFile)) {
                e.preventDefault();
                handleStart(false);
              }
            }}
          />

          {selectedAssets.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 px-1">
              <span className="text-[11px] font-medium text-white/40">参考资产</span>
              {selectedAssets.map(asset => (
                <span
                  key={asset.id}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] py-1 pl-1 pr-2"
                >
                  {asset.kind === 'image' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={asset.url} alt={asset.name} className="h-7 w-7 rounded object-cover" />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded bg-white/[0.06] text-white/50">
                      <FolderOpen className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <span className="max-w-[160px] truncate text-[11px] text-white/70">
                    {asset.id} · {asset.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedAssets(prev => prev.filter(item => item.id !== asset.id))}
                    className="text-white/35 transition-colors hover:text-white/80"
                    title="移除"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="mt-3 flex flex-col gap-3 border-t border-white/[0.08] pt-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <button
                  onClick={() => setShowEpisodesPanel(!showEpisodesPanel)}
                  className={clsx(
                    'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all',
                    showEpisodesPanel
                      ? 'border border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                      : 'border border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                  )}
                >
                  <ListOrdered className="w-3.5 h-3.5" />
                  剧集: {episodes}集
                </button>

                {showEpisodesPanel && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setShowEpisodesPanel(false)}
                    />
                    <div className="glass-menu absolute bottom-full left-0 z-20 mb-2 w-52 rounded-2xl p-4">
                      <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-white/80">设置总集数</span>
                          <span className="rounded-full bg-[rgba(255,45,85,0.18)] px-2 py-0.5 text-[10px] font-bold text-[#ff9aa8]">
                            {episodes} 集
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={(e) => { e.stopPropagation(); setEpisodes(Math.max(1, episodes - 1)); }}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-sm font-bold text-white/70 transition-all hover:bg-white/[0.12] active:scale-95"
                          >
                            -
                          </button>
                          <input
                            type="range"
                            min={1}
                            max={10}
                            value={episodes}
                            onChange={(e) => setEpisodes(parseInt(e.target.value))}
                            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-white/10 accent-[#ff2d55]"
                          />
                          <button
                            onClick={(e) => { e.stopPropagation(); setEpisodes(Math.min(10, episodes + 1)); }}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-sm font-bold text-white/70 transition-all hover:bg-white/[0.12] active:scale-95"
                          >
                            +
                          </button>
                        </div>

                        <div className="space-y-1 border-t border-white/[0.07] pt-2">
                          <p className="text-[10px] leading-tight text-white/35">
                            · 每集预估时长约 1-2 分钟
                          </p>
                          <p className="text-[10px] leading-tight text-[#ff9aa8]/70">
                            · 推荐设置 4-6 集
                          </p>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <button
                onClick={() => setShowSettings(!showSettings)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all',
                  showSettings
                    ? 'border border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                    : 'border border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                )}
              >
                <Settings2 className="w-3.5 h-3.5" />
                生成配置
              </button>
              <button
                onClick={() => setWebSearch(!webSearch)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all',
                  webSearch
                    ? 'border border-[rgba(121,255,255,0.35)] bg-[rgba(121,255,255,0.12)] text-[#9df6f6]'
                    : 'border border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                )}
              >
                <Globe className="w-3.5 h-3.5" />
                联网搜索
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAssetPickerOpen(true)}
                className={clsx(
                  'flex items-center gap-2 rounded-xl border px-4 py-2 text-[13px] font-medium transition-all',
                  selectedAssets.length
                    ? 'border-[rgba(121,255,255,0.35)] bg-[rgba(121,255,255,0.12)] text-[#9df6f6] hover:bg-[rgba(121,255,255,0.18)]'
                    : 'border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/[0.09] hover:text-white'
                )}
                title="从我的资产中选择参考素材"
              >
                <FolderOpen className="h-4 w-4" />
                {selectedAssets.length ? `资产 ${selectedAssets.length}` : '从资产选择'}
              </button>
              {/* 隐藏的文件输入框 */}
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept=".doc,.docx,.txt,.md,.pdf"
                className="hidden"
              />
              <button
                onClick={() => {
                  if (uploadedFile) {
                    setUploadedFile(null); // 已有文件则点击取消
                  } else {
                    fileInputRef.current?.click();
                  }
                }}
                disabled={uploading}
                className={clsx(
                  'relative flex items-center gap-2 rounded-xl border px-4 py-2 text-[13px] font-medium transition-all',
                  uploading
                    ? 'cursor-not-allowed border-white/10 bg-white/[0.03] text-white/30'
                    : uploadedFile
                      ? 'border-[rgba(74,222,128,0.35)] bg-[rgba(74,222,128,0.12)] text-[#8df0b7] hover:bg-[rgba(74,222,128,0.18)]'
                      : 'border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/[0.09] hover:text-white'
                )}
                title={uploadedFile ? `已选择: ${uploadedFile.name} (点击取消)` : "上传文档 (Word/TXT/MD)"}
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : uploadedFile ? (
                  <CheckCircle className="h-4 w-4" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {uploading ? '上传中...' : uploadedFile ? `已选: ${uploadedFile.name.length > 8 ? uploadedFile.name.substring(0, 8) + '...' : uploadedFile.name}` : '上传文件'}
                {uploadedFile && (
                  <span className="absolute -right-1 -top-1 rounded-full bg-[#ff2d55] p-0.5 text-white">
                    <X className="h-2.5 w-2.5" />
                  </span>
                )}
              </button>
              <button
                onClick={() => handleStart(true)}
                disabled={!canStart}
                className={clsx(
                  'flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-medium transition-all',
                  canStart
                    ? 'border border-white/10 bg-white/[0.06] text-white hover:bg-white/[0.12]'
                    : 'cursor-not-allowed border border-white/[0.06] bg-white/[0.02] text-white/25'
                )}
                title="自动执行全部六个阶段，无需手动确认"
              >
                <Zap className="h-4 w-4" />
                一键生成
              </button>
              <button
                onClick={() => handleStart(false)}
                disabled={!canStart}
                className={clsx(
                  'primary-cta flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold',
                  !canStart && 'cursor-not-allowed opacity-40 shadow-none'
                )}
                title="逐步确认每个阶段的产出"
              >
                <Play className="h-4 w-4" />
                逐步创作
              </button>
            </div>
          </div>
          {(configLoading || configError) && (
            <div className="mt-3 flex items-center gap-1.5 px-1 text-[11px]">
              {configLoading && !configError && <Loader2 className="h-3 w-3 animate-spin text-white/30" />}
              <span className={configError ? 'text-[#ff8080]' : 'text-white/35'}>
                {configError || '正在读取 backend/config.yaml 中的默认模型...'}
              </span>
            </div>
          )}

          {/* 模型设置折叠面板 */}
          {showSettings && (
            <div className="glass-soft mt-4 space-y-4 rounded-2xl p-4 text-xs">
              <div className="grid grid-cols-1 gap-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-white/40">风格</span>
                  <GlassSelect
                    value={selectedStyle}
                    options={STYLES.map(s => ({ value: s.id, label: s.label }))}
                    onChange={setSelectedStyle}
                    buttonClassName="h-10"
                    ariaLabel="风格"
                  />
                  {selectedStyle === 'custom' && (
                    <input
                      value={customStyle}
                      onChange={e => setCustomStyle(e.target.value)}
                      placeholder="手工输入风格描述，例如：柔和水彩 + 复古胶片颗粒"
                      className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs text-white placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                    />
                  )}
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-white/40">视频分辨率</span>
                  <GlassSelect
                    value={selectedResolution}
                    options={VIDEO_RESOLUTIONS.map(item => ({ value: item.id, label: item.label }))}
                    onChange={setSelectedResolution}
                    buttonClassName="h-10"
                    ariaLabel="视频分辨率"
                  />
                </label>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-white/40">视频长宽比</span>
                  <div className="flex gap-1">
                    {VIDEO_RATIOS.map(r => (
                      <button
                        key={r.id}
                        onClick={() => setSelectedRatio(r.id)}
                        className={`flex flex-col items-center gap-1 rounded-lg border p-2 transition-all ${
                          selectedRatio === r.id
                            ? 'border-[rgba(255,45,85,0.55)] bg-[rgba(255,45,85,0.14)]'
                            : 'border-white/10 hover:border-white/25'
                        }`}
                        title={r.label}
                      >
                        <div
                          className={clsx('rounded-sm', selectedRatio === r.id ? 'bg-[#ff6b7f]' : 'bg-white/20')}
                          style={{
                            width: r.ratio === '16:9' ? '32px' :
                                   r.ratio === '9:16' ? '18px' :
                                   r.ratio === '1:1' ? '24px' :
                                   r.ratio === '4:3' ? '28px' :
                                   r.ratio === '3:4' ? '20px' :
                                   '36px',
                            height: r.ratio === '16:9' ? '18px' :
                                   r.ratio === '9:16' ? '32px' :
                                   r.ratio === '1:1' ? '24px' :
                                   r.ratio === '4:3' ? '21px' :
                                   r.ratio === '3:4' ? '28px' :
                                   '15px',
                          }}
                        />
                        <span className="text-[10px] text-white/40">{r.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3 border-t border-white/[0.08] pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-white/60">生成方式</span>
                  <span className="text-[10px] text-white/30">模型统一在设置中配置</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 sm:col-span-2">
                    <span className="text-[11px] font-medium text-white/40">视频生成方式</span>
                    <GlassSelect
                      value={selectedVideoMode}
                      options={VIDEO_GENERATION_MODES.map(item => ({ value: item.id, label: item.label }))}
                      onChange={v => setSelectedVideoMode(v as VideoGenerationMode)}
                      buttonClassName="h-10"
                      ariaLabel="视频生成方式"
                    />
                  </label>
                  <p className="text-[11px] leading-relaxed text-white/40 sm:col-span-2">
                    文本 / 图片 / 视频模型由「设置 → 全局 API 配置」统一指定，无需在此填写。
                  </p>
                  <label className="flex items-center gap-2 text-[13px] cursor-pointer select-none sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={enableConcurrency}
                      onChange={e => setEnableConcurrency(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 accent-[#ff2d55]"
                    />
                    <span className="text-white/55">并发生成</span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 示例卡片 */}
        <div className="reveal-up mb-10" style={{ animationDelay: '160ms' }}>
          <div className="mb-3 flex items-center gap-2">
            <Wand2 className="h-3.5 w-3.5 text-white/30" />
            <h3 className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/35">
              灵感示例
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
            {PROMPT_EXAMPLES.map((ex, idx) => (
              <button
                key={idx}
                onClick={() => handleExampleClick(ex.text)}
                className="hover-lift hover-sheen group rounded-2xl border border-white/[0.08] bg-white/[0.035] p-3.5 text-left transition-colors hover:border-[rgba(255,45,85,0.35)] hover:bg-white/[0.06]"
              >
                <div className="mb-1 text-[13px] font-medium text-white/75 transition-colors group-hover:text-white">
                  {ex.title}
                </div>
                <div className="line-clamp-2 text-[11px] leading-relaxed text-white/35">
                  {ex.description}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 历史记录区域 */}
      {history.length > 0 && (
        <div className="reveal-up w-full max-w-5xl flex-shrink-0 px-5 pb-14 sm:px-8" style={{ animationDelay: '220ms' }}>
          <div className="mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4 text-white/30" />
            <h3 className="text-[13px] font-medium text-white/60">历史记录</h3>
            <button
              onClick={() => setManageMode(m => !m)}
              className={`ml-auto rounded-lg px-2.5 py-1 text-[11px] transition-colors ${
                manageMode
                  ? 'border border-[rgba(248,81,73,0.35)] bg-[rgba(248,81,73,0.12)] text-[#ff8080]'
                  : 'border border-white/10 bg-white/[0.05] text-white/45 hover:bg-white/[0.09] hover:text-white'
              }`}
            >
              {manageMode ? '完成' : '管理'}
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {history.map(item => {
                const progress = stageProgressLabel(item.stages);
                const projectDone = !!item.stages && Object.keys(item.stages).filter(k => ["completed", "session_completed"].includes(item.stages![k])).length >= STAGES.length;
                return (
                <div key={item.id} className="group relative">
                  <div
                    onClick={() => !manageMode && onResumeProject(item.id)}
                    className={`hover-lift w-full rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 text-left transition-colors hover:border-[rgba(255,45,85,0.3)] hover:bg-white/[0.06] ${!manageMode ? 'cursor-pointer' : ''}`}
                  >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-white/75 transition-colors group-hover:text-white">
                        {item.idea}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        {item.style && (
                          <span className="rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-white/45">
                            {item.style}
                          </span>
                        )}
                        <span className="text-[10px] text-white/30">{item.date}</span>
                      </div>
                      <div className={`mt-1.5 flex items-center gap-1 text-[10px] font-medium ${progress.color}`}>
                        {item.stages && Object.keys(item.stages).filter(k => ["completed", "session_completed"].includes(item.stages![k])).length >= STAGES.length ? (
                          <CheckCircle className="h-3 w-3" />
                        ) : (
                          <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-current" />
                        )}
                        <span>{progress.text}</span>
                      </div>
                    </div>
                    {manageMode ? (
                      <button
                        onClick={(e) => { e.stopPropagation(); setDeleteTarget(item.id); setDeleteError(''); }}
                        className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[rgba(248,81,73,0.9)] text-white transition-colors hover:bg-[#ff4d4d]"
                        title="删除"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    ) : projectDone ? (
                      <ArrowRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-white/20 transition-colors group-hover:text-[#ff8b9c]" />
                    ) : (
                      <span className="mt-0.5 flex-shrink-0 rounded-full bg-[rgba(255,45,85,0.15)] px-2.5 py-1 text-[10px] font-medium text-[#ff8b9c] transition-colors group-hover:bg-[rgba(255,45,85,0.28)] group-hover:text-white">
                        继续
                      </span>
                    )}
                  </div>
                </div>
                </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 删除确认弹窗 */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="glass-panel relative w-80 rounded-3xl p-6">
            <button
              onClick={() => { setDeleteTarget(null); setDeleteError(''); }}
              className="absolute right-3 top-3 text-white/40 transition-colors hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="mb-4 flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-[#ff8080]" />
              <h4 className="text-sm font-semibold text-white">确认删除</h4>
            </div>
            <p className="mb-6 text-xs text-white/45">删除后不可恢复，确定要删除此项目吗？</p>
            {deleteError && <p className="mb-2 text-xs text-[#ff8080]">{deleteError}</p>}
            <div className="flex gap-2">
              <button
                onClick={() => { setDeleteTarget(null); setDeleteError(''); }}
                className="flex-1 rounded-xl border border-white/10 bg-white/[0.05] py-1.5 text-sm text-white/70 transition-colors hover:bg-white/[0.1]"
              >
                取消
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="flex-1 rounded-xl bg-[#ff2d55] py-1.5 text-sm text-white transition-colors hover:bg-[#ff4d6d] disabled:opacity-50"
              >
                {deleting ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
      <AssetPicker
        open={assetPickerOpen}
        onClose={() => setAssetPickerOpen(false)}
        accept="image"
        title="选择参考资产"
        onSelect={asset => {
          setSelectedAssets(prev => (prev.some(item => item.id === asset.id) ? prev : [...prev, asset]));
          setAssetPickerOpen(false);
        }}
      />
    </div>
  );
}
