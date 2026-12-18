'use client';

/**
 * 图文创作 · 历史作品「完整大纲」模态
 * 逐字移植自 RedInk frontend/src/components/history/OutlineModal.vue（template + script setup）
 *
 * 与源码一一对应的部分：
 * - 遮罩点击关闭、内容区阻止冒泡；
 * - 头部只有标题「完整大纲」与右上角「×」；
 * - 每页卡片头部依次为：页码标识 `P{idx+1}`、页面类型徽章（cover→封面 / content→内容 / summary→总结，
 *   兜底「内容」，同源码 getPageTypeName）、字数 `{page.content.length} 字`；
 * - 卡片正文用源码的 white-space: pre-wrap + word-break: break-word 保留换行；
 * - 纯只读，源码没有编辑入口、没有页脚、没有「共 N 页」按钮，这里也一律不加。
 */

import { X } from 'lucide-react';
import type { OutlinePage } from '@/lib/imageTextApi';

/** 源码 getPageTypeName 的类型中文名映射 */
const PAGE_TYPE_NAMES: Record<string, string> = {
  cover: '封面',
  content: '内容',
  summary: '总结',
};

function getPageTypeName(type: string): string {
  return PAGE_TYPE_NAMES[type] || '内容';
}

/** 源码按 page.type 加 class 区分徽章配色，这里换成玻璃拟态色板 */
const PAGE_TYPE_BADGE: Record<string, string> = {
  cover: 'border-[#ff2d55]/40 bg-[#ff2d55]/15 text-[#ff6b8a]',
  content: 'border-white/12 bg-white/[0.06] text-white/55',
  summary: 'border-sky-400/35 bg-sky-400/15 text-sky-300',
};

const PAGE_TYPE_FALLBACK = PAGE_TYPE_BADGE.content;

interface OutlineModalProps {
  pages: OutlinePage[] | null;
  onClose: () => void;
}

export default function OutlineModal({ pages, onClose }: OutlineModalProps) {
  if (!pages) return null;

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="glass-panel reveal-up flex max-h-[85vh] w-full max-w-[900px] flex-col overflow-hidden rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="glass-bar flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <h3 className="text-[15px] font-semibold text-white">完整大纲</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/55 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {pages.map((page, idx) => (
            <div
              key={`${page.index ?? idx}`}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] font-semibold text-white/70">
                  P{idx + 1}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${
                    PAGE_TYPE_BADGE[page.type] || PAGE_TYPE_FALLBACK
                  }`}
                >
                  {getPageTypeName(page.type)}
                </span>
                <span className="text-[11px] text-white/40">{(page.content || '').length} 字</span>
              </div>
              <div className="mt-3 whitespace-pre-wrap break-words text-[13px] leading-[1.8] text-white/75">
                {page.content}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
