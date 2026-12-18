'use client';

/**
 * 图文创作 · 第 2 步「编辑大纲」（1:1 移植自 RedInk views/OutlineView.vue）
 *
 * 与源码保持一致的部分：双列卡片、拖拽排序、P{N} 页码、只读类型徽章、
 * 「在此输入文案...」占位、{n} 字计数、末尾虚线「添加页面」卡、
 * 300ms 防抖自动保存 + 「保存中...／已保存」指示、只有「上一步」「开始生成图片」两个按钮。
 *
 * 必要的适配（源码没有 / 结构不同）：
 * - VideoClaw 是分路由页面，Provider 从 localStorage 恢复，因此保留挂载守卫空状态；
 * - 保留页数一致性提示条（历史强需求）；
 * - 源码用全局 taskQueue 排队，这里直接把 SSE 交给 Provider 跑，无排队态。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import PageHeader from '@/components/ui/PageHeader';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  GripVertical,
  ImageIcon,
  Loader2,
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import StepBar from './StepBar';
import { useImageText } from './ImageTextProvider';
import { updateImageTextRecord } from '@/lib/imageTextApi';

/** 自动保存防抖时长（RedInk：300ms） */
const AUTO_SAVE_DELAY = 300;
/** 出图步骤路由 */
const GENERATE_ROUTE = '/pipelines/image-text/generate';

/** 页面类型 → 名称与徽章配色（RedInk getPageTypeName：cover/content/summary） */
const PAGE_TYPE_META: Record<string, { label: string; badge: string }> = {
  cover: { label: '封面', badge: 'border-[#ff2d55]/35 bg-[#ff2d55]/15 text-[#ff6b8a]' },
  summary: { label: '总结', badge: 'border-sky-400/35 bg-sky-400/15 text-sky-300' },
  content: { label: '内容', badge: 'border-white/12 bg-white/[0.06] text-white/55' },
};

function metaOf(type?: string) {
  return PAGE_TYPE_META[type || ''] || PAGE_TYPE_META.content;
}

export default function OutlineStep() {
  const router = useRouter();
  const {
    topic,
    outline,
    pages,
    recordId,
    outlineStatus,
    requestedPageCount,
    outlineWarning,
    updatePage,
    addPage,
    deletePage,
    movePage,
    markSaved,
    hasUnsavedChanges,
    runGeneration,
  } = useImageText();

  const [mounted, setMounted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [inlineError, setInlineError] = useState('');

  const aliveRef = useRef(true);
  const saveTimerRef = useRef<number | null>(null);
  // 拖拽排序（RedInk：draggedIndex / dragOverIndex）
  const draggedIndexRef = useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    setMounted(true);
    return () => {
      aliveRef.current = false;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const dirty = hasUnsavedChanges();
  const countMismatch =
    requestedPageCount != null && pages.length > 0 && pages.length !== requestedPageCount;

  /** 自动保存大纲到历史作品（RedInk：autoSaveOutline） */
  const autoSaveOutline = useCallback(async (): Promise<boolean> => {
    if (!recordId) return false;
    if (!pages.length) return false;
    try {
      setIsSaving(true);
      await updateImageTextRecord(recordId, {
        title: topic,
        outline: { raw: outline.raw, pages },
        status: 'draft',
      });
      markSaved();
      setInlineError('');
      return true;
    } catch (err) {
      const message = (err as Error).message || '自动保存失败';
      setInlineError(message);
      return false;
    } finally {
      if (aliveRef.current) setIsSaving(false);
    }
  }, [markSaved, outline.raw, pages, recordId, topic]);

  // 内容变化后 300ms 防抖自动保存
  useEffect(() => {
    if (!recordId || !dirty) return undefined;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void autoSaveOutline();
    }, AUTO_SAVE_DELAY);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [autoSaveOutline, dirty, outline.raw, pages, recordId]);

  /** 开始生成图片（RedInk：startGeneration） */
  const startGeneration = useCallback(async () => {
    if (!pages.length) return;
    setStarting(true);
    try {
      // 有待保存的内容先强制保存
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        await autoSaveOutline();
      }
      if (recordId && hasUnsavedChanges()) await autoSaveOutline();
      // 源码在此 enqueue 全局队列；本实现直接把 SSE 交给 Provider 跑
      void runGeneration();
      router.push(GENERATE_ROUTE);
    } finally {
      if (aliveRef.current) setStarting(false);
    }
  }, [autoSaveOutline, hasUnsavedChanges, pages.length, recordId, router, runGeneration]);

  // ── 拖拽排序（RedInk：onDragStart / onDragOver / onDrop）─────────────────
  const onDragStart = useCallback((event: React.DragEvent, index: number) => {
    draggedIndexRef.current = index;
    setDraggingIndex(index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDragOver = useCallback((index: number) => {
    if (draggedIndexRef.current === index) return;
    setDragOverIndex(index);
  }, []);

  const onDragLeave = useCallback((index: number) => {
    setDragOverIndex((prev) => (prev === index ? null : prev));
  }, []);

  const onDrop = useCallback(
    (index: number) => {
      const from = draggedIndexRef.current;
      setDragOverIndex(null);
      setDraggingIndex(null);
      draggedIndexRef.current = null;
      if (from !== null && from !== index) movePage(from, index);
    },
    [movePage],
  );

  const onDragEnd = useCallback(() => {
    draggedIndexRef.current = null;
    setDragOverIndex(null);
    setDraggingIndex(null);
  }, []);

  const handleDelete = useCallback(
    (index: number) => {
      if (window.confirm('确定要删除这一页吗？')) deletePage(index);
    },
    [deletePage],
  );

  // 末尾虚线卡：新增一页并滚动到底部
  const handleAddPage = useCallback(() => {
    addPage('content', '');
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    });
  }, [addPage]);

  const totalWords = useMemo(
    () => pages.reduce((sum, page) => sum + (page.content?.length ?? 0), 0),
    [pages],
  );

  const generating = outlineStatus === 'generating';
  const empty = !generating && mounted && pages.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pb-24 pt-6 sm:px-6">
      <StepBar current="outline" reachable={['input']} />

      {generating && (
        <div className="glass-panel reveal-up flex flex-col items-center justify-center gap-3 rounded-2xl px-6 py-20 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#ff2d55]" />
          <p className="text-[13px] text-white/60">正在生成大纲，请稍候</p>
        </div>
      )}

      {empty && (
        <div className="glass-panel reveal-up flex flex-col items-center justify-center gap-4 rounded-2xl px-6 py-20 text-center">
          <ImageIcon className="h-7 w-7 text-white/25" />
          <p className="text-[13px] text-white/55">暂无大纲内容</p>
          <button
            type="button"
            onClick={() => router.back()}
            className="flex h-9 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-4 text-[13px] text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            上一步
          </button>
        </div>
      )}

      {!generating && !empty && (
        <>
          {/* 标题 + 两个按钮（RedInk 只有「上一步」「开始生成图片」） */}
          <PageHeader
            className="mb-8"
            icon={Pencil}
            eyebrow="图文工作台"
            title="编辑大纲"
            description={
              <>
                <span>调整页面顺序，修改文案，打造完美内容</span>
                <span
                  className={`ml-2 inline-flex items-center gap-1 text-[11px] ${
                    isSaving ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      保存中...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      已保存
                    </>
                  )}
                </span>
              </>
            }
            right={
              <>
                <button
                  type="button"
                  onClick={() => router.back()}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-[13px] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
                >
                  上一步
                </button>
                <button
                  type="button"
                  onClick={() => void startGeneration()}
                  disabled={starting}
                  className="primary-cta flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {starting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5" />
                  )}
                  开始生成图片
                </button>
              </>
            }
          />

          {/* 页数一致性提示条 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {outlineWarning ? (
              <div className="flex flex-1 items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-[11px] text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="whitespace-pre-wrap break-words">{outlineWarning}</span>
              </div>
            ) : countMismatch ? (
              <div className="flex flex-1 items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[11px] text-red-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  大纲页数（{pages.length} 页）与所选 {requestedPageCount} 页不一致，请检查内容或返回上一步重新生成大纲
                </span>
              </div>
            ) : (
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-2.5 text-[11px] text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  大纲共 {pages.length} 页 / {totalWords} 字
                </span>
              </div>
            )}
          </div>

          {inlineError && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-[11px] text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="whitespace-pre-wrap break-words">{inlineError}</span>
            </div>
          )}

          {/* 分页卡片：双列 + 拖拽排序 */}
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {pages.map((page, index) => {
              const meta = metaOf(page.type);
              const over = dragOverIndex === index;
              const dragging = draggingIndex === index;
              return (
                <div
                  key={`${page.index}-${index}`}
                  draggable
                  onDragStart={(event) => onDragStart(event, index)}
                  onDragOver={(event) => {
                    event.preventDefault();
                    onDragOver(index);
                  }}
                  onDragLeave={() => onDragLeave(index)}
                  onDrop={(event) => {
                    event.preventDefault();
                    onDrop(index);
                  }}
                  onDragEnd={onDragEnd}
                  className={`relative rounded-2xl border p-4 transition-[border-color,background-color,opacity,transform] ${
                    metaOf(page.type).badge
                  } ${
                    over
                      ? 'border-[#ff2d55]/50 bg-[#ff2d55]/[0.08]'
                      : 'border-white/10 bg-white/[0.03]'
                  } ${dragging ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-[11px] font-semibold text-white/60">P{index + 1}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-4 ${meta.badge}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className="cursor-grab text-white/30 active:cursor-grabbing"
                        title="拖拽排序"
                      >
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDelete(index)}
                        title="删除此页"
                        aria-label={`删除第 ${index + 1} 页`}
                        className="rounded-full border border-white/10 bg-white/[0.05] p-1 text-white/40 transition hover:border-red-400/40 hover:bg-red-500/15 hover:text-red-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    value={page.content ?? ''}
                    onChange={(event) => updatePage(page.index, event.target.value)}
                    rows={5}
                    placeholder="在此输入文案..."
                    className="glass-field mt-3 w-full resize-none px-3 py-2 text-[13px] leading-relaxed text-white/80 placeholder:text-white/25 focus:outline-none"
                  />

                  <div className="mt-2 text-right text-[11px] text-white/30">
                    {(page.content?.length ?? 0)} 字
                  </div>
                </div>
              );
            })}

            {/* 末尾虚线「添加页面」卡 */}
            <button
              type="button"
              onClick={handleAddPage}
              className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] text-white/40 transition hover:border-[#ff2d55]/40 hover:bg-[#ff2d55]/[0.06] hover:text-white/70"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15">
                <Plus className="h-4 w-4" />
              </span>
              <span className="text-[13px]">添加页面</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
