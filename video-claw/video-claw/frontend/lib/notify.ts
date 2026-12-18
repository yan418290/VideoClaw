'use client';

/**
 * 全局错误/成功通知：P1-6 静默吞错治理的基础设施。
 * notify.ts 不依赖 React，任何模块（含非组件代码）都能调用，
 * 由根布局挂载的 <ToastHost /> 监听事件并渲染 Toast。
 */

type ToastKind = 'error' | 'success';

const TOAST_EVENT = 'video-claw:toast';

function emit(kind: ToastKind, message: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(TOAST_EVENT, { detail: { kind, message } })
  );
}

function messageFrom(e: unknown, fallback: string): string {
  if (e && typeof e === 'object' && 'message' in e) {
    const msg = (e as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  if (typeof e === 'string' && e.trim()) return e.trim();
  return fallback;
}

/** 弹出错误 Toast；无 message 的未知错误回退到 fallback 文案。 */
export function notifyError(e: unknown, fallback = '操作失败'): void {
  const message = messageFrom(e, fallback);
  // 保留 console 便于排查（错误对象包含堆栈）
  console.error('[video-claw]', fallback, e);
  emit('error', message);
}

/** 弹出成功 Toast（少用：仅用户主动操作的关键结果）。 */
export function notifySuccess(message: string): void {
  emit('success', message);
}
