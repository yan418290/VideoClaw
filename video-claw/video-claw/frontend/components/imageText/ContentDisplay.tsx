'use client';

/**
 * 图文创作 · 成品页文案区（1:1 移植 RedInk frontend/src/components/result/ContentDisplay.vue）
 *
 * 四态结构（idle 生成按钮 · generating 加载 · error 错误 · done 结果）、三段卡片
 * （标题 / 文案 / 标签）、「大纲要点」大纲提炼、2 秒复制反馈、saveContentToHistory 落库
 * 全部照抄源码，ContentDisplay 在源码中不带任何 props，这里同样无 props。
 *
 * 有意差异（本项目接口限制）：
 * - 生成走 generateImageTextContent（POST /api/image-text/content），与源码同端点、同参数语义；
 * - 源码的「图生图文」分支（generateImageToContent）在本项目后端不存在，退化为用主题调用同一个 /content。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, FileText, Loader2, Plus, RefreshCw, Tag, Type } from 'lucide-react';
import { useImageText, type ContentState } from './ImageTextProvider';
import {
  generateImageTextContent,
  updateImageTextRecord,
  type ContentResult,
} from '@/lib/imageTextApi';

/** RedInk：复制反馈 2 秒后复位 */
const COPY_RESET_DELAY = 2000;

interface ContentSnapshot {
  titles: string[];
  copywriting: string;
  tags: string[];
}

/** RedInk copyToClipboard：navigator.clipboard 不可用时退回隐藏 textarea + execCommand */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
      return true;
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }
}

/** RedInk：跳过页面类型标记（如 [封面]）与「配图建议」，压缩空白后作为标题行 */
function extractTitleLines(lines: string[]): string[] {
  const picked: string[] = [];
  for (const line of lines) {
    if (/^\[.*\]$/.test(line)) continue;
    if (line.includes('配图建议')) continue;
    const cleaned = line.replace(/[\s\u00A0]+/g, ' ').trim();
    if (cleaned) picked.push(cleaned);
  }
  return picked;
}

const COPY_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white/60 transition hover:border-[#ff2d55]/35 hover:text-[#ff5c7c]';
const CARD_CLASS = 'rounded-2xl border border-white/10 bg-white/[0.03] p-4';
const CARD_TITLE_CLASS = 'flex items-center gap-1.5 text-[13px] font-semibold text-white/85';
const EMPTY_ITEM_CLASS =
  'rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-[11px] text-white/35';
const SECONDARY_BUTTON_CLASS =
  'inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-[13px] text-white/75 transition hover:border-[#ff2d55]/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-45';

export default function ContentDisplay() {
  const {
    content,
    recordId,
    topic,
    outline,
    platform,
    userImages,
    startContentGeneration,
    setContent,
    setContentError,
  } = useImageText();

  const [loading, setLoading] = useState(false);
  const [copiedTitles, setCopiedTitles] = useState(false);
  const [copiedCopywriting, setCopiedCopywriting] = useState(false);
  const [copiedTags, setCopiedTags] = useState(false);
  const [copiedTitleIndex, setCopiedTitleIndex] = useState<number | null>(null);
  const [copiedTagIndex, setCopiedTagIndex] = useState<number | null>(null);

  const contentRef = useRef<ContentState>(content);
  const recordIdRef = useRef<string | null>(recordId);
  const aliveRef = useRef(true);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  useEffect(() => {
    recordIdRef.current = recordId;
  }, [recordId]);

  useEffect(() => {
    aliveRef.current = true;
    const timers = timersRef.current;
    return () => {
      aliveRef.current = false;
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
    };
  }, []);

  /** 卸载后到点的定时器不再 setState */
  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      if (aliveRef.current) fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  /** RedInk formattedCopywriting：按换行分段，丢弃空行 */
  const formattedCopywriting = useMemo(() => {
    if (!content.copywriting) return [];
    return content.copywriting.split('\n').filter((paragraph) => paragraph.trim());
  }, [content.copywriting]);

  /** RedInk saveContentToHistory：有 recordId 且内容已生成才写回历史作品 */
  const saveContentToHistory = useCallback(async (snapshot?: ContentSnapshot) => {
    const id = recordIdRef.current;
    const state = contentRef.current;
    const values: ContentSnapshot = snapshot ?? state;
    // 刚 setContent 时 provider 还没重渲染，显式传入 snapshot 即代表 status === 'done'
    if (!id || (snapshot === undefined && state.status !== 'done')) return;
    try {
      await updateImageTextRecord(id, {
        content: {
          titles: values.titles,
          copywriting: values.copywriting,
          tags: values.tags,
        },
      });
    } catch (error) {
      console.error('保存内容到历史记录失败:', error);
    }
  }, []);

  /** RedInk handleGenerate：loading 复入保护 → startContentGeneration → 三种模式分支 */
  const handleGenerate = useCallback(async () => {
    if (loading) return;

    setLoading(true);
    startContentGeneration();

    try {
      if (topic && (outline.raw || outline.pages.length > 0)) {
        // 多图模式：核心参考用户输入的 topic，附带大纲里的标题与副标题
        let outlineText = topic;
        let titles: string[] = [];

        if (outline.raw) {
          titles = extractTitleLines(outline.raw.split('\n').filter((line) => line.trim() !== ''));
        } else {
          for (const page of outline.pages) {
            titles = titles.concat(
              extractTitleLines((page.content || '').split('\n').filter((line) => line.trim() !== '')),
            );
          }
        }
        if (titles.length > 0) {
          // 只取前 5 个标题
          outlineText += `\n\n大纲要点：\n${titles.slice(0, 5).join('\n')}`;
        }

        try {
          const result = await generateImageTextContent({
            topic,
            outline: outlineText,
            platform: platform || 'douyin',
            recordId: recordIdRef.current || undefined,
          });

          if (
            result.success &&
            result.titles &&
            result.titles.length > 0 &&
            result.copywriting &&
            result.tags &&
            result.tags.length > 0
          ) {
            const snapshot: ContentSnapshot = {
              titles: result.titles,
              copywriting: result.copywriting,
              tags: result.tags,
            };
            setContent(snapshot);
            await saveContentToHistory(snapshot);
          } else {
            console.error('Content generation failed:', (result as ContentResult & { error?: string }).error || '返回内容不完整');
            setContentError(
              (result as ContentResult & { error?: string }).error || '生成失败，请检查API配置',
            );
          }
        } catch (apiError) {
          console.error('API error:', apiError);
          setContentError(`API调用失败: ${(apiError as Error).message || '未知错误'}`);
        }
      } else if (userImages.length > 0) {
        // 仅有参考图：本项目的 /content 不接收图片，退化为按主题生成，判定与落库同源码
        const brief = topic || userImages[0].name || '';
        try {
          const result = await generateImageTextContent({
            topic: brief,
            outline: brief,
            platform: platform || 'douyin',
            recordId: recordIdRef.current || undefined,
          });

          if (result.success && result.titles && result.copywriting && result.tags) {
            const snapshot: ContentSnapshot = {
              titles: result.titles,
              copywriting: result.copywriting,
              tags: result.tags,
            };
            setContent(snapshot);
            await saveContentToHistory(snapshot);
          } else {
            setContentError((result as ContentResult & { error?: string }).error || '生成失败');
          }
        } catch (apiError) {
          console.error('API error:', apiError);
          setContentError(`API调用失败: ${(apiError as Error).message || '未知错误'}`);
        }
      } else {
        setContentError('缺少主题或大纲，请先创建大纲');
        return;
      }
    } catch (error) {
      console.error('Overall error:', error);
      setContentError((error as Error).message || '生成失败，请重试');
    } finally {
      setLoading(false);
    }
  }, [
    loading,
    startContentGeneration,
    topic,
    outline,
    platform,
    userImages,
    setContent,
    setContentError,
    saveContentToHistory,
  ]);

  /** RedInk copyTitles：全部标题按换行拼接 */
  const copyTitles = useCallback(async () => {
    const text = content.titles.join('\n');
    if (await copyToClipboard(text)) {
      setCopiedTitles(true);
      later(() => setCopiedTitles(false), COPY_RESET_DELAY);
    }
  }, [content.titles, later]);

  const copyTitle = useCallback(
    async (title: string, index: number) => {
      if (await copyToClipboard(title)) {
        setCopiedTitleIndex(index);
        later(() => setCopiedTitleIndex(null), COPY_RESET_DELAY);
      }
    },
    [later],
  );

  /** RedInk copyCopywriting：复制文案原文 */
  const copyCopywriting = useCallback(async () => {
    if (await copyToClipboard(content.copywriting)) {
      setCopiedCopywriting(true);
      later(() => setCopiedCopywriting(false), COPY_RESET_DELAY);
    }
  }, [content.copywriting, later]);

  /** RedInk copyTags：缺 # 的补 # 后按空格拼接 */
  const copyTags = useCallback(async () => {
    const text = content.tags.map((tag) => (tag.startsWith('#') ? tag : `#${tag}`)).join(' ');
    if (await copyToClipboard(text)) {
      setCopiedTags(true);
      later(() => setCopiedTags(false), COPY_RESET_DELAY);
    }
  }, [content.tags, later]);

  const copyTag = useCallback(
    async (tag: string, index: number) => {
      const text = tag.startsWith('#') ? tag : `#${tag}`;
      if (await copyToClipboard(text)) {
        setCopiedTagIndex(index);
        later(() => setCopiedTagIndex(null), COPY_RESET_DELAY);
      }
    },
    [later],
  );

  const isEmptyContent =
    content.titles.length === 0 && !content.copywriting && content.tags.length === 0;

  return (
    <div className="glass-panel reveal-up mt-8 rounded-2xl p-5">
      {/* 生成按钮 */}
      {content.status === 'idle' && (
        <div className="rounded-2xl border-2 border-dashed border-white/12 px-5 py-10 text-center">
          <button
            type="button"
            className="primary-cta inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-45"
            onClick={() => void handleGenerate()}
            disabled={loading}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {loading ? '生成中...' : '生成标题、文案和标签'}
          </button>
        </div>
      )}

      {/* 加载状态 */}
      {content.status === 'generating' && (
        <div className="flex flex-col items-center justify-center gap-3 px-5 py-10">
          <Loader2 className="h-8 w-8 animate-spin text-[#ff2d55]" />
          <p className="text-[13px] text-white/75">正在生成标题、文案和标签...</p>
        </div>
      )}

      {/* 错误状态 */}
      {content.status === 'error' && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-5 py-10 text-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-red-500/20 text-[15px] font-bold text-red-200">
            !
          </span>
          <p className="text-[13px] leading-6 text-red-100">{content.error || '生成失败，请重试'}</p>
          <button
            type="button"
            className={SECONDARY_BUTTON_CLASS}
            onClick={() => void handleGenerate()}
          >
            重新生成
          </button>
        </div>
      )}

      {/* 生成结果 */}
      {content.status === 'done' &&
        (isEmptyContent ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-10 text-center">
            <div className="text-[24px] leading-none">📝</div>
            <p className="text-[13px] text-white/60">暂无生成内容</p>
            <button
              type="button"
              className="primary-cta inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => void handleGenerate()}
              disabled={loading}
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {loading ? '生成中...' : '重新生成'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* 标题区域 */}
            <div className={CARD_CLASS}>
              <div className="flex items-center justify-between gap-3">
                <h3 className={CARD_TITLE_CLASS}>
                  <Type className="h-4 w-4 text-[#ff2d55]" />
                  标题
                </h3>
                {content.titles.length > 0 && (
                  <button
                    type="button"
                    className={COPY_BUTTON_CLASS}
                    onClick={() => void copyTitles()}
                  >
                    {copiedTitles ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedTitles ? '已复制' : '复制'}
                  </button>
                )}
              </div>
              <div className="mt-3 space-y-2">
                {content.titles.map((title, index) => (
                  <div
                    key={`${index}-${title}`}
                    className="group flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5 transition hover:border-[#ff2d55]/35 hover:bg-white/[0.06]"
                    onClick={() => void copyTitle(title, index)}
                  >
                    <span className="mt-0.5 shrink-0 rounded-lg bg-[#ff2d55]/12 px-1.5 py-0.5 text-[11px] font-semibold text-[#ff5c7c]">
                      {index === 0 ? '推荐' : `备选${index}`}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-[13px] leading-6 text-white/85">
                      {title}
                    </span>
                    <span
                      className={`shrink-0 text-[11px] transition ${
                        copiedTitleIndex === index ? 'text-[#ff5c7c]' : 'text-white/30 group-hover:text-[#ff5c7c]'
                      }`}
                    >
                      {copiedTitleIndex === index ? '已复制' : '点击复制'}
                    </span>
                  </div>
                ))}
                {content.titles.length === 0 && <div className={EMPTY_ITEM_CLASS}>暂无标题</div>}
              </div>
            </div>

            {/* 文案区域 */}
            <div className={CARD_CLASS}>
              <div className="flex items-center justify-between gap-3">
                <h3 className={CARD_TITLE_CLASS}>
                  <FileText className="h-4 w-4 text-[#ff2d55]" />
                  文案
                </h3>
                {content.copywriting && (
                  <button
                    type="button"
                    className={COPY_BUTTON_CLASS}
                    onClick={() => void copyCopywriting()}
                  >
                    {copiedCopywriting ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedCopywriting ? '已复制' : '复制'}
                  </button>
                )}
              </div>
              <div className="mt-3 space-y-2">
                {formattedCopywriting.map((paragraph, index) => (
                  <p
                    key={`${index}-${paragraph}`}
                    className="text-[13px] leading-7 whitespace-pre-wrap text-white/80"
                  >
                    {paragraph}
                  </p>
                ))}
                {!content.copywriting && <div className={EMPTY_ITEM_CLASS}>暂无文案</div>}
              </div>
            </div>

            {/* 标签区域 */}
            <div className={CARD_CLASS}>
              <div className="flex items-center justify-between gap-3">
                <h3 className={CARD_TITLE_CLASS}>
                  <Tag className="h-4 w-4 text-[#ff2d55]" />
                  标签
                </h3>
                {content.tags.length > 0 && (
                  <button
                    type="button"
                    className={COPY_BUTTON_CLASS}
                    onClick={() => void copyTags()}
                  >
                    {copiedTags ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedTags ? '已复制' : '复制全部'}
                  </button>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {content.tags.map((tag, index) => (
                  <span
                    key={`${index}-${tag}`}
                    className={`inline-flex cursor-pointer items-center rounded-full border px-3 py-1 text-[11px] transition ${
                      copiedTagIndex === index
                        ? 'border-[#ff2d55]/40 bg-[#ff2d55]/12 text-[#ff5c7c]'
                        : 'border-white/10 bg-white/[0.05] text-white/70 hover:border-[#ff2d55]/35 hover:text-[#ff5c7c]'
                    }`}
                    onClick={() => void copyTag(tag, index)}
                  >
                    {tag.startsWith('#') ? tag : `#${tag}`}
                  </span>
                ))}
                {content.tags.length === 0 && <div className={EMPTY_ITEM_CLASS}>暂无标签</div>}
              </div>
            </div>

            {/* 重新生成按钮 */}
            <div className="flex justify-center pt-1">
              <button
                type="button"
                className={SECONDARY_BUTTON_CLASS}
                onClick={() => void handleGenerate()}
                disabled={loading}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {loading ? '生成中...' : '重新生成'}
              </button>
            </div>
          </div>
        ))}
    </div>
  );
}
