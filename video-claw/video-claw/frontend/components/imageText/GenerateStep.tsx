'use client';

/**
 * 图文创作 · 第 3 步「生成图片」（1:1 移植自 RedInk frontend/src/views/GenerateView.vue）
 *
 * 所有文案、状态映射、进度算法、生命周期与跳转均逐字对齐源码：
 * - 顶部只有两个按钮：`一键补全失败图片`（执行中显示 `补全中...`）与 `返回大纲`；
 * - 副标题为源码的四分支（排队 / 生成中 / 有失败 / 全部完成）；
 * - 进度百分比按源码使用 progress.current / progress.total；
 * - 卡片四态：done（悬停 `重新生成`）、generating|retrying（`生成中...` / `重试中...`）、
 *   error（`!` + `生成失败` + `点击重试`）、其余 `等待中`；底部 `Page N` + 状态徽章；
 * - 完成后 1000ms 自动进入结果页（源码 watch progress.status）。
 *
 * 与源码的两处必要适配（本仓库无对应设施，已在代码内注明）：
 * 1. RedInk 由全局 router.beforeEach 按 record 拉取历史，本仓库无全局守卫，故在挂载守卫内
 *    完成 fetchImageTextRecord + hydrateFromRecord；
 * 2. RedInk 的 isQueued / queuePosition 来自 stores/taskQueue（全局后台队列，可多任务排队）。
 *    本仓库的流由 Provider 直接跑、进入本页即已在生成，不存在排队，故 isQueued 恒为 false、
 *    queuePosition 恒为 0（源码的「（第 N 位）」不渲染），副标题其余三分支与四态卡片保持不变。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, Wand2 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import StepBar from './StepBar';
import { RESULT_REDIRECT_DELAY, useImageText } from './ImageTextProvider';
import { fetchImageTextRecord } from '@/lib/imageTextApi';
import type { ImageStatus } from './ImageTextProvider';

/** 输入步骤（源码 onMounted 的 '/'） */
const INPUT_ROUTE = '/pipelines/image-text';
/** 上一步（源码的 '/outline'） */
const OUTLINE_ROUTE = '/pipelines/image-text/outline';
/** 结果页（源码的 '/result'） */
const RESULT_ROUTE = '/pipelines/image-text/result';

/** 单图状态 → 底部徽章文案（逐字照抄源码 getStatusText） */
const IMAGE_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  generating: '生成中',
  done: '已完成',
  error: '失败',
  retrying: '重试中',
};

function getStatusText(status: ImageStatus | string): string {
  return IMAGE_STATUS_LABELS[status] || '等待中';
}

/** 源码 done 分支保留的 :disabled="image.status === 'retrying'"，经函数判定避开 TS 窄化 */
function isRetryingStatus(status: string): boolean {
  return status === 'retrying';
}

/** 源码 .retry-btn */
const RETRY_BTN_CLASS =
  'mt-2 border-none rounded px-4 py-1.5 text-[11px] text-white transition hover:-translate-y-px hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0';

/** 徽章配色对应源码 .status-badge.done / .generating / .retrying / .error */
const STATUS_BADGE_CLASS: Record<string, string> = {
  done: 'border-[#52C41A]/20 bg-[#52C41A]/10 text-[#52C41A]',
  generating: 'border-[#1890FF]/20 bg-[#1890FF]/10 text-[#1890FF]',
  retrying: 'border-[#1890FF]/20 bg-[#1890FF]/10 text-[#1890FF]',
  error: 'border-[#FF4D4F]/20 bg-[#FF4D4F]/10 text-[#FF4D4F]',
  queued: 'border-white/10 bg-white/[0.06] text-white/50',
};

/** 等一帧，确保 Provider 已从 localStorage 恢复状态（子组件 effect 先于父组件执行） */
function nextTick(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

export default function GenerateStep({ recordId }: { recordId?: string }) {
  const router = useRouter();
  const ctx = useImageText();
  const {
    images,
    progress,
    taskId,
    streamError,
    retrySingleImage,
    retryFailedImages,
    hydrateFromRecord,
  } = ctx;

  /** 源码的本地 error（仅批量重试的异常路径写入） */
  const [error, setError] = useState('');
  /** 源码的 isRetrying */
  const [isRetrying, setIsRetrying] = useState(false);
  /** 源码 ErrorCard 的 dismiss：本仓库 streamError 由 Provider 持有，只能本地屏蔽当前这条 */
  const [dismissedError, setDismissedError] = useState('');

  const aliveRef = useRef(true);
  const ctxRef = useRef(ctx);
  const guardDoneRef = useRef(false);
  const redirectedRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);
  ctxRef.current = ctx;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (redirectTimerRef.current) window.clearTimeout(redirectTimerRef.current);
    };
  }, []);

  // ── 挂载守卫（源码 onMounted） ──────────────────────────────────────────────
  useEffect(() => {
    if (guardDoneRef.current) return undefined;
    let cancelled = false;

    const run = async () => {
      await nextTick();
      if (cancelled) return;
      let snapshot = ctxRef.current;

      // 适配 1：本仓库无全局 beforeEach，按 recordId 回填历史（等价 RedInk 进入 /generate 前的守卫）
      if (recordId && snapshot.recordId !== recordId) {
        try {
          const record = await fetchImageTextRecord(recordId, true);
          if (cancelled) return;
          snapshot.hydrateFromRecord({
            recordId: record.id || recordId,
            taskId: record.task_id,
            topic: record.topic || record.user_topic || snapshot.topic,
            outline: {
              raw: record.outline?.raw || record.full_outline || '',
              pages: record.outline?.pages || record.pages || [],
            },
            pages: record.pages || record.outline?.pages || [],
            images: record.images || [],
            content: record.content || {
              titles: record.titles,
              copywriting: record.copywriting,
              tags: record.tags,
            },
            status: record.status,
            platform: record.platform,
            style: record.style,
            pageCount: record.page_count,
          });
          await nextTick();
          if (cancelled) return;
          snapshot = ctxRef.current;
        } catch (err) {
          if (!cancelled && aliveRef.current) {
            setError((err as Error).message || '加载历史作品失败');
          }
          return;
        }
      }

      guardDoneRef.current = true;

      // 1) 没有大纲 → 回输入页
      if (snapshot.pages.length === 0) {
        router.push(INPUT_ROUTE);
        return;
      }

      // 2) 已有进行中的任务：留在本页同步状态，不重复触发生成
      //    源码判据是 taskQueue.findActiveJob(recordId)，本仓库唯一的「活跃任务」就是
      //    Provider 正在持有的那条流。progress.status 是持久化值，生成中断后会残留
      //    'generating'，拿它当判据会让页面卡在既不开跑也不回大纲的死状态。
      if (snapshot.streaming) {
        return;
      }

      // 3) 已生成完成 → 查看结果
      if (snapshot.progress.status === 'done') {
        redirectedRef.current = true;
        router.push(RESULT_ROUTE);
        return;
      }

      // 4) 其余情况：回大纲页重新开始（源码不在此页自动开跑）
      router.push(OUTLINE_ROUTE);
    };

    void run();
    return () => {
      cancelled = true;
    };
    // 守卫只在挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 源码 watch(progress.status)：完成后 1000ms 进结果页 ─────────────────────
  useEffect(() => {
    if (progress.status !== 'done') return undefined;
    if (redirectedRef.current) return undefined;
    redirectedRef.current = true;
    redirectTimerRef.current = window.setTimeout(() => {
      router.push(RESULT_ROUTE);
    }, RESULT_REDIRECT_DELAY);
    return () => {
      if (redirectTimerRef.current) window.clearTimeout(redirectTimerRef.current);
    };
  }, [progress.status, router]);

  // ── 派生状态（源码 computed，顺序与命名保持一致） ──────────────────────────
  /** 适配 2：源码 isQueued = taskQueue.findActiveJob(recordId)?.status === 'queued'；
   *  本仓库无后台队列，出图请求在进入本页前已发出，任务只会「生成中」，不会排队。 */
  const isQueued = false;
  /** 无队列位次信息可取，恒为 0 → 源码的「（第 N 位）」不渲染 */
  const queuePosition = 0;
  const isGenerating = progress.status === 'generating' && !isQueued;

  const progressPercent = useMemo(() => {
    if (progress.total === 0) return 0;
    return (progress.current / progress.total) * 100;
  }, [progress.current, progress.total]);

  const hasFailedImages = useMemo(
    () => images.some((image) => image.status === 'error'),
    [images],
  );
  const failedCount = useMemo(
    () => images.filter((image) => image.status === 'error').length,
    [images],
  );

  const displayError = error || streamError;
  const normalizedError = displayError && displayError !== dismissedError ? displayError : '';

  // ── 交互（源码 retrySingleImage / regenerateImage / retryAllFailed，均无 confirm） ──
  const handleRegenerate = useCallback(
    (index: number) => {
      void retrySingleImage(index);
    },
    [retrySingleImage],
  );

  const handleRetryAllFailed = useCallback(async () => {
    if (!taskId) return;
    if (failedCount === 0) return;
    setError('');
    setIsRetrying(true);
    try {
      await retryFailedImages();
    } catch (err) {
      if (aliveRef.current) setError((err as Error).message || '重试失败');
    } finally {
      if (aliveRef.current) setIsRetrying(false);
    }
  }, [failedCount, retryFailedImages, taskId]);

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col px-5 pb-24 pt-6 sm:px-6">
      <StepBar current="generate" reachable={['input', 'outline']} />

      {/* 页头：标题 + 四分支副标题 + 两个按钮 */}
      <PageHeader
        className="mb-8"
        icon={Wand2}
        eyebrow="图文工作台"
        title="生成结果"
        description={
          isQueued ? (
            <span>
              当前已有任务正在执行，本任务排队中
              {queuePosition > 0 && <>（第 {queuePosition} 位）</>}
            </span>
          ) : isGenerating ? (
            <span>
              正在生成第 {progress.current + 1} / {progress.total} 页
            </span>
          ) : hasFailedImages ? (
            <span>{failedCount} 张图片生成失败，可点击重试</span>
          ) : (
            <span>全部 {progress.total} 张图片生成完成</span>
          )
        }
        right={
          <>
            {hasFailedImages && !isGenerating && (
              <button
                type="button"
                onClick={() => void handleRetryAllFailed()}
                disabled={isRetrying}
                className="primary-cta flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isRetrying ? (
                  <Loader />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {isRetrying ? '补全中...' : '一键补全失败图片'}
              </button>
            )}
            <button
              type="button"
              onClick={() => router.push(OUTLINE_ROUTE)}
              className="flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-[13px] text-white/80 transition hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回大纲
            </button>
          </>
        }
      />

      {/* 进度卡（源码 .card） */}
      <section className="glass-panel reveal-up rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-white/90">生成进度</span>
          <span className="text-[13px] font-semibold text-[#ff2d55]">
            {Math.round(progressPercent)}%
          </span>
        </div>
        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[#ff2d55] transition-[width] duration-500"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* 错误提示（源码 ErrorCard，dismissible） */}
        {normalizedError && (
          <div
            role="alert"
            aria-live="polite"
            className="mt-5 rounded-2xl border border-red-500/25 bg-red-500/10 p-4"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-red-600 text-[13px] font-bold leading-none text-white">
                !
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-bold text-red-100">操作失败</h3>
                <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-red-200">
                  {normalizedError}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setDismissedError(displayError);
                }}
                aria-label="关闭错误提示"
                className="shrink-0 px-1 text-[20px] leading-none text-red-200/70 transition hover:text-white"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* 图片网格（源码 .grid-cols-4：auto-fill / minmax(240px,1fr) / gap 24px） */}
        <div className="mt-10 grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(240px,1fr))]">
          {images.map((image) => (
            <div
              key={image.index}
              className="glass-panel reveal-up group flex min-h-[320px] flex-col overflow-hidden rounded-xl"
            >
              {image.url && image.status === 'done' ? (
                <div className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden">
                  <img
                    src={image.url}
                    alt={`第 ${image.index + 1} 页`}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => handleRegenerate(image.index)}
                      disabled={isRetryingStatus(image.status)}
                      className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/10 px-4 py-2 text-[13px] text-white/90 transition hover:border-[#ff2d55] hover:bg-[#ff2d55] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw className="h-4 w-4" />
                      重新生成
                    </button>
                  </div>
                </div>
              ) : image.status === 'generating' || image.status === 'retrying' ? (
                <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-2.5 border border-white/5 bg-white/[0.04]">
                  <Loader size={24} />
                  <div className="text-[13px] text-white/70">
                    {image.status === 'retrying' ? '重试中...' : '生成中...'}
                  </div>
                </div>
              ) : image.status === 'error' ? (
                <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-2.5 border border-[#FF4D4F]/20 bg-[#FF4D4F]/10">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ff4d4f] text-[24px] font-bold text-white">
                    !
                  </div>
                  <div className="text-[13px] text-white/70">生成失败</div>
                  <button
                    type="button"
                    onClick={() => handleRegenerate(image.index)}
                    disabled={isRetrying}
                    className={`${RETRY_BTN_CLASS} bg-[#ff2d55]`}
                  >
                    点击重试
                  </button>
                </div>
              ) : (
                <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-2.5 border border-white/5 bg-white/[0.04]">
                  <div className="text-[13px] text-white/70">等待中</div>
                </div>
              )}

              {/* 底部信息栏（源码 .image-footer） */}
              <div className="flex items-center justify-between border-t border-white/5 p-3">
                <span className="text-[11px] text-white/60">Page {image.index + 1}</span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] ${
                    STATUS_BADGE_CLASS[image.status] || STATUS_BADGE_CLASS.queued
                  }`}
                >
                  {getStatusText(image.status)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** 源码 .spinner：24px、2px 描边、主色、顶部透明、1s 匀速旋转 */
function Loader({ size = 16 }: { size?: number }) {
  return (
    <span
      className="animate-spin rounded-full border-2 border-t-transparent"
      style={{
        width: size,
        height: size,
        borderColor: '#ff2d55',
        borderTopColor: 'transparent',
      }}
    />
  );
}
