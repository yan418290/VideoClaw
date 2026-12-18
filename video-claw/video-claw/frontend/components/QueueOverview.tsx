'use client';

import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { ListOrdered } from 'lucide-react';
import { fetchQueueStatus, type QueueStatus } from '@/lib/workflowApi';

// 队列类别展示名（与后端 task_queue 类别一致）
const CATEGORY_LABELS: Record<string, string> = {
  video: '视频生成',
  image: '图片生成',
  text: '文本生成',
  default: '其他任务',
};

// 流水线任务展示名（排队条目优先显示标题，缺标题时回退到流水线名）
const PIPELINE_LABELS: Record<string, string> = {
  standard: '文艺短视频',
  quick_create: '文艺短视频',
  action_transfer: '动作迁移',
  digital_human: '数字人口播',
  short_drama: '微短剧带货',
  product_promo: '产品宣传片',
  talk_explainer: '口播讲解',
  vibe: 'Vibe知识大赏',
};

function waitingLabel(item: { title?: string; pipeline?: string; task_id: string }) {
  if (item.title) return item.title;
  if (item.pipeline) return PIPELINE_LABELS[item.pipeline] || item.pipeline;
  return item.task_id;
}

// 任务队列总览：轮询 /api/queue/status，展示各类别执行中/上限与排队位次
export default function QueueOverview() {
  const [status, setStatus] = useState<QueueStatus | null>(null);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const data = await fetchQueueStatus();
        if (!stopped) setStatus(data);
      } catch {
        // 轮询失败忽略，下一轮重试
      }
    };
    tick();
    const timer = window.setInterval(tick, 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  if (!status) return null;

  const busy = Object.entries(status.categories).filter(
    ([, category]) => category.active > 0 || category.waiting.length > 0,
  );

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4">
      <div className="flex items-center gap-2">
        <ListOrdered className="h-4 w-4 text-white/40" />
        <h3 className="text-[13px] font-medium text-white/70">任务队列</h3>
        <span className="text-[11px] text-white/35">
          执行中 {status.active_total} · 排队 {status.waiting_total}
        </span>
      </div>

      {busy.length === 0 ? (
        <p className="mt-2 text-[11px] text-white/35">当前没有正在执行或排队的任务</p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {busy.map(([category, info]) => (
            <div key={category}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-white/55">
                  {CATEGORY_LABELS[category] || category}
                </span>
                <span
                  className={clsx(
                    'text-[11px] font-medium',
                    info.active >= info.limit ? 'text-[#ff9aa8]' : 'text-white/45',
                  )}
                >
                  执行中 {info.active}/{info.limit}
                </span>
                {info.waiting.length > 0 && (
                  <span className="text-[11px] text-white/45">排队 {info.waiting.length}</span>
                )}
              </div>
              {info.waiting.length > 0 && (
                <ul className="mt-1.5 space-y-1">
                  {info.waiting.map(item => (
                    <li key={item.task_id} className="flex items-center gap-2 text-[11px] text-white/45">
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-white/55">
                        第 {item.position} 位
                      </span>
                      <span className="min-w-0 truncate">{waitingLabel(item)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
