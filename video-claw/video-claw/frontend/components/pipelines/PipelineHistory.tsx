'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, Clock, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import clsx from 'clsx';
import { notifyError } from '@/lib/notify';
import {
  cancelPipelineTask,
  deletePipelineTask,
  fetchPipelineTasks,
  type PipelineTask,
} from '@/lib/workflowApi';
import { statusText, taskTitle } from './pipelineTaskHelpers';
import { STATUS_STYLE } from './pipelineConstants';
import type { PipelineId } from './pipelineConstants';

export function PipelineHistory({
  pipeline,
  activeTaskId,
  onSelect,
  onDeleted,
}: {
  pipeline: PipelineId;
  activeTaskId?: string;
  onSelect: (task: PipelineTask) => void;
  onDeleted?: (taskId: string) => void;
}) {
  const [tasks, setTasks] = useState<PipelineTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const records = await fetchPipelineTasks(100);
      setTasks(records.filter(task => task.pipeline === pipeline));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load().catch((error) => notifyError(error, '加载历史记录失败'));
  }, [pipeline]);

  if (!tasks.length) return null;

  const remove = async (taskId: string) => {
    setDeleting(taskId);
    try {
      await deletePipelineTask(taskId);
      setTasks(prev => prev.filter(task => task.task_id !== taskId));
      onDeleted?.(taskId);
    } finally {
      setDeleting(null);
    }
  };

  const cancel = async (taskId: string) => {
    setCancellingId(taskId);
    try {
      await cancelPipelineTask(taskId);
      await load();
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <section className="w-full max-w-6xl mx-auto px-6 pb-12">
      <div className="flex items-center gap-2 mb-4">
        <Clock className="h-3.5 w-3.5 text-white/40" />
        <h3 className="text-[11px] font-medium tracking-wide text-white/40">历史记录</h3>
        <button
          onClick={() => setManageMode(value => !value)}
          className={clsx(
            'glass-field ml-auto px-3 py-1.5 rounded-full text-[11px] font-medium tracking-[0.18em] transition-colors',
            manageMode ? 'bg-red-500/15 text-[#ff8080] hover:bg-red-500/25' : 'text-white/60'
          )}
        >
          {manageMode ? '完成' : '管理'}
        </button>
        <button
          onClick={() => load().catch((error) => notifyError(error, '加载历史记录失败'))}
          className="glass-field w-8 h-8 rounded-full text-white/60 flex items-center justify-center"
          title="刷新历史"
        >
          <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
        </button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {tasks.map(task => (
          <div
            key={task.task_id}
            onClick={() => !manageMode && onSelect(task)}
            className={clsx(
              'glass-soft group text-left p-4 rounded-2xl hover-lift transition-all',
              manageMode ? 'cursor-default' : 'cursor-pointer',
              activeTaskId === task.task_id ? 'border-[rgba(255,45,85,0.5)] ring-2 ring-[rgba(255,45,85,0.12)]' : 'border-white/10'
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-white/80 group-hover:text-[#ff9dab] transition-colors truncate">
                  {String(taskTitle(task)).slice(0, 48)}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className={clsx('text-[11px] px-1.5 py-0.5 rounded', STATUS_STYLE[task.status] || STATUS_STYLE.pending)}>
                    {statusText(task.status)}
                  </span>
                  <span className="text-[11px] text-white/40">
                    {task.created_at ? new Date(task.created_at).toLocaleString('zh-CN') : task.task_id}
                  </span>
                </div>
                <div className="mt-2 h-1 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full bg-[linear-gradient(90deg,#ff2d55,#ff8a3d)] rounded-full" style={{ width: `${task.progress || 0}%` }} />
                </div>
              </div>
              {manageMode ? (
                <button
                  onClick={event => {
                    event.stopPropagation();
                    remove(task.task_id).catch((error) => notifyError(error, '删除任务失败'));
                  }}
                  disabled={deleting === task.task_id}
                  className="w-8 h-8 rounded-full text-[#ff8080] bg-red-500/15 hover:bg-red-500/25 flex items-center justify-center flex-shrink-0 transition-colors"
                  title="删除任务"
                >
                  {deleting === task.task_id ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
                </button>
              ) : ['pending', 'running'].includes(task.status) ? (
                <button
                  onClick={event => {
                    event.stopPropagation();
                    cancel(task.task_id).catch((error) => notifyError(error, '取消任务失败'));
                  }}
                  disabled={cancellingId === task.task_id}
                  className="w-8 h-8 rounded-full text-white/50 bg-white/[0.06] hover:bg-red-500/15 hover:text-[#ff8080] flex items-center justify-center flex-shrink-0 transition-colors"
                  title="取消任务"
                >
                  {cancellingId === task.task_id ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />}
                </button>
              ) : (
                <ArrowRight className="w-4 h-4 text-white/25 group-hover:text-[#ff9dab] flex-shrink-0 mt-0.5" />
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
