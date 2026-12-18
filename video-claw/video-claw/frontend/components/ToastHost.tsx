'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';

type Toast = { id: number; kind: 'error' | 'success'; message: string };

const TOAST_EVENT = 'video-claw:toast';
let seq = 0;

/** 监听 lib/notify.ts 发出的全局事件，渲染右下角 Toast 堆栈。 */
export default function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: 'error' | 'success'; message: string }>).detail;
      if (!detail?.message) return;
      const id = ++seq;
      setToasts(prev => [...prev.slice(-3), { id, kind: detail.kind, message: detail.message }]);
      window.setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, 4500);
    };
    window.addEventListener(TOAST_EVENT, handler);
    return () => window.removeEventListener(TOAST_EVENT, handler);
  }, []);

  if (!toasts.length) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-6 right-6 z-[100] flex w-[min(92vw,360px)] flex-col gap-2"
    >
      {toasts.map(toast => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-start gap-2 rounded-2xl px-4 py-3 text-[13px] leading-5 shadow-lg ring-1 backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-red-500/12 text-red-200 ring-red-500/35'
              : 'bg-emerald-500/12 text-emerald-200 ring-emerald-500/35'
          }`}
        >
          {toast.kind === 'error' ? (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          )}
          <span className="break-all">{toast.message}</span>
        </div>
      ))}
    </div>
  );
}
