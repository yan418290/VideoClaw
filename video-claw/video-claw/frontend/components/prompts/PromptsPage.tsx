'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Check, Copy, Loader2, Search, Sparkles, X } from 'lucide-react';
import BrandHeader from '@/components/BrandHeader';

type PromptItem = {
  id: number;
  title: string;
  group: string;
  sub: string;
  content: string;
};

type PromptSubcategory = { name: string; count: number };
type PromptGroup = { name: string; count: number; subcategories: PromptSubcategory[] };

type PromptData = {
  total: number;
  groups: PromptGroup[];
  items: PromptItem[];
};

const ALL = '全部';
const PAGE_SIZE = 24;

const GROUP_STYLE: Record<string, string> = {
  题材宇宙: 'bg-[rgba(167,139,250,0.14)] text-[#c4b5fd] ring-[rgba(167,139,250,0.3)]',
  内容类型: 'bg-[rgba(96,165,250,0.14)] text-[#93c5fd] ring-[rgba(96,165,250,0.3)]',
  视觉气质: 'bg-[rgba(74,222,128,0.14)] text-[#8df0b7] ring-[rgba(74,222,128,0.3)]',
};

function groupClass(group: string) {
  return GROUP_STYLE[group] || 'bg-white/[0.06] text-white/50 ring-white/[0.1]';
}

export default function PromptsPage() {
  const [data, setData] = useState<PromptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState(ALL);
  const [sub, setSub] = useState(ALL);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [toast, setToast] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [active, setActive] = useState<PromptItem | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/video-prompts.json')
      .then(response => {
        if (!response.ok) throw new Error(`加载提示词失败（${response.status}）`);
        return response.json() as Promise<PromptData>;
      })
      .then(payload => {
        if (!cancelled) setData(payload);
      })
      .catch(err => {
        if (!cancelled) setError(err?.message || '加载提示词失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActive(null);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active]);

  const currentGroup = useMemo(() => data?.groups.find(item => item.name === group) || null, [data, group]);

  useEffect(() => {
    setSub(ALL);
    setVisibleCount(PAGE_SIZE);
  }, [group]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [sub, query]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const keyword = query.trim().toLowerCase();
    return data.items.filter(item => {
      if (group !== ALL && item.group !== group) return false;
      if (sub !== ALL && item.sub !== sub) return false;
      if (!keyword) return true;
      return (
        item.title.toLowerCase().includes(keyword) ||
        item.content.toLowerCase().includes(keyword) ||
        item.sub.toLowerCase().includes(keyword)
      );
    });
  }, [data, group, sub, query]);

  const visible = filtered.slice(0, visibleCount);

  const copyText = useCallback(
    async (item: PromptItem) => {
      try {
        await navigator.clipboard.writeText(item.content);
        setCopiedId(item.id);
        setToast('提示词已复制');
        if (copyTimer.current) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopiedId(null), 1800);
      } catch {
        window.prompt('复制提示词', item.content);
      }
    },
    [],
  );

  const totalPrompts = data?.total || 0;

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <BrandHeader />

      <div className="w-full max-w-5xl px-5 pb-14 pt-6 sm:px-8 sm:pt-8">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGroup(ALL)}
            className={clsx(
              'flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[13px] font-medium transition',
              group === ALL
                ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
            )}
          >
            全部
            <span
              className={clsx(
                'rounded-full px-1.5 text-[11px]',
                group === ALL ? 'bg-[rgba(255,45,85,0.25)] text-[#ff9aa8]' : 'bg-white/[0.07] text-white/40',
              )}
            >
              {totalPrompts}
            </span>
          </button>

          {data?.groups.map(item => {
            const activeGroup = group === item.name;
            return (
              <button
                key={item.name}
                type="button"
                onClick={() => setGroup(item.name)}
                className={clsx(
                  'flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[13px] font-medium transition',
                  activeGroup
                    ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                    : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
                )}
              >
                {item.name}
                <span
                  className={clsx(
                    'rounded-full px-1.5 text-[11px]',
                    activeGroup ? 'bg-[rgba(255,45,85,0.25)] text-[#ff9aa8]' : 'bg-white/[0.07] text-white/40',
                  )}
                >
                  {item.count}
                </span>
              </button>
            );
          })}

          <div className="relative ml-auto w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索标题、分类或提示词内容"
              className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-2 pl-9 pr-9 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清空搜索"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-white/40 transition hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {currentGroup && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-dashed border-white/[0.12] pt-3">
            <span className="text-[11px] font-medium tracking-wide text-white/40">细分类目</span>
            <button
              type="button"
              onClick={() => setSub(ALL)}
              className={clsx(
                'rounded-lg px-2.5 py-1 text-[12px] font-medium transition',
                sub === ALL
                  ? 'bg-[rgba(255,45,85,0.14)] text-[#ff9aa8] ring-1 ring-inset ring-[rgba(255,45,85,0.4)]'
                  : 'bg-white/[0.04] text-white/50 hover:bg-white/[0.08] hover:text-white',
              )}
            >
              全部
            </button>
            {currentGroup.subcategories.map(item => (
              <button
                key={item.name}
                type="button"
                onClick={() => setSub(item.name)}
                className={clsx(
                  'rounded-lg px-2.5 py-1 text-[12px] font-medium transition',
                  sub === item.name
                    ? 'bg-[rgba(255,45,85,0.14)] text-[#ff9aa8] ring-1 ring-inset ring-[rgba(255,45,85,0.4)]'
                    : 'bg-white/[0.04] text-white/50 hover:bg-white/[0.08] hover:text-white',
                )}
              >
                {item.name}
                <span className={clsx('ml-1.5 text-[11px]', sub === item.name ? 'text-[#ff9aa8]' : 'text-white/30')}>
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="mt-8">
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : error ? (
            <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              <span>{error}</span>
              <button type="button" onClick={() => window.location.reload()} className="text-[#ff8b9c] hover:underline">
                重新加载
              </button>
            </div>
          ) : visible.length ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {visible.map(item => {
                  const copied = copiedId === item.id;
                  return (
                    <article
                      key={item.id}
                      className="hover-lift group flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 transition hover:border-[rgba(255,45,85,0.3)] hover:bg-white/[0.06]"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={clsx(
                            'rounded-lg px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
                            groupClass(item.group),
                          )}
                        >
                          {item.group}
                        </span>
                        <span className="truncate text-[11px] text-white/30">{item.sub}</span>
                        <span className="ml-auto shrink-0 text-[11px] font-medium text-white/30">#{item.id}</span>
                      </div>

                      <button type="button" onClick={() => setActive(item)} className="mt-2 text-left">
                        <h3 className="line-clamp-2 text-[14px] font-semibold leading-relaxed text-white/85 group-hover:text-[#ff9aa8]">
                          {item.title}
                        </h3>
                      </button>

                      <p className="mt-2 line-clamp-4 whitespace-pre-line text-[12px] leading-relaxed text-white/45">
                        {item.content}
                      </p>

                      <div className="mt-auto flex items-center gap-2 pt-4">
                        <button
                          type="button"
                          onClick={() => copyText(item)}
                          className={clsx(
                            'flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] font-medium transition',
                            copied
                              ? 'border-[rgba(74,222,128,0.4)] bg-[rgba(74,222,128,0.14)] text-[#8df0b7]'
                              : 'border-white/10 text-white/55 hover:bg-white/[0.08] hover:text-white',
                          )}
                        >
                          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copied ? '已复制' : '复制提示词'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActive(item)}
                          className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[12px] font-medium text-white/55 transition hover:bg-white/[0.08] hover:text-white"
                        >
                          查看全文
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              <div className="mt-8 flex flex-col items-center gap-2">
                <span className="text-[12px] text-white/35">
                  已展示 {visible.length} / {filtered.length} 条
                </span>
                {visible.length < filtered.length && (
                  <button
                    type="button"
                    onClick={() => setVisibleCount(count => count + PAGE_SIZE)}
                    className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-[13px] font-medium text-white/60 transition hover:bg-white/[0.09] hover:text-white"
                  >
                    加载更多
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              <Sparkles className="h-8 w-8 text-white/25" />
              没有找到匹配的提示词，换个关键词试试
            </div>
          )}
        </div>
      </div>

      {active && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 py-8"
          onClick={() => setActive(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={active.title}
            className="glass-panel flex max-h-[86vh] w-full max-w-3xl flex-col rounded-[26px] shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start gap-3 border-b border-white/[0.08] px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={clsx(
                      'rounded-lg px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
                      groupClass(active.group),
                    )}
                  >
                    {active.group}
                  </span>
                  <span className="text-[11px] text-white/40">{active.sub}</span>
                  <span className="text-[11px] text-white/30">#{active.id}</span>
                </div>
                <h3 className="mt-2 text-[15px] font-semibold text-white/90">{active.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setActive(null)}
                aria-label="关闭"
                className="rounded-lg p-1.5 text-white/40 transition hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-white/70">
                {active.content}
              </pre>
            </div>

            <div className="flex justify-end gap-2 border-t border-white/[0.08] px-5 py-3">
              <button
                type="button"
                onClick={() => setActive(null)}
                className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-[13px] text-white/60 transition hover:bg-white/[0.09] hover:text-white"
              >
                关闭
              </button>
              <button
                type="button"
                onClick={() => copyText(active)}
                className="primary-cta flex items-center gap-1.5 rounded-xl px-4 py-2 text-[14px] font-medium"
              >
                {copiedId === active.id ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiedId === active.id ? '已复制' : '复制提示词'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-xl border border-white/10 bg-[#1a1522]/90 px-4 py-2 text-[13px] text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
