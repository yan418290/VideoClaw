'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Clapperboard, Clock, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import clsx from 'clsx';
import { notifyError } from '@/lib/notify';
import type { PipelineTask } from '@/lib/workflowApi';
import { STATUS_STYLE } from './pipelineConstants';
import { statusText } from './pipelineTaskHelpers';

type TalkHistorySectionProps = {
  tasks: PipelineTask[];
  manageMode: boolean;
  setManageMode: (update: boolean | ((prev: boolean) => boolean)) => void;
  loadingHistory: boolean;
  loadHistory: () => Promise<void>;
  removeTask: (taskId: string) => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  deletingId: string | null;
  cancellingId: string | null;
};

export default function TalkHistorySection({
  tasks,
  manageMode,
  setManageMode,
  loadingHistory,
  loadHistory,
  removeTask,
  cancelTask,
  deletingId,
  cancellingId,
}: TalkHistorySectionProps) {
  const router = useRouter();
  if (!tasks.length) return null;

  return (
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
              const title = item.output?.title || item.input?.topic || item.task_id;
              return (
                <div
                  key={item.task_id}
                  onClick={() => {
                    if (manageMode || ['failed', 'cancelled'].includes(item.status)) return;
                    router.push(`/pipelines/talk-explainer/editor?task=${item.task_id}`);
                  }}
                  className={clsx(
                    'group rounded-xl border bg-white p-4 text-left transition-all hover:border-blue-300 ',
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
                          href={`/pipelines/talk-explainer/editor?task=${item.task_id}`}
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
  );
}