'use client';

import {
  CheckCircle,
  Clock,
  Image as ImageIcon,
  Loader2,
  SlidersHorizontal,
  Video,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import AddToAssetButton from '@/components/assets/AddToAssetButton';
import type { PipelineTask } from '@/lib/workflowApi';
import {
  artifactName,
  assetHref,
  isFinalVideoArtifact,
  statusText,
  type PipelineArtifact,
} from './pipelineTaskHelpers';
import { STATUS_STYLE } from './pipelineConstants';

function FinalVideoResult({ item }: { item?: PipelineArtifact }) {
  return (
    <section className="mb-4 rounded-xl border border-blue-100 bg-blue-50/40 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Video className="w-4 h-4 text-blue-600" />
        <h3 className="text-[13px] font-semibold text-gray-800">最终视频</h3>
      </div>
      {item ? (
        <div className="overflow-hidden rounded-lg border border-white/10 bg-white">
          <video src={assetHref(item.path)} controls className="w-full max-h-72 bg-black object-contain" />
          <div className="flex items-center justify-end border-t border-white/[0.07] px-2 py-1.5">
            <AddToAssetButton sourcePath={item.path} defaultName="最终视频" defaultCategory="other" compact />
          </div>
        </div>
      ) : (
        <div className="h-36 rounded-lg border border-dashed border-blue-200 bg-white/60 flex items-center justify-center text-[13px] text-gray-400">
          最终视频生成后显示
        </div>
      )}
    </section>
  );
}

export function TaskResult({ task, onCancel, cancelling }: { task: PipelineTask | null; onCancel?: () => void; cancelling?: boolean }) {
  const progress = Math.max(0, Math.min(100, task?.progress || 0));

  if (!task) {
    return (
      <div className="glass-soft rounded-2xl border border-white/10 p-5 h-full">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-gray-400" />
            <h2 className="text-[13px] font-semibold text-gray-700">任务状态</h2>
          </div>
          <span className="text-[11px] font-medium text-gray-400">0%</span>
        </div>
        <div className="mb-4 h-1.5 rounded-full bg-gray-100 overflow-hidden">
          <div className="h-full w-0 rounded-full bg-blue-500" />
        </div>
        <div className="h-48 rounded-xl border border-dashed border-white/10 bg-gray-50 flex items-center justify-center text-[13px] text-gray-400">
          等待启动
        </div>
      </div>
    );
  }

  const artifacts = task.artifacts || [];
  const finalVideoArtifact = artifacts.find(isFinalVideoArtifact);
  const mediaArtifacts = artifacts
    .map((item, index) => ({ ...item, orderIndex: index }))
    .filter(item => ['audio', 'image', 'video'].includes(item.kind))
    .filter(item => !isFinalVideoArtifact(item))
    .sort((a, b) => {
      const aTime = a.created_at ? Date.parse(a.created_at) : Number.NaN;
      const bTime = b.created_at ? Date.parse(b.created_at) : Number.NaN;
      if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) return aTime - bTime;
      if (!Number.isNaN(aTime) && Number.isNaN(bTime)) return -1;
      if (Number.isNaN(aTime) && !Number.isNaN(bTime)) return 1;
      return a.orderIndex - b.orderIndex;
    });

  return (
    <div className="glass-soft rounded-2xl border border-white/10 p-5 h-full">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          {task.status === 'running' ? (
            <Loader2 className="w-4 h-4 text-blue-500 animate-spin flex-shrink-0" />
          ) : task.status === 'completed' ? (
            <CheckCircle className="w-4 h-4 text-green-500 flex-shrink-0" />
          ) : task.status === 'failed' ? (
            <XCircle className="w-4 h-4 text-red-500 flex-shrink-0" />
          ) : (
            <Clock className="w-4 h-4 text-gray-400 flex-shrink-0" />
          )}
          <h2 className="text-[13px] font-semibold text-gray-700">任务状态</h2>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className={clsx('px-2 py-1 rounded-full text-[11px] font-medium', STATUS_STYLE[task.status] || STATUS_STYLE.pending)}>
            {statusText(task.status)}
          </span>
          {task.status === 'pending' && typeof task.queue_position === 'number' && (
            <span className="text-[11px] text-gray-400">队列第 {task.queue_position} 位</span>
          )}
          <span className="text-[11px] font-semibold text-gray-500">{progress}%</span>
          {onCancel && ['pending', 'running'].includes(task.status) && (
            <button
              type="button"
              onClick={onCancel}
              disabled={cancelling}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[11px] font-medium text-gray-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3" />}
              取消任务
            </button>
          )}
        </div>
      </div>

      <div className="mb-4 h-1.5 rounded-full bg-gray-100 overflow-hidden">
        <div
          className={clsx('h-full rounded-full transition-all', task.status === 'failed' ? 'bg-red-500' : 'bg-blue-500')}
          style={{ width: `${progress}%` }}
        />
      </div>

      <FinalVideoResult item={finalVideoArtifact} />

      {mediaArtifacts.length > 0 ? (
        <div className="max-h-[28rem] overflow-y-auto pr-1">
          <div className="mb-2 flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-gray-400" />
            <h3 className="text-[13px] font-semibold text-gray-700">中间产物</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {mediaArtifacts.map((item, index) => (
              <div
                key={`${item.kind}-${item.name || index}-${item.path}`}
                className="h-44 rounded-xl border border-white/10 bg-gray-50 overflow-hidden min-w-0"
              >
                <div className="h-8 px-3 border-b border-white/10 bg-white flex items-center gap-2">
                  {item.kind === 'video' && <Video className="w-3.5 h-3.5 text-blue-500" />}
                  {item.kind === 'image' && <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />}
                  {item.kind === 'audio' && <Volume2 className="w-3.5 h-3.5 text-amber-500" />}
                  <span className="text-[11px] font-medium text-gray-500 truncate flex-1">{artifactName(item)}</span>
                  <AddToAssetButton sourcePath={item.path} defaultName={artifactName(item)} defaultCategory="other" compact />
                </div>
                {item.kind === 'video' && (
                  <video src={assetHref(item.path)} controls className="w-full h-36 bg-black object-contain" />
                )}
                {item.kind === 'image' && (
                  <img src={assetHref(item.path)} alt={artifactName(item)} className="w-full h-36 object-contain" />
                )}
                {item.kind === 'audio' && (
                  <div className="h-36 px-3 flex items-center">
                    <audio src={assetHref(item.path)} controls className="w-full" />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="h-48 rounded-xl bg-gray-50 border border-dashed border-white/10 flex items-center justify-center text-[13px] text-gray-400">
          结果生成后显示
        </div>
      )}
    </div>
  );
}
