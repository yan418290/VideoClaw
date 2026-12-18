'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import clsx from 'clsx';

// 侧边栏任务中心徽章：轮询任务列表，统计进行中/排队中的任务数（产品2）
export default function TaskStatusBadge({ expanded }: { expanded: boolean }) {
  const [activeCount, setActiveCount] = useState(0);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const resp = await fetch('/api/tasks?limit=100');
        if (!resp.ok) return;
        const data = await resp.json();
        const tasks = Array.isArray(data.tasks) ? data.tasks : [];
        if (!stopped) {
          setActiveCount(
            tasks.filter((task: { status?: string }) => task.status === 'pending' || task.status === 'running').length,
          );
        }
      } catch {
        // 轮询失败忽略，下一轮重试
      }
    };
    tick();
    const timer = window.setInterval(tick, 5000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  if (!activeCount) return null;

  return (
    <Link
      href="/history"
      title={`${activeCount} 个任务进行中，点击查看历史任务`}
      className={clsx(
        'flex items-center rounded-xl bg-[rgba(255,45,85,0.14)] font-medium text-[#ff9dab] transition hover:bg-[rgba(255,45,85,0.26)] hover:text-white',
        expanded ? 'gap-2 px-3 py-1.5 text-[12px]' : 'justify-center px-2 py-1.5',
      )}
    >
      <span className="relative flex h-2 w-2 flex-shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ff2d55] opacity-60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-[#ff2d55]" />
      </span>
      {expanded && <span className="truncate">{activeCount} 个任务进行中</span>}
      {!expanded && <span className="text-[11px] font-semibold tabular-nums">{activeCount}</span>}
    </Link>
  );
}
