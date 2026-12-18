'use client';

import React, { useState, useRef, useEffect } from 'react';
import { CheckCircle, Circle, Loader, Edit3, AlertCircle, Square, Zap, Settings2, ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import {
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  VIDEO_GENERATION_MODES,
  type VideoGenerationMode,
} from '@/config/models';
import GlassSelect from '@/components/ui/GlassSelect';

export type StageStatus = 'pending' | 'running' | 'waiting' | 'completed' | 'error' | 'stopped';

export const STAGES = [
  { id: 'script_generation', name: '剧本生成', shortName: '剧本' },
  { id: 'character_design', name: '角色设计', shortName: '角色' },
  { id: 'storyboard', name: '分镜设计', shortName: '分镜' },
  { id: 'reference_generation', name: '参考图', shortName: '参考图' },
  { id: 'video_generation', name: '视频生成', shortName: '视频' },
  { id: 'post_production', name: '后期剪辑', shortName: '后期' },
] as const;

export type StageId = typeof STAGES[number]['id'];

export interface ModelConfig {
  llm_model: string;
  vlm_model: string;
  image_t2i_model: string;
  image_it2i_model: string;
  video_model: string;
  video_first_frame_model: string;
  video_start_end_model: string;
  video_reference_model: string;
  video_generation_mode: VideoGenerationMode;
  video_ratio: string;
  video_resolution: string;
  enable_concurrency: boolean;
}

interface TopBarProps {
  /** null = 首页 */
  activeStage: string | null;
  stageStatuses: Record<string, StageStatus>;
  onStageClick: (stageId: string) => void;
  onHomeClick: () => void;
  /** 是否处于工作流中（有 sessionId） */
  hasSession: boolean;
  /** 是否正在执行 */
  isRunning: boolean;
  /** 停止执行 */
  onStop: () => void;
  /** 代理模式（自动执行全流程） */
  autoMode: boolean;
  onAutoModeChange: (auto: boolean) => void;
  /** 当前模型配置 */
  modelConfig?: ModelConfig;
  /** 模型配置变更 */
  onModelConfigChange?: (config: ModelConfig) => void;
  /** 项目状态（如 running, waiting, completed, stopped, idle, error 等） */
  projectStatus?: string;
}

/* ─── 模型选择下拉面板 ─── */
function ModelSelector({
  config,
  onChange,
}: {
  config: ModelConfig;
  onChange: (config: ModelConfig) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const update = (key: keyof ModelConfig, val: string | boolean) => {
    onChange({ ...config, [key]: val });
  };

  const updateVideoMode = (mode: VideoGenerationMode) => {
    const nextModel =
      mode === 'start_end_frame'
        ? config.video_start_end_model
        : mode === 'reference'
          ? config.video_reference_model
          : config.video_first_frame_model;
    onChange({ ...config, video_generation_mode: mode, video_model: nextModel });
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className={clsx(
          'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all',
          open
            ? 'border border-[rgba(255,45,85,0.45)] bg-[rgba(255,45,85,0.14)] text-white'
            : 'border border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/[0.09] hover:text-white'
        )}
        title="生成配置"
      >
        <Settings2 className="w-3.5 h-3.5" />
        <span>生成配置</span>
        <ChevronDown className={clsx('w-3 h-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="glass-menu absolute right-0 top-full z-50 mt-2 w-72 space-y-2.5 rounded-2xl p-3">
          <p className="text-[10px] leading-relaxed text-white/40">
            文本 / 图片 / 视频模型由「设置 → 全局 API 配置」统一指定。
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium text-white/40">视频生成方式</span>
            <GlassSelect
              value={config.video_generation_mode}
              options={VIDEO_GENERATION_MODES.map(item => ({ value: item.id, label: item.label }))}
              onChange={v => updateVideoMode(v as VideoGenerationMode)}
              buttonClassName="h-9 text-[12px]"
              ariaLabel="视频生成方式"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium text-white/40">视频比例</span>
            <div className="flex gap-1" onClick={e => e.stopPropagation()}>
              {VIDEO_RATIOS.map(r => (
                <button
                  key={r.id}
                  onClick={() => update('video_ratio', r.id)}
                  className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 transition-all ${
                    config.video_ratio === r.id
                      ? 'border-[rgba(255,45,85,0.55)] bg-[rgba(255,45,85,0.16)]'
                      : 'border-white/10 hover:border-white/25'
                  }`}
                  title={r.label}
                >
                  <div
                    className={clsx(
                      'rounded-sm',
                      config.video_ratio === r.id ? 'bg-[#ff6b7f]' : 'bg-white/20'
                    )}
                    style={{
                      width: r.ratio === '16:9' ? '16px' :
                             r.ratio === '9:16' ? '9px' :
                             r.ratio === '1:1' ? '12px' :
                             r.ratio === '4:3' ? '14px' :
                             r.ratio === '3:4' ? '10px' :
                             '18px',
                      height: r.ratio === '16:9' ? '9px' :
                             r.ratio === '9:16' ? '16px' :
                             r.ratio === '1:1' ? '12px' :
                             r.ratio === '4:3' ? '10px' :
                             r.ratio === '3:4' ? '14px' :
                             '7px',
                    }}
                  />
                  <span className="text-[8px] text-white/45">{r.label}</span>
                </button>
              ))}
            </div>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium text-white/40">视频分辨率</span>
            <GlassSelect
              value={config.video_resolution}
              options={VIDEO_RESOLUTIONS.map(item => ({ value: item.id, label: item.label }))}
              onChange={v => update('video_resolution', v)}
              buttonClassName="h-9 text-[12px]"
              ariaLabel="视频分辨率"
            />
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={!!config.enable_concurrency}
              onChange={e => update('enable_concurrency', e.target.checked)}
              className="h-3.5 w-3.5 rounded border-white/20 accent-[#ff2d55]"
            />
            <span className="text-white/55">并发生成</span>
          </label>
        </div>
      )}
    </div>
  );
}

export default function TopBar({
  activeStage,
  stageStatuses,
  onStageClick,
  onHomeClick,
  hasSession,
  isRunning,
  onStop,
  autoMode,
  onAutoModeChange,
  modelConfig,
  onModelConfigChange,
  projectStatus,
}: TopBarProps) {
  const getStageIcon = (status: StageStatus, isActive: boolean) => {
    switch (status) {
      case 'completed':
        return <CheckCircle className="w-3.5 h-3.5 text-[#5ee99b]" />;
      case 'running':
        return <Loader className="w-3.5 h-3.5 text-[#ff8b9c] animate-spin" />;
      case 'waiting':
        return <Edit3 className="w-3.5 h-3.5 text-[#ffcf6b]" />;
      case 'error':
        return <AlertCircle className="w-3.5 h-3.5 text-[#ff8080]" />;
      default:
        return (
          <Circle
            className={clsx('w-3.5 h-3.5', isActive ? 'text-[#ff8b9c]' : 'text-white/25')}
          />
        );
    }
  };

  const statusStyle =
    projectStatus === 'running'
      ? 'bg-[rgba(255,45,85,0.16)] text-[#ff8b9c]'
      : projectStatus === 'waiting'
        ? 'bg-[rgba(255,194,75,0.16)] text-[#ffcf6b]'
        : projectStatus === 'completed'
          ? 'bg-[rgba(74,222,128,0.14)] text-[#5ee99b]'
          : projectStatus === 'error'
            ? 'bg-[rgba(248,81,73,0.16)] text-[#ff8080]'
            : 'bg-white/[0.07] text-white/55';

  return (
    <>
      <header className="glass-bar fixed top-3 right-3 left-[calc(var(--app-sidebar-width)+12px)] z-30 flex h-14 min-w-0 items-center gap-3 rounded-2xl px-3 transition-[left] duration-300">
        {/* Logo & 名称 */}
        <button
          onClick={onHomeClick}
          className="group flex flex-shrink-0 items-center gap-2"
        >
          <img
            src="/logo-256.png"
            alt="黑虎AI创作台"
            className="brand-logo h-8 w-8 object-contain transition-transform duration-300 group-hover:scale-105"
          />
          <div className="hidden flex-col leading-tight sm:flex">
            <span className="text-[13px] font-semibold tracking-wide text-white">
              黑虎AI <span className="font-normal text-white/40">创作台</span>
            </span>
          </div>
        </button>

        {/* 分隔线 */}
        {hasSession && <div className="h-6 w-px flex-shrink-0 bg-white/10" />}

        {/* 阶段进度条 */}
        {hasSession && (
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {STAGES.map((stage, idx) => {
              const status = stageStatuses[stage.id] || 'pending';
              const isActive = activeStage === stage.id;

              return (
                <React.Fragment key={stage.id}>
                  {idx > 0 && (
                    <div
                      className={clsx(
                        'h-px w-4 flex-shrink-0',
                        stageStatuses[STAGES[idx - 1].id] === 'completed'
                          ? 'bg-[rgba(94,233,155,0.5)]'
                          : 'bg-white/10'
                      )}
                    />
                  )}
                  <button
                    onClick={() => onStageClick(stage.id)}
                    className={clsx(
                      'flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[11px] font-medium transition-all',
                      isActive
                        ? 'bg-[linear-gradient(120deg,rgba(255,59,92,0.9),rgba(255,122,61,0.85))] text-white shadow-[0_8px_20px_-10px_rgba(255,45,85,0.9)]'
                        : status === 'completed'
                          ? 'text-[#8df0b7] hover:bg-[rgba(74,222,128,0.12)]'
                          : status === 'error'
                            ? 'text-[#ff8080] hover:bg-[rgba(248,81,73,0.12)]'
                            : 'text-white/55 hover:bg-white/[0.07] hover:text-white'
                    )}
                  >
                    {getStageIcon(status, isActive)}
                    <span>{stage.shortName}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        )}

        {/* 右侧控制区 */}
        <div className="ml-auto flex min-w-0 flex-shrink-0 items-center justify-end gap-2">
          {/* 模型选择 */}
          {hasSession && modelConfig && onModelConfigChange && (
            <ModelSelector config={modelConfig} onChange={onModelConfigChange} />
          )}

          {/* 代理模式切换 */}
          {hasSession && (
            <button
              onClick={() => onAutoModeChange(!autoMode)}
              className={clsx(
                'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all',
                autoMode
                  ? 'border border-[rgba(255,194,75,0.4)] bg-[rgba(255,194,75,0.14)] text-[#ffcf6b]'
                  : 'border border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/[0.09] hover:text-white'
              )}
              title={autoMode ? '代理模式：自动执行全流程' : '手动模式：每阶段需确认'}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{autoMode ? '自动' : '手动'}</span>
            </button>
          )}

          {/* 停止按钮 */}
          {isRunning && (
            <button
              onClick={onStop}
              className="flex items-center gap-1.5 rounded-xl border border-[rgba(248,81,73,0.4)] bg-[rgba(248,81,73,0.14)] px-3 py-1.5 text-xs font-medium text-[#ff8080] transition-colors hover:bg-[rgba(248,81,73,0.22)]"
              title="停止执行"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>停止</span>
            </button>
          )}

          {/* 项目状态 */}
          {hasSession && projectStatus && (
            <div
              className={clsx('flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium', statusStyle)}
              title="项目状态"
            >
              {projectStatus === 'running' && <Loader className="w-3 h-3 animate-spin" />}
              {projectStatus === 'waiting' && <Edit3 className="w-3 h-3" />}
              {projectStatus === 'error' && <AlertCircle className="w-3 h-3" />}
              <span>
                {projectStatus === 'running' ? '执行中' :
                 projectStatus === 'waiting' ? '等待确认' :
                 projectStatus === 'completed' ? '已完成' :
                 projectStatus === 'pending' ? '空闲' :
                 projectStatus === 'stopped' ? '已停止' :
                 projectStatus === 'error' ? '出错' : projectStatus}
              </span>
            </div>
          )}
        </div>
      </header>
      <div className="h-[68px] flex-shrink-0" />
    </>
  );
}
