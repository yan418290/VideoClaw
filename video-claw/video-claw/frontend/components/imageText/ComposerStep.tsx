'use client';

/**
 * 图文创作 · 第 1 步「输入主题」（1:1 复刻 RedInk 的 GeneratorView 多图模式输入区）
 *
 * 状态全部走 ImageTextProvider：主题 / 平台 / 风格 存在 store 里并持久化，
 * 参考图只存内存；点击「生成大纲」后由后端 /outline 顺带创建历史草稿记录，
 * 拿到 record_id 直接推进到大纲步骤，不再单独调用建史接口。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import PageHeader from '@/components/ui/PageHeader';
import {
  AlertCircle,
  ChevronDown,
  ImageIcon,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { MAX_REFERENCE_IMAGES, useImageText } from './ImageTextProvider';
import GlassSelect from '@/components/ui/GlassSelect';
import {
  fetchImageTextStyles,
  generateOutline,
  type ImageTextStyle,
} from '@/lib/imageTextApi';

/** 发布平台：与后端 platform 取值一致，provider 默认 xiaohongshu */
const PLATFORMS = [
  { id: 'douyin', label: '抖音', ratio: '9:16' },
  { id: 'xiaohongshu', label: '小红书', ratio: '3:4' },
];

/** 多图模式页数：1-15 */
const PAGE_OPTIONS = Array.from({ length: 15 }, (_, index) => index + 1);

export default function ComposerStep() {
  const router = useRouter();
  const {
    topic,
    setTopic,
    platform,
    setPlatform,
    selectedStyle,
    setSelectedStyle,
    userImages,
    addReferenceImages,
    removeReferenceImage,
    requestedPageCount,
    setOutlineStatus,
    setOutline,
  } = useImageText();

  // 页数由本地维护（与 RedInk 一致），默认沿用上次生成时的选择
  const [pageCount, setPageCount] = useState<number>(requestedPageCount ?? 3);
  const pageCountTouched = useRef(false);
  const [styles, setStyles] = useState<ImageTextStyle[]>([]);
  const [styleError, setStyleError] = useState('');
  const [uploadNote, setUploadNote] = useState('');
  const [brokenRefs, setBrokenRefs] = useState<Record<string, boolean>>({});
  const [failure, setFailure] = useState('');
  const [loading, setLoading] = useState(false);

  const topicRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // provider 从 localStorage 恢复后，同步一次用户上次选择的页数
  useEffect(() => {
    if (!pageCountTouched.current && requestedPageCount) setPageCount(requestedPageCount);
  }, [requestedPageCount]);

  // 主题输入框自动增高（上限 160px）
  const syncTopicHeight = useCallback(() => {
    const element = topicRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, []);

  useEffect(() => {
    syncTopicHeight();
  }, [topic, syncTopicHeight]);

  // 视觉风格列表
  useEffect(() => {
    let alive = true;
    fetchImageTextStyles()
      .then((list) => {
        if (alive) setStyles(list);
      })
      .catch(() => {
        if (alive) setStyleError('主题风格加载失败，请确认后端服务已启动');
      });
    return () => {
      alive = false;
    };
  }, []);

  // 近期作品已从首页移除，历史入口统一放在后续步骤与历史页

  const styleOptions = useMemo(
    () => [
      { value: '', label: '选择风格' },
      ...styles.map((item) => ({
        value: item.id,
        label: item.name,
        hint: item.description,
        preview: item.cover || `/image-text-styles/${item.id}.png`,
      })),
    ],
    [styles],
  );

  const platformOptions = useMemo(
    () =>
      PLATFORMS.map((item) => ({
        value: item.id,
        label: `${item.label} ${item.ratio}`,
      })),
    [],
  );

  const handleOutline = useCallback(async () => {
    const trimmed = topic.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setFailure('');
    setTopic(trimmed);
    setSelectedStyle(selectedStyle);
    setPlatform(platform);
    setOutlineStatus('generating');
    try {
      // 参考图本体一并交给大纲接口（RedInk：generateOutline 携带 imageFiles）
      const result = await generateOutline({
        topic: trimmed,
        pageCount,
        style: selectedStyle,
        platform,
        images: userImages.map((item) => item.dataUrl),
      });
      // 后端已创建历史草稿并返回 record_id，这里只做状态回填
      setOutline(result.outline, result.pages, {
        requestedPageCount: pageCount,
        countWarning: result.count_warning || '',
        recordId: result.record_id,
      });
      router.push('/pipelines/image-text/outline');
    } catch (err) {
      setOutlineStatus('error');
      setFailure((err as Error).message || '网络错误，请重试');
    } finally {
      setLoading(false);
    }
  }, [
    topic,
    loading,
    setTopic,
    setSelectedStyle,
    selectedStyle,
    setPlatform,
    platform,
    setOutlineStatus,
    pageCount,
    userImages,
    setOutline,
    router,
  ]);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      const message = addReferenceImages(files);
      setUploadNote(message || '');
    },
    [addReferenceImages],
  );

  return (
    <main className="flex-1">
      <div className="mx-auto w-full max-w-[880px] px-4 pb-24 sm:px-6">
        {/* 顶部标题区 */}
        <section className="reveal-up pt-6">
          <PageHeader
            className="mb-8"
            icon={Sparkles}
            eyebrow="IMAGE TEXT"
            title="一句话生成完整图文作品"
            description={
              <>
                输入你的创意主题，让 AI 帮你生成
                <span className="text-[#ff2d55]">爆款文案和精美图片</span>
              </>
            }
          />
        </section>

        {/* 生成大纲失败提示 */}
        {failure && (
          <div className="reveal-up mt-5 flex items-start gap-2.5 rounded-2xl border border-red-500/25 bg-red-500/10 px-4 py-3">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-red-200">
              {failure}
            </p>
            <button
              type="button"
              onClick={() => void handleOutline()}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/15 px-3 text-[11px] font-medium text-red-200 transition-[border-color,box-shadow] hover:border-red-400/60 hover:text-white"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              重试
            </button>
          </div>
        )}

        {/* 创作输入卡 */}
        <section
          className="glass-panel reveal-up mt-5 rounded-[28px] p-5 sm:p-6"
          style={{ animationDelay: '80ms' }}
        >
          {/* 创作主题 */}
          <div>
            <h3 className="text-[13px] font-medium text-white/60">创作主题</h3>
            <p className="mt-1 text-[11px] text-white/35">越具体越好，可包含人群、场景和风格关键词</p>
            <textarea
              ref={topicRef}
              value={topic}
              onChange={(event) => {
                setTopic(event.target.value);
                syncTopicHeight();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void handleOutline();
                }
              }}
              rows={3}
              placeholder="输入主题，例如：周末北京周边2日游攻略、男士发型和穿搭推荐......"
              className="mt-3 w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-[13px] leading-relaxed text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
              style={{ maxHeight: 160 }}
              aria-label="创作主题"
            />
            <div className="mt-2 text-[11px] text-white/25">
              Enter 直接生成大纲 · Shift + Enter 换行
            </div>
          </div>

          {/* 平台 / 页数 / 风格 / 参考图 */}
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <h3 className="text-[13px] font-medium text-white/60">平台</h3>
              <p className="mt-1 text-[11px] text-white/35">决定文案语气与封面比例</p>
              <div className="mt-2.5">
                <GlassSelect
                  value={platform}
                  onChange={setPlatform}
                  ariaLabel="发布平台"
                  options={platformOptions}
                  buttonClassName="h-10"
                  panelClassName="w-full"
                />
              </div>
            </div>

            <div>
              <h3 className="text-[13px] font-medium text-white/60">图片页数</h3>
              <p className="mt-1 text-[11px] text-white/35">1-15 页，大纲步骤还能继续增删</p>
              <div className="relative mt-2.5">
                <select
                  value={String(pageCount)}
                  onChange={(event) => {
                    pageCountTouched.current = true;
                    setPageCount(Number(event.target.value));
                  }}
                  aria-label="图片页数"
                  className="glass-field h-10 w-full cursor-pointer appearance-none rounded-[14px] pl-3 pr-8 text-[13px] font-medium transition-[border-color,box-shadow] focus:outline-none"
                >
                  {PAGE_OPTIONS.map((count) => (
                    <option key={count} value={String(count)}>
                      {count}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
              </div>
            </div>

            <div>
              <h3 className="text-[13px] font-medium text-white/60">主题风格</h3>
              <p className="mt-1 text-[11px] text-white/35">留空由模型自行判断</p>
              <div className="mt-2.5">
                <GlassSelect
                  value={selectedStyle}
                  onChange={setSelectedStyle}
                  ariaLabel="主题风格"
                  options={styleOptions}
                  buttonClassName="h-10"
                  panelClassName="w-full"
                />
              </div>
              {styleError && (
                <p className="mt-1.5 text-[11px] text-amber-300/80">{styleError}</p>
              )}
            </div>

            <div>
              <div className="flex items-baseline gap-2">
                <h3 className="text-[13px] font-medium text-white/60">上传参考图</h3>
                <span className="text-[11px] text-white/30">
                  {userImages.length}/{MAX_REFERENCE_IMAGES} 张
                </span>
              </div>
              <p className="mt-1 text-[11px] text-white/35">用于封面和内容参考</p>
              <div className="mt-2.5">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    handleFiles(event.target.files);
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="glass-field flex h-10 w-full items-center justify-center gap-1.5 rounded-[14px] px-3 text-[13px] font-medium text-white/70 transition-[border-color,box-shadow] hover:bg-white/[0.08] hover:text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  选择图片
                </button>
                {uploadNote && (
                  <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-300/80">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-words">{uploadNote}</span>
                  </p>
                )}
              </div>
            </div>
          </div>

          {userImages.length > 0 && (
            <div className="mt-4 grid grid-cols-4 gap-2.5 sm:grid-cols-6 lg:grid-cols-8">
              {userImages.map((item, position) => (
                <div
                  key={item.id}
                  className="group relative aspect-[3/4] overflow-hidden rounded-2xl border border-white/10 bg-white/[0.05]"
                >
                  {item.dataUrl && !brokenRefs[item.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.dataUrl}
                      alt={`参考图 ${position + 1}`}
                      className="h-full w-full object-cover"
                      onError={() =>
                        setBrokenRefs((prev) => ({ ...prev, [item.id]: true }))
                      }
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      {item.dataUrl ? (
                        <ImageIcon className="h-4 w-4 text-white/25" />
                      ) : (
                        <Loader2 className="h-4 w-4 animate-spin text-white/30" />
                      )}
                    </div>
                  )}
                  <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-black/65 px-1.5 text-[10px] leading-4 text-white/70">
                    {position + 1}/{MAX_REFERENCE_IMAGES}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeReferenceImage(item.id)}
                    aria-label={`移除参考图 ${position + 1}`}
                    className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white opacity-0 transition group-hover:opacity-100 hover:bg-black/90"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 主按钮 */}
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-white/[0.07] pt-5">
            <p className="text-[11px] text-white/35">
              {topic.trim() ? '准备好后生成大纲，下一步可逐页调整内容' : '请先填写创作主题'}
            </p>
            <button
              type="button"
              onClick={() => void handleOutline()}
              disabled={!topic.trim() || loading}
              className="primary-cta ml-auto flex h-11 items-center gap-2 rounded-2xl px-6 text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {loading ? '正在生成大纲…' : '生成大纲'}
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
