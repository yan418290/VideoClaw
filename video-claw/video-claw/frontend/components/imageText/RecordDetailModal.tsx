'use client';

/**
 * 图文创作 · 历史作品图片画廊模态（完整作品：标题 / 正文 / 标签 / 图片）
 * 逐字移植自 RedInk frontend/src/components/history/ImageGalleryModal.vue（template + script setup + style）
 *
 * 与源码一一对应的部分：
 * - 遮罩 `.modal-fullscreen` 点击关闭，`.modal-body`（max-width 1000px / height 90vh）阻止冒泡；
 * - 头部：`record.title`（超过 80 字折叠两行 + 「展开 / 收起」）、`.modal-meta` 为
 *   `{record.outline.pages.length} 张图片 · {M/D}` 与「查看大纲」（title=查看完整大纲），
 *   右侧 `.header-actions` 只有「打包下载」与「×」；
 * - 滚动区「生成内容」：标题卡（推荐 / 备选N + 点击复制）、文案卡（点击复制 + 按换行分段）、
 *   标签卡（复制全部 + 每个标签一枚无文案的复制按钮，# 前缀补齐），三者皆空时「📝 暂无生成内容」；
 * - 复制行为与源码一致：只写剪贴板并打日志，不做「已复制」文案反馈；
 * - 图片网格 `repeat(auto-fill, minmax(200px, 1fr))`：有图 → 图上浮层「重新生成 / 重绘中...」，
 *   无图 → `.placeholder` 文案 `Waiting...`；`.img-footer` 为 `Page N` + 有图时的「下载」。
 * 组件是纯展示层（同源码），重新生成、下载、大纲开关的状态与逻辑都由 HistoryStep 持有。
 *
 * 数据适配：RedInk 的记录形如 `images: { task_id, generated: string[] }`，VideoClaw 后端
 * `_record_to_list_item` 把它摊平成 `images: [{index, filename}]`、`task_id` 提到顶层，
 * 因此这里按 index 还原成位置数组（缺失位保留空串，才能渲染源码的 Waiting... 占位）。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, FileText, RefreshCw } from 'lucide-react';
import { formatShortDate } from './GalleryCard';
import { imageTextImageUrl, type ImageTextRecord } from '@/lib/imageTextApi';

/** 源码 record.outline.pages */
function pagesOf(record: ImageTextRecord): Array<{ type?: string; content?: string }> {
  return (record.outline?.pages || record.pages || []) as Array<{ type?: string; content?: string }>;
}

/** 源码 record.images.task_id（VideoClaw 顶层 task_id，兜底记录 ID，同后端 _record_to_list_item） */
function taskIdOf(record: ImageTextRecord): string {
  return record.task_id || record.id || '';
}

/** 源码 record.images.generated：把摊平的 [{index, filename}] 还原成按页码对齐的位置数组 */
function generatedOf(record: ImageTextRecord): string[] {
  const raw = record.images as unknown;
  const byIndex = new Map<number, string>();
  let listed = 0;
  if (Array.isArray(raw)) {
    raw.forEach((item, position) => {
      const name = typeof item === 'string' ? item : (item as { filename?: string })?.filename;
      if (!name) return;
      const idx = typeof item === 'string' ? position : Number((item as { index?: number | string }).index);
      byIndex.set(Number.isNaN(idx) ? position : idx, String(name));
    });
    listed = raw.length;
  } else if (raw && Array.isArray((raw as { generated?: unknown[] }).generated)) {
    (raw as { generated: Array<string | null> }).generated.forEach((name, index) => {
      if (name) byIndex.set(index, String(name));
    });
    listed = (raw as { generated: unknown[] }).generated.length;
  }
  let highest = listed;
  byIndex.forEach((_name, index) => {
    highest = Math.max(highest, index + 1);
  });
  const length = Math.max(pagesOf(record).length, Number(record.page_count) || 0, highest);
  return Array.from({ length }, (_, index) => byIndex.get(index) || '');
}

/** 源码 record.content（后端同时平铺了 titles / copywriting / tags，做兜底） */
function contentOf(record: ImageTextRecord) {
  return {
    titles: record.content?.titles ?? record.titles ?? [],
    copywriting: record.content?.copywriting ?? record.copywriting ?? '',
    tags: record.content?.tags ?? record.tags ?? [],
  };
}

interface RecordDetailModalProps {
  record: ImageTextRecord | null;
  /** 源码 regeneratingImages: Set<number>，由父级维护 */
  regeneratingImages: Set<number>;
  onClose: () => void;
  onShowOutline: () => void;
  onDownloadAll: () => void;
  onDownload: (filename: string, index: number) => void;
  onRegenerate: (index: number) => void;
}

export default function RecordDetailModal({
  record,
  regeneratingImages,
  onClose,
  onShowOutline,
  onDownloadAll,
  onDownload,
  onRegenerate,
}: RecordDetailModalProps) {
  const [titleExpanded, setTitleExpanded] = useState(false);

  const pages = useMemo(() => (record ? pagesOf(record) : []), [record]);
  const generated = useMemo(() => (record ? generatedOf(record) : []), [record]);
  const content = useMemo(() => (record ? contentOf(record) : { titles: [], copywriting: '', tags: [] }), [record]);
  const taskId = record ? taskIdOf(record) : '';
  const title = record?.title || '';
  const dateText = formatShortDate(record?.updated_at);

  /** 源码 formattedCopywriting：按换行分段并丢掉空行 */
  const paragraphs = useMemo(
    () => (content.copywriting ? content.copywriting.split('\n').filter((line) => line.trim()) : []),
    [content.copywriting],
  );

  /**
   * 源码在重新生成成功后给该图的 src 追加 ?t=时间戳来绕过缓存，
   * 这里改成监听 regeneratingImages 里某下标从「重绘中」变为完成，再给它打上时间戳。
   */
  const [stamps, setStamps] = useState<Record<number, number>>({});
  const pendingRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    const finished: number[] = [];
    pendingRef.current.forEach((index) => {
      if (!regeneratingImages.has(index)) finished.push(index);
    });
    pendingRef.current = new Set(regeneratingImages);
    if (finished.length === 0) return;
    setStamps((previous) => {
      const next = { ...previous };
      const now = Date.now();
      finished.forEach((index) => {
        next[index] = now;
      });
      return next;
    });
  }, [regeneratingImages]);

  /** 源码 copyToClipboard：写入剪贴板，仅打印日志，无 UI 反馈 */
  const copyToClipboard = (text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => console.log('Copied to clipboard'))
      .catch((err) => console.error('Failed to copy: ', err));
  };

  if (!record) return null;

  const collapseTitle = title.length > 80 && !titleExpanded;
  const hasContent = content.titles.length > 0 || !!content.copywriting || content.tags.length > 0;
  const imageSrc = (filename: string, index: number) => {
    const url = imageTextImageUrl(taskId, filename);
    const stamp = stamps[index];
    return stamp ? `${url}?t=${stamp}` : url;
  };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="glass-panel reveal-up flex h-[90vh] w-full max-w-[1000px] flex-col overflow-hidden rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex shrink-0 items-start gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-start gap-3">
              <h3
                className={`flex-1 text-[18px] font-semibold leading-[1.4] break-words text-white ${
                  collapseTitle ? 'line-clamp-2' : ''
                }`}
              >
                {title}
              </h3>
              {title.length > 80 ? (
                <button
                  type="button"
                  onClick={() => setTitleExpanded((value) => !value)}
                  className="shrink-0 rounded border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] text-white/60 transition hover:bg-white/12 hover:text-white"
                >
                  {titleExpanded ? '收起' : '展开'}
                </button>
              ) : null}
            </div>
            <div className="mt-2 flex items-center gap-3 text-[11px] text-white/45">
              <span>
                {pages.length} 张图片 · {dateText}
              </span>
              <button
                type="button"
                onClick={onShowOutline}
                title="查看完整大纲"
                className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] text-white/65 transition hover:border-[#ff2d55]/60 hover:bg-[#ff2d55]/15 hover:text-white"
              >
                <FileText className="h-3.5 w-3.5" />
                查看大纲
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={onDownloadAll}
              className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.06] px-4 py-2 text-[13px] text-white/75 transition hover:bg-white/12 hover:text-white"
            >
              <Download className="h-4 w-4" />
              打包下载
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="text-[24px] leading-none text-white/45 transition hover:text-white"
            >
              ×
            </button>
          </div>
        </div>

        {/* 滚动内容 */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* 生成内容 */}
          <div className="p-5">
            <div className="mb-3">
              <h4 className="text-[15px] font-semibold text-white/85">生成内容</h4>
            </div>

            {content.titles.length > 0 ? (
              <div className="mb-4 rounded-lg border border-white/10 bg-white/[0.03] p-4">
                <h5 className="mb-3 border-b border-white/10 pb-2 text-[13px] font-semibold text-white/55">标题</h5>
                <div className="space-y-2">
                  {content.titles.map((text, index) => (
                    <div key={index} className="flex items-start gap-2">
                      <span className="mt-0.5 shrink-0 rounded bg-[#ff2d55]/15 px-2 py-0.5 text-[11px] font-semibold text-[#ff6b8a]">
                        {index === 0 ? '推荐' : `备选${index}`}
                      </span>
                      <span className="flex-1 text-[13px] leading-[1.7] text-white/80">{text}</span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(text)}
                        title="复制标题"
                        className="flex shrink-0 items-center gap-1 rounded bg-white/[0.06] px-2 py-1 text-[11px] text-white/55 transition hover:bg-[#ff2d55] hover:text-white"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        点击复制
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {content.copywriting ? (
              <div className="mb-4 rounded-lg border border-white/10 bg-white/[0.03] p-4">
                <div className="mb-3 flex items-center justify-between gap-3 border-b border-white/10 pb-2">
                  <h5 className="text-[13px] font-semibold text-white/55">文案</h5>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(content.copywriting)}
                    title="复制文案"
                    className="flex shrink-0 items-center gap-1 rounded bg-white/[0.06] px-2 py-1 text-[11px] text-white/55 transition hover:bg-[#ff2d55] hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    点击复制
                  </button>
                </div>
                <div className="space-y-2 text-[13px] leading-[1.8] whitespace-pre-wrap break-words text-white/80">
                  {paragraphs.map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                </div>
              </div>
            ) : null}

            {content.tags.length > 0 ? (
              <div className="mb-4 rounded-lg border border-white/10 bg-white/[0.03] p-4">
                <div className="mb-3 flex items-center justify-between gap-3 border-b border-white/10 pb-2">
                  <h5 className="text-[13px] font-semibold text-white/55">标签</h5>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        content.tags.map((tag) => (tag.startsWith('#') ? tag : `#${tag}`)).join(' '),
                      )
                    }
                    title="复制所有标签"
                    className="flex shrink-0 items-center gap-1 rounded bg-white/[0.06] px-2 py-1 text-[11px] text-white/55 transition hover:bg-[#ff2d55] hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制全部
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {content.tags.map((tag, index) => (
                    <div key={index} className="flex items-center">
                      <span className="rounded-l bg-[#ff2d55]/12 px-2.5 py-1 text-[11px] text-[#ff8aa1]">
                        {tag.startsWith('#') ? tag : `#${tag}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(tag.startsWith('#') ? tag : `#${tag}`)}
                        title="复制标签"
                        className="rounded-r bg-white/[0.06] px-1.5 py-1 text-white/50 transition hover:bg-[#ff2d55] hover:text-white"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {!hasContent ? (
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <div className="text-[28px] leading-none">📝</div>
                <p className="text-[13px] text-white/45">暂无生成内容</p>
              </div>
            ) : null}
          </div>

          {/* 图片网格 */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5 p-5">
            {generated.map((image, index) => (
              <div key={index}>
                {image ? (
                  <div className="group relative flex min-h-[240px] items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-white/[0.04]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageSrc(image, index)}
                      loading="lazy"
                      decoding="async"
                      className={`h-full w-full object-cover transition ${
                        regeneratingImages.has(index) ? 'opacity-40' : ''
                      }`}
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onRegenerate(index)}
                        disabled={regeneratingImages.has(index)}
                        className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-[13px] text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${regeneratingImages.has(index) ? 'animate-spin' : ''}`}
                        />
                        {regeneratingImages.has(index) ? '重绘中...' : '重新生成'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-[240px] items-center justify-center rounded-lg border border-dashed border-white/12 bg-white/[0.02] text-[13px] text-white/35">
                    Waiting...
                  </div>
                )}

                <div className="mt-2 flex items-center justify-between text-[11px] text-white/45">
                  <span>Page {index + 1}</span>
                  {image ? (
                    <span
                      className="cursor-pointer text-white/55 transition hover:text-[#ff6b8a]"
                      onClick={() => onDownload(image, index)}
                    >
                      下载
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
