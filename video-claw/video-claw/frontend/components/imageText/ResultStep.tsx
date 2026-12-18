'use client';

/**
 * 图文创作 · 第 4 步「成品页」（1:1 移植 RedInk frontend/src/views/ResultView.vue）
 *
 * 结构、文案、断点与交互全部对齐源码：
 * hasContent 判定 → 「加载中...」空态 → 创作完成页头（再来一篇 / 一键下载）
 * → 上传原图卡片 → 生成图片卡片 → ContentDisplay。
 * 预览统一用 window.open 新标签（源码无灯箱），重绘用 regenerateImage + updateImage。
 *
 * 平台适配（浏览器无 Electron 落盘能力，其余不改）：
 * - downloadOne / downloadUserImage / downloadAll → 原生 <a download>；
 *   一键下载优先打开后端 zip 直链 imageTextDownloadUrl(recordId)；
 * - 源码 v-if / v-else-if 互斥的两块图片区在此同时渲染（参考图与成图都要看到）；
 * - 直接以 ?record= 打开或刷新时 provider 内没有这条记录，需先拉详情 hydrateFromRecord。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import ContentDisplay from './ContentDisplay';
import StepBar from './StepBar';
import {
  filenameOf,
  useImageText,
  type ContentState,
  type GeneratedImage,
  type ImageTextContextValue,
  type RefImage,
} from './ImageTextProvider';
import {
  fetchImageTextRecord,
  imageTextDownloadUrl,
  regenerateImage,
  updateImageTextRecord,
} from '@/lib/imageTextApi';

/** 逐张原生下载期间的间隔，避免浏览器把连续下载当成弹窗拦截 */
const DOWNLOAD_STAGGER = 140;

/** RedInk .grid-cols-4：repeat(auto-fill, minmax(200px,1fr)) + 1024 / 768 / 480 三档收缩 */
const GRID_CLASS =
  'grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5 p-5 max-lg:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] max-lg:gap-4 max-lg:p-4 max-md:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] max-md:gap-3 max-md:p-3 max-[480px]:grid-cols-1 max-[480px]:gap-2.5 max-[480px]:p-2.5';

/** RedInk .image-card > div:first-child：min-height 240 → 200 → 160 → 140 */
const IMAGE_AREA_CLASS =
  'relative flex min-h-[240px] w-full flex-1 cursor-pointer items-center justify-center overflow-hidden max-lg:min-h-[200px] max-md:min-h-[160px] max-[480px]:min-h-[140px]';

/** RedInk .image-card img + :hover：object-fit cover、hover scale(1.05) 0.3s */
const IMAGE_CLASS = 'h-full w-full object-cover transition-transform duration-300 group-hover:scale-105';

/** RedInk .hover-overlay：opacity 0 → 1 过渡 0.2s */
const HOVER_OVERLAY_CLASS =
  'absolute inset-0 flex items-center justify-center bg-black/30 font-semibold text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100';

const ACTION_BAR_CLASS = 'flex items-center justify-between border-t border-white/5 p-3 max-md:p-2';
const PAGE_LABEL_CLASS = 'text-[11px] text-white/60 max-md:text-[11px] max-[480px]:text-[10px]';
const TEXT_ACTION_CLASS =
  'cursor-pointer text-[11px] text-[#ff2d55] transition hover:text-[#ff5c7c] max-md:text-[11px] max-[480px]:text-[10px]';

/** 浏览器原生下载（等价 RedInk 的落盘接口，无路径回执） */
function anchorDownload(url: string, filename?: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  if (filename) anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** 参考图在本项目里是 dataURL（RedInk 存的是 File），预览前还原成 blob 地址 */
function objectUrlFromDataUrl(dataUrl: string): string {
  try {
    const [header, body] = dataUrl.split(',');
    const mime = /^data:(.*?);/.exec(header)?.[1] || 'image/png';
    const binary = window.atob(body || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch {
    return dataUrl;
  }
}

export default function ResultStep({ recordId }: { recordId?: string }) {
  const ctx = useImageText();
  const router = useRouter();
  const {
    topic,
    images,
    userImages,
    outline,
    content,
    taskId,
    recordId: storedRecordId,
    hydrateFromRecord,
    reset,
    updateImage,
  } = ctx;

  const [regeneratingIndex, setRegeneratingIndex] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  const activeRecordId = recordId || storedRecordId || '';

  const ctxRef = useRef<ImageTextContextValue>(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  });

  const contentRef = useRef<ContentState>(content);
  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  const recordIdRef = useRef<string>(activeRecordId);
  useEffect(() => {
    recordIdRef.current = activeRecordId;
  }, [activeRecordId]);

  const aliveRef = useRef(true);
  const timersRef = useRef<number[]>([]);
  useEffect(() => {
    aliveRef.current = true;
    const timers = timersRef.current;
    return () => {
      aliveRef.current = false;
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
    };
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      if (aliveRef.current) fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  /** RedInk hasContent：出过图或有文案结果才渲染成品，否则整页只有「加载中...」 */
  const hasContent =
    images.length > 0 ||
    userImages.length > 0 ||
    content.status === 'done' ||
    content.titles.length > 0 ||
    !!content.copywriting ||
    content.tags.length > 0;

  // 直接以 ?record= 进入（历史卡片 / 刷新）时，store 里还没有这条记录，先回填再渲染
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const snapshot = ctxRef.current;
      if (recordId && snapshot.recordId !== recordId) {
        try {
          const fetched = await fetchImageTextRecord(recordId, true);
          if (cancelled) return;
          snapshot.hydrateFromRecord({
            recordId: fetched.id || recordId,
            taskId: fetched.task_id,
            topic: fetched.user_topic || fetched.topic || fetched.title,
            outline: {
              raw: fetched.outline?.raw || fetched.full_outline || '',
              pages: fetched.outline?.pages || [],
            },
            pages: fetched.pages || fetched.outline?.pages,
            images: fetched.images,
            content: fetched.content || {
              titles: fetched.titles,
              copywriting: fetched.copywriting,
              tags: fetched.tags,
            },
            status: fetched.status,
            platform: fetched.platform,
            style: fetched.style,
            pageCount: fetched.page_count,
          });
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 0);
          });
          if (cancelled) return;
        } catch (err) {
          if (!cancelled && aliveRef.current) {
            setLoadError((err as Error).message || '加载历史作品失败');
          }
        }
      }
      if (!cancelled && aliveRef.current) setReady(true);
    };
    void run();
    return () => {
      cancelled = true;
    };
    // recordId 变化（切换历史作品）时重新回填一次
  }, [recordId]);

  /** RedInk saveContentToHistory：有 recordId 且 content.status === 'done' 才写回历史 */
  const saveContentToHistory = useCallback(async () => {
    const id = recordIdRef.current;
    const snapshot = contentRef.current;
    if (!id || snapshot.status !== 'done') return;
    try {
      await updateImageTextRecord(id, {
        content: {
          titles: snapshot.titles,
          copywriting: snapshot.copywriting,
          tags: snapshot.tags,
        },
      });
    } catch (error) {
      console.error('保存内容到历史记录失败:', error);
    }
  }, []);

  // RedInk onMounted(() => saveContentToHistory())：回填完成后只跑一次
  const mountSavedRef = useRef(false);
  useEffect(() => {
    if (!ready || mountSavedRef.current) return;
    mountSavedRef.current = true;
    void saveContentToHistory();
  }, [ready, saveContentToHistory]);

  // RedInk viewImage：去掉查询参数后以 ?thumbnail=false 开新标签看原图
  const viewImage = useCallback((url: string) => {
    const baseUrl = url.split('?')[0];
    window.open(`${baseUrl}?thumbnail=false`, '_blank');
  }, []);

  // RedInk viewUserImage：createObjectURL 后开新标签（这里是 dataURL，先还原 blob）
  const viewUserImage = useCallback((image: RefImage) => {
    window.open(objectUrlFromDataUrl(image.dataUrl), '_blank');
  }, []);

  // RedInk startOver：store.reset() 后回输入页（本项目步骤导航由 StepBar 承担）
  const startOver = useCallback(() => {
    reset();
    router.push('/pipelines/image-text');
  }, [reset, router]);

  // RedInk downloadOne：需要 image.url 与 taskId，文件名取自地址末段
  const downloadOne = useCallback(
    (image: GeneratedImage) => {
      if (!image.url || !taskId) return;
      const filename = filenameOf(image.url);
      if (!filename) return;
      anchorDownload(image.url, filename);
    },
    [taskId],
  );

  // RedInk downloadUserImage：保存上传原图（这里是 dataURL，直接交给 <a download>）
  const downloadUserImage = useCallback((image: RefImage, index: number) => {
    anchorDownload(image.dataUrl, image.name || `原图-${index + 1}.png`);
  }, []);

  // RedInk downloadAll：优先压缩包，其次逐张；浏览器里 zip 走后端直链
  const downloadAll = useCallback(() => {
    if (recordIdRef.current) {
      anchorDownload(imageTextDownloadUrl(recordIdRef.current), `${recordIdRef.current}.zip`);
      return;
    }
    if (userImages.length > 0) {
      userImages.forEach((image, index) => {
        later(() => anchorDownload(image.dataUrl, image.name || `原图-${index + 1}.png`), index * DOWNLOAD_STAGGER);
      });
      return;
    }
    const done = images.filter((image) => image.url);
    done.forEach((image, order) => {
      later(
        () => anchorDownload(image.url, filenameOf(image.url) || `page-${image.index + 1}.png`),
        order * DOWNLOAD_STAGGER,
      );
    });
  }, [userImages, images, later]);

  /**
   * RedInk handleRegenerate：taskId 缺失或已有重绘在跑直接返回，
   * 上下文取当前页内容 + 主题 + recordId，成功后 store.updateImage 覆盖原地址
   * （本项目 updateImage 内部已追加 ?t= 破缓存，效果一致）。
   */
  const handleRegenerate = useCallback(
    async (image: GeneratedImage) => {
      if (!taskId || regeneratingIndex !== null) return;

      setRegeneratingIndex(image.index);

      try {
        const pageContent = outline.pages.find((page) => page.index === image.index);
        if (!pageContent) {
          alert('无法找到对应页面的内容');
          return;
        }

        const result = await regenerateImage({
          taskId,
          page: pageContent,
          useReference: true,
          fullOutline: outline.raw || '',
          userTopic: topic || '',
          recordId: recordIdRef.current || undefined,
        });

        if (result.success && result.image_url) {
          updateImage(image.index, result.image_url);
        } else {
          alert(`重绘失败: ${(result as { error?: string }).error || '未知错误'}`);
        }
      } catch (error) {
        alert(`重绘失败: ${(error as Error).message || '重绘失败'}`);
      } finally {
        setRegeneratingIndex(null);
      }
    },
    [taskId, regeneratingIndex, outline.pages, outline.raw, topic, updateImage],
  );

  return (
    <div className="relative z-[1] mx-auto w-full max-w-[1200px] pb-16 pl-[100px] pr-5 pt-[60px] max-lg:pl-20 max-lg:pr-[15px] max-md:pl-[70px] max-md:pr-2.5 max-md:pt-10 max-[480px]:pl-[60px] max-[480px]:pr-2 max-[480px]:pt-[30px]">
      <StepBar current="result" reachable={['input', 'outline', 'generate']} />

      {!hasContent ? (
        <div className="flex min-h-[400px] w-full flex-col items-center justify-center max-md:min-h-[300px] max-[480px]:min-h-[200px]">
          <Loader2 className="h-12 w-12 animate-spin text-[#ff2d55] max-md:h-9 max-md:w-9 max-[480px]:h-8 max-[480px]:w-8" />
          <p className="mt-4 text-[15px] text-white/80 max-md:text-[13px] max-[480px]:text-[13px]">
            加载中...
          </p>
          {loadError && <p className="mt-2 text-[13px] text-red-300">{loadError}</p>}
        </div>
      ) : (
        <div>
          {/* 页面头部 */}
          <PageHeader
            className="mx-auto mb-8 max-w-[1000px]"
            icon={Sparkles}
            eyebrow="图文工作台"
            title="创作完成"
            description={`恭喜！你的作品已生成完毕，共 ${images.length} 张`}
            right={
              <>
                <button
                  type="button"
                  onClick={startOver}
                  className="rounded-2xl border border-white/12 bg-white/[0.06] px-5 py-2.5 text-[13px] text-white/80 transition hover:border-[#ff2d55]/35 hover:text-white max-md:px-4 max-md:py-2 max-md:text-[13px]"
                >
                  再来一篇
                </button>
                <button
                  type="button"
                  onClick={downloadAll}
                  className="primary-cta inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-2.5 text-[13px] font-medium text-white max-md:px-4 max-md:py-2 max-md:text-[13px]"
                >
                  <Download className="h-[18px] w-[18px]" />
                  一键下载
                </button>
              </>
            }
          />

          {/* 图片网格：上传原图 */}
          {userImages.length > 0 && (
            <div className="glass-panel overflow-hidden rounded-2xl">
              <div className={GRID_CLASS}>
                {userImages.map((image, index) => (
                  <div key={`${image.id}-${index}`} className="group flex flex-col">
                    <div className={IMAGE_AREA_CLASS} onClick={() => viewUserImage(image)}>
                      <img src={image.dataUrl} alt={`上传图片 ${index + 1}`} className={IMAGE_CLASS} />
                      <div className={HOVER_OVERLAY_CLASS}>预览大图</div>
                    </div>
                    <div className={ACTION_BAR_CLASS}>
                      <span className={PAGE_LABEL_CLASS}>原图 {index + 1}</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className={TEXT_ACTION_CLASS}
                          onClick={() => downloadUserImage(image, index)}
                        >
                          下载
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 图片网格：生成图片 */}
          {images.length > 0 && (
            <div className="glass-panel overflow-hidden rounded-2xl">
              <div className={GRID_CLASS}>
                {images.map((image) => (
                  <div key={image.index} className="group flex flex-col">
                    {image.url && (
                      <div className={IMAGE_AREA_CLASS} onClick={() => viewImage(image.url)}>
                        <img src={image.url} alt={`第 ${image.index + 1} 页`} className={IMAGE_CLASS} />
                        {regeneratingIndex === image.index ? (
                          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#1e1e1e]/80">
                            <Loader2 className="h-6 w-6 animate-spin text-[#ff2d55]" />
                            <span className="mt-2 text-[11px] font-semibold text-[#ff2d55]">
                              重绘中...
                            </span>
                          </div>
                        ) : (
                          <div className={HOVER_OVERLAY_CLASS}>预览大图</div>
                        )}
                      </div>
                    )}
                    <div className={ACTION_BAR_CLASS}>
                      <span className={PAGE_LABEL_CLASS}>Page {image.index + 1}</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          title="重新生成此图"
                          disabled={regeneratingIndex === image.index}
                          onClick={() => void handleRegenerate(image)}
                          className="flex cursor-pointer items-center text-white/60 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className={TEXT_ACTION_CLASS}
                          onClick={() => downloadOne(image)}
                        >
                          下载
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 内容展示组件 */}
          <ContentDisplay />
        </div>
      )}
    </div>
  );
}
