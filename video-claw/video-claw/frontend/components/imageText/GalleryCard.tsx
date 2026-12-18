'use client';

/**
 * 图文创作 · 历史作品卡片
 * 逐字移植自 RedInk frontend/src/components/history/GalleryCard.vue（template + script setup + style）
 *
 * 与源码一一对应的部分：
 * - 封面点击 → emit('preview', record.id)；封面内 `img` 条件为 `record.thumbnail && record.task_id`，
 *   地址 `/api/images/{task_id}/{thumbnail}`（本仓库等价于 imageTextImageUrl，无 thumbnail 参数）；
 * - 无封面 → `.cover-placeholder` 显示 `record.title.charAt(0)`；
 * - hover 浮层只有两枚按钮：「预览」（preview）与「编辑」（primary，条件 page_count > 0 且非产品文案）；
 * - 左上角状态徽章取源码 statusText 映射：草稿 / 已完成 / 生成中 / 排队中 / 部分完成 / 生成失败，
 *   配色照抄 `.status-badge.*`，缺省直接用原始 status；
 * - 底部 `.card-title` = record.title（带 title 属性），`.card-meta` = `{page_count}P · {M/D}`，
 *   行尾只有一枚删除图标按钮 → emit('delete', record)。
 * 源码没有「复制文本」「打包下载」，因此这里不提供；产品模式（我有产品）分支不在本仓库主链路内，
 * 由 HistoryStep 的列表过滤排除，卡片只实现多图模式分支。
 */

import { Trash2 } from 'lucide-react';
import { imageTextImageUrl, type ImageTextRecord } from '@/lib/imageTextApi';

/** 源码 statusText 映射 */
const STATUS_TEXT: Record<string, string> = {
  draft: '草稿',
  completed: '已完成',
  generating: '生成中',
  queued: '排队中',
  partial: '部分完成',
  error: '生成失败',
};

/** 源码 .status-badge.<status> 背景色 */
const STATUS_BADGE: Record<string, string> = {
  completed: 'bg-[#52c41a]/90',
  draft: 'bg-black/50',
  generating: 'bg-[#1890ff]/90',
  queued: 'bg-[#faad14]/90',
  partial: 'bg-[#fa8c16]/90',
  error: 'bg-[#f5222d]/90',
};

const STATUS_BADGE_FALLBACK = 'bg-black/50';

/** 源码 statusText：映射命中用中文，否则原样展示 status */
export function statusTextOf(status?: string): string {
  if (!status) return '';
  return STATUS_TEXT[status] || status;
}

/** 源码 formattedDate：`M/D` */
export function formatShortDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

interface GalleryCardProps {
  record: ImageTextRecord;
  onPreview: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (record: ImageTextRecord) => void;
}

export default function GalleryCard({ record, onPreview, onEdit, onDelete }: GalleryCardProps) {
  const title = record.title || '';
  const taskId = record.task_id || '';
  const coverSrc = record.thumbnail && taskId ? imageTextImageUrl(taskId, record.thumbnail) : '';
  const pageCount = record.page_count ?? 0;
  const status = record.status || '';
  const dateText = formatShortDate(record.updated_at);

  return (
    <article className="glass-panel group relative overflow-hidden rounded-xl transition duration-200 hover:-translate-y-1 hover:shadow-[0_20px_45px_-25px_rgba(0,0,0,0.85)]">
      {/* 封面区域：点击预览 */}
      <div
        className="relative flex min-h-[240px] w-full cursor-pointer items-center justify-center overflow-hidden"
        onClick={() => onPreview(record.id)}
      >
        {coverSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={coverSrc}
            alt="cover"
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-[400ms] group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-white/[0.04] text-[48px] text-white/85">
            <span>{title.charAt(0)}</span>
          </div>
        )}

        {/* 悬浮操作按钮 */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/40 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPreview(record.id);
            }}
            className="pointer-events-auto rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-[13px] font-medium text-white transition hover:bg-white/20"
          >
            预览
          </button>
          {pageCount > 0 ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onEdit(record.id);
              }}
              className="primary-cta pointer-events-auto rounded-lg px-4 py-2 text-[13px] font-medium"
            >
              编辑
            </button>
          ) : null}
        </div>

        {/* 状态标识 */}
        <div
          className={`absolute left-3 top-3 rounded px-2.5 py-1 text-[11px] font-semibold text-white ${
            STATUS_BADGE[status] || STATUS_BADGE_FALLBACK
          }`}
        >
          {statusTextOf(status)}
        </div>
      </div>

      {/* 底部信息 */}
      <div className="p-4">
        <div className="truncate text-[15px] font-semibold text-white" title={title}>
          {title}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-white/45">
          <span>{pageCount}P</span>
          <span>·</span>
          <span>{dateText}</span>

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDelete(record);
            }}
            aria-label="删除"
            title="删除"
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-white/40 transition hover:bg-[#f5222d]/15 hover:text-[#ff7875]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
