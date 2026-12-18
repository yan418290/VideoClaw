'use client';

import Link from 'next/link';
import { Clapperboard, Coins, Loader2, Video, XCircle } from 'lucide-react';
import clsx from 'clsx';
import AddToAssetButton from '@/components/assets/AddToAssetButton';
import { formatCny } from '@/lib/cost';
import { notifyError } from '@/lib/notify';
import type { PipelineTask } from '@/lib/workflowApi';
import { STATUS_STYLE } from './pipelineConstants';
import { assetHref, statusText } from './pipelineTaskHelpers';

type TalkTaskSectionProps = {
  task: PipelineTask | null;
  busy: boolean;
  cancelling: boolean;
  topic: string;
  cancel: () => Promise<void>;
};

export default function TalkTaskSection({ task, busy, cancelling, topic, cancel }: TalkTaskSectionProps) {
  const output = task?.output || {};
  const shots: any[] = Array.isArray(output.shots) ? output.shots : [];
  const finalVideo: string = output.video || task?.artifacts?.find(item => item.kind === 'video')?.path || '';

  return (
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

                {!!task.error && (
                  <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-[13px] text-red-600">{task.error}</div>
                )}

                {finalVideo ? (
                  <div className="glass-soft overflow-hidden rounded-xl">
                    <video src={assetHref(finalVideo)} controls poster={assetHref(output.cover)} className="w-full max-h-72 bg-black object-contain" />
                    <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] px-2 py-1.5">
                      <span className="truncate text-[11px] text-gray-400">
                        {output.resolution || ''} {output.duration ? `· ${output.duration}s` : ''}
                        {output.has_voice ? ' · 已配音' : ''}
                        {output.bgm ? ' · 含配乐' : ''}
                      </span>
                      <div className="flex flex-shrink-0 items-center gap-1.5">
                        {!!shots.length && task?.task_id && (
                          <Link
                            href={`/pipelines/talk-explainer/editor?task=${task.task_id}`}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-[11px] text-blue-600 transition-colors hover:bg-blue-100"
                          >
                            <Clapperboard className="h-3 w-3" />
                            编辑分镜
                          </Link>
                        )}
                        <AddToAssetButton sourcePath={finalVideo} defaultName={output.title || topic || '口播讲解'} defaultCategory="other" compact />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-white/10 bg-gray-50 text-[13px] text-gray-400">
                    {busy ? '正在渲染讲解镜头…' : '成片生成后显示'}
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
                        讲解简报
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
                              <span className="text-[10px] text-blue-600">分镜 {index + 1}</span>
                              <span className="text-[10px] text-gray-400">{shot.duration ? `${shot.duration}s` : ''}</span>
                            </div>
                            <div className="truncate text-[11px] font-medium text-gray-700">{shot.title || '—'}</div>
                            {shot.narration && <div className="truncate text-[11px] text-gray-400">{shot.narration}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
  );
}