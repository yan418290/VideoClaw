'use client';

/**
 * 图文创作流程状态（1:1 复刻 RedInk 的 stores/generator.ts + taskQueue.ts 语义）
 *
 * - 状态存放在 Provider 里，Provider 挂在 app/pipelines/image-text/layout.tsx，
 *   因此分步页面（输入 → 大纲 → 出图 → 结果）之间的客户端跳转不会丢状态；
 * - SSE 流由 Provider 持有（不是由出图页持有），离开页面也不会中断生成；
 * - 除参考图（体积大、且出图时才需要）外的字段全部持久化到 localStorage，刷新可续。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  generateImageTextContent,
  streamGenerateImages,
  streamRetryFailedImages,
  streamRetryImage,
  updateImageTextRecord,
  type ContentResult,
  type ImageTextEvent,
  type OutlinePage,
  type PageImageState,
} from '@/lib/imageTextApi';

export type GeneratorStage = 'input' | 'outline' | 'generating' | 'result';
export type StepStatus = 'idle' | 'generating' | 'done' | 'error';
export type ImageStatus = 'queued' | 'generating' | 'retrying' | 'done' | 'error';

export interface GeneratedImage {
  index: number;
  url: string;
  status: ImageStatus;
  error?: string;
}

export interface ContentState {
  titles: string[];
  copywriting: string;
  tags: string[];
  status: StepStatus;
  error?: string;
}

export interface OutlineState {
  raw: string;
  pages: OutlinePage[];
}

export interface ProgressState {
  current: number;
  total: number;
  status: StepStatus;
}

export interface RefImage {
  id: string;
  name: string;
  dataUrl: string;
}

const STORAGE_KEY = 'image-text-generator-state';
/** RedInk：出图完成后停留 1000ms 再进结果页 */
export const RESULT_REDIRECT_DELAY = 1000;
/** RedInk：参考图上限 5 张、单张 5MB */
export const MAX_REFERENCE_IMAGES = 5;
export const MAX_REFERENCE_BYTES = 5 * 1024 * 1024;
/** 大纲分页拼接回原文的分隔符，必须与后端 / 提示词约定一致 */
const PAGE_DELIMITER = '\n\n<page>\n\n';

function emptyProgress(): ProgressState {
  return { current: 0, total: 0, status: 'idle' };
}

function emptyContent(): ContentState {
  return { titles: [], copywriting: '', tags: [], status: 'idle' };
}

interface PersistedState {
  stage: GeneratorStage;
  topic: string;
  outline: OutlineState;
  progress: ProgressState;
  images: GeneratedImage[];
  taskId: string | null;
  recordId: string | null;
  content: ContentState;
  outlineStatus: StepStatus;
  lastSavedAt: string | null;
  /** 最近一次落库的大纲原文，用于 hasUnsavedChanges 判定 */
  savedRaw: string;
  /** 用户在首页选择的期望页数，用于大纲页校验实际页数 */
  requestedPageCount: number | null;
  /** 后端页数不完全一致时的提示 */
  outlineWarning: string;
  selectedStyle: string;
  platform: string;
}

function defaultState(): PersistedState {
  return {
    stage: 'input',
    topic: '',
    outline: { raw: '', pages: [] },
    progress: emptyProgress(),
    images: [],
    taskId: null,
    recordId: null,
    content: emptyContent(),
    outlineStatus: 'idle',
    lastSavedAt: null,
    savedRaw: '',
    requestedPageCount: null,
    outlineWarning: '',
    selectedStyle: '',
    platform: 'xiaohongshu',
  };
}

/** 平台默认值迁移标记：旧版本默认抖音，首次加载时统一改为小红书 */
const PLATFORM_DEFAULT_FLAG = 'image-text-platform-default-xhs';

/** 参考图只存在内存里（等价于 RedInk 不持久化 File[]），但出图/重试必须带上 */
function loadState(): PersistedState {
  if (typeof window === 'undefined') return defaultState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const flagSet = window.localStorage.getItem(PLATFORM_DEFAULT_FLAG);
    if (!raw) {
      if (!flagSet) window.localStorage.setItem(PLATFORM_DEFAULT_FLAG, '1');
      return defaultState();
    }
    const saved = JSON.parse(raw) as Partial<PersistedState>;
    const state: PersistedState = {
      stage: saved.stage || 'input',
      topic: saved.topic || '',
      outline: {
        raw: saved.outline?.raw || '',
        pages: Array.isArray(saved.outline?.pages) ? saved.outline.pages : [],
      },
      progress: { ...emptyProgress(), ...(saved.progress || {}) },
      images: Array.isArray(saved.images) ? saved.images : [],
      taskId: saved.taskId ?? null,
      recordId: saved.recordId ?? null,
      content: { ...emptyContent(), ...(saved.content || {}) },
      outlineStatus: saved.outlineStatus || 'idle',
      lastSavedAt: saved.lastSavedAt ?? null,
      savedRaw: saved.savedRaw || '',
      requestedPageCount: saved.requestedPageCount ?? null,
      outlineWarning: saved.outlineWarning || '',
      // 主题风格不跨会话记忆，每次进入默认「未选择」，由模型自行判断
      selectedStyle: '',
      platform: saved.platform || 'xiaohongshu',
    };
    if (!flagSet) {
      // 迁移一次：覆盖旧 localStorage 里遗留的抖音默认值，并写回
      state.platform = 'xiaohongshu';
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      window.localStorage.setItem(PLATFORM_DEFAULT_FLAG, '1');
    }
    return state;
  } catch {
    return defaultState();
  }
}

function reindexPages(pages: OutlinePage[]): OutlinePage[] {
  return pages.map((page, position) => ({ ...page, index: position }));
}

function syncRaw(pages: OutlinePage[]): string {
  return pages.map((page) => page.content ?? '').join(PAGE_DELIMITER);
}

/** 从 /retry 等事件的 filename 或 image_url 还原可访问地址 */
function resolveImageUrl(taskId: string | null, event: ImageTextEvent): string {
  if (event.image_url) return event.image_url;
  if (taskId && event.filename) {
    return `/api/image-text/images/${encodeURIComponent(taskId)}/${encodeURIComponent(event.filename)}`;
  }
  return '';
}

function withCacheBust(url: string): string {
  if (!url) return url;
  return `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`;
}

/** 从图片地址取出去查询参数后的文件名（历史 thumbnail / generated 需要文件名） */
export function filenameOf(url?: string | null): string {
  if (!url) return '';
  const last = url.split('?')[0].split('#')[0].split('/').pop() || '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export interface ImageTextContextValue {
  // 状态
  stage: GeneratorStage;
  topic: string;
  outline: OutlineState;
  pages: OutlinePage[];
  progress: ProgressState;
  images: GeneratedImage[];
  taskId: string | null;
  recordId: string | null;
  content: ContentState;
  outlineStatus: StepStatus;
  lastSavedAt: string | null;
  selectedStyle: string;
  platform: string;
  requestedPageCount: number | null;
  outlineWarning: string;
  userImages: RefImage[];
  /** SSE 是否在跑（出图/重试共用） */
  streaming: boolean;
  streamError: string;

  // 输入阶段
  setTopic: (value: string) => void;
  setSelectedStyle: (value: string) => void;
  setPlatform: (value: string) => void;
  addReferenceImages: (files: FileList | File[] | null) => string | null;
  removeReferenceImage: (id: string) => void;
  clearReferenceImages: () => void;
  setOutlineStatus: (status: StepStatus) => void;
  setOutline: (
    raw: string,
    pages: OutlinePage[],
    meta?: { requestedPageCount?: number | null; countWarning?: string; recordId?: string | null },
  ) => void;

  // 大纲编辑
  updatePage: (index: number, content: string) => void;
  updatePageType: (index: number, type: string) => void;
  addPage: (type?: string, content?: string) => void;
  insertPage: (position: number, type?: string) => void;
  deletePage: (index: number) => void;
  movePage: (from: number, to: number) => void;

  // 出图
  startGeneration: () => void;
  updateProgress: (index: number, status: ImageStatus, url?: string, error?: string) => void;
  updateImage: (index: number, url: string) => void;
  setImageRetrying: (index: number) => void;
  finishGeneration: (taskId?: string | null) => void;
  runGeneration: (options?: { referenceImages?: RefImage[] }) => Promise<void>;
  retrySingleImage: (index: number) => Promise<void>;
  retryFailedImages: () => Promise<void>;

  // 文案
  startContentGeneration: () => void;
  setContent: (result: { titles: string[]; copywriting: string; tags: string[] }) => void;
  setContentError: (message: string) => void;
  clearContent: () => void;
  generateContent: () => Promise<boolean>;

  // 记录与持久化
  setRecordId: (id: string | null) => void;
  markSaved: () => void;
  hasUnsavedChanges: () => boolean;
  saveToStorage: () => void;
  reset: () => void;
  /** 从历史记录回填整个流程状态（历史页降级跳转用） */
  hydrateFromRecord: (input: {
    recordId: string;
    taskId?: string;
    topic?: string;
    outline?: OutlineState;
    pages?: OutlinePage[];
    images?: Array<{ index: number | string; filename: string; page_type?: string }>;
    content?: { titles?: string[]; copywriting?: string; tags?: string[] };
    status?: string;
    platform?: string;
    style?: string;
    pageCount?: number;
  }) => void;
}

const ImageTextContext = createContext<ImageTextContextValue | null>(null);

export function useImageText(): ImageTextContextValue {
  const ctx = useContext(ImageTextContext);
  if (!ctx) throw new Error('useImageText 必须在 app/pipelines/image-text 的布局内使用');
  return ctx;
}

export function ImageTextProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PersistedState>(defaultState);
  const [userImages, setUserImages] = useState<RefImage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState('');

  const stateRef = useRef(state);
  const userImagesRef = useRef(userImages);
  const runningRef = useRef(false);
  stateRef.current = state;
  userImagesRef.current = userImages;

  // 首次挂载从 localStorage 恢复
  useEffect(() => {
    setState(loadState());
  }, []);

  const persist = useCallback((next: PersistedState) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 容量不足时忽略，主流程不受影响
    }
  }, []);

  // 自动保存（等价 RedInk setupAutoSave 的 deep watch）
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.localStorage.getItem(STORAGE_KEY) && state.stage === 'input' && !state.topic) return;
    persist(state);
  }, [state, persist]);

  const patch = useCallback((updater: (prev: PersistedState) => PersistedState) => {
    setState((prev) => updater(prev));
  }, []);

  const setTopic = useCallback(
    (value: string) => patch((prev) => ({ ...prev, topic: value })),
    [patch],
  );
  const setSelectedStyle = useCallback(
    (value: string) => patch((prev) => ({ ...prev, selectedStyle: value })),
    [patch],
  );
  const setPlatform = useCallback(
    (value: string) => patch((prev) => ({ ...prev, platform: value })),
    [patch],
  );
  const setOutlineStatus = useCallback(
    (status: StepStatus) => patch((prev) => ({ ...prev, outlineStatus: status })),
    [patch],
  );
  const setRecordId = useCallback(
    (id: string | null) =>
      patch((prev) => ({
        ...prev,
        recordId: id,
        lastSavedAt: id ? new Date().toISOString() : prev.lastSavedAt,
        savedRaw: id ? prev.outline.raw : prev.savedRaw,
      })),
    [patch],
  );
  const markSaved = useCallback(
    () =>
      patch((prev) => ({
        ...prev,
        lastSavedAt: new Date().toISOString(),
        savedRaw: prev.outline.raw,
      })),
    [patch],
  );

  const addReferenceImages = useCallback((files: FileList | File[] | null): string | null => {
    const list = files ? Array.from(files) : [];
    if (!list.length) return null;
    let message = '';
    const accepted: RefImage[] = [];
    list.forEach((file) => {
      if (!file.type.startsWith('image/')) {
        message = '仅支持图片文件';
        return;
      }
      if (file.size > MAX_REFERENCE_BYTES) {
        message = '每张图片大小不能超过5MB';
        return;
      }
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      accepted.push({ id, name: file.name, dataUrl: '' });
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        setUserImages((prev) => prev.map((item) => (item.id === id ? { ...item, dataUrl } : item)));
      };
      reader.onerror = () => {
        message = `读取文件失败: ${file.name}`;
      };
      reader.readAsDataURL(file);
    });
    if (accepted.length) {
      setUserImages((prev) => {
        const merged = [...prev, ...accepted];
        if (merged.length > MAX_REFERENCE_IMAGES) {
          message = '最多只能上传5张图片';
          return merged.slice(0, MAX_REFERENCE_IMAGES);
        }
        return merged;
      });
    }
    return message || null;
  }, []);

  const removeReferenceImage = useCallback((id: string) => {
    setUserImages((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearReferenceImages = useCallback(() => setUserImages([]), []);

  const setOutline = useCallback(
    (
      raw: string,
      pages: OutlinePage[],
      meta?: { requestedPageCount?: number | null; countWarning?: string; recordId?: string | null },
    ) =>
      patch((prev) => {
        const normalized = reindexPages(pages);
        const nextRaw = raw || syncRaw(normalized);
        return {
          ...prev,
          stage: 'outline',
          outlineStatus: 'done',
          outline: { raw: nextRaw, pages: normalized },
          savedRaw: meta?.recordId ? nextRaw : '',
          requestedPageCount: meta?.requestedPageCount ?? null,
          outlineWarning: meta?.countWarning || '',
          recordId: meta?.recordId ?? prev.recordId,
          lastSavedAt: meta?.recordId ? new Date().toISOString() : prev.lastSavedAt,
          progress: emptyProgress(),
          images: [],
          taskId: null,
          content: emptyContent(),
        };
      }),
    [patch],
  );

  const updatePage = useCallback(
    (index: number, content: string) =>
      patch((prev) => {
        const pages = prev.outline.pages.map((page) =>
          page.index === index ? { ...page, content } : page,
        );
        return { ...prev, outline: { raw: syncRaw(pages), pages } };
      }),
    [patch],
  );

  const updatePageType = useCallback(
    (index: number, type: string) =>
      patch((prev) => {
        const pages = prev.outline.pages.map((page) =>
          page.index === index ? { ...page, type } : page,
        );
        return { ...prev, outline: { raw: syncRaw(pages), pages } };
      }),
    [patch],
  );

  const addPage = useCallback(
    (type = 'content', content = '') =>
      patch((prev) => {
        const pages = reindexPages([
          ...prev.outline.pages,
          { index: prev.outline.pages.length, type, content },
        ]);
        return { ...prev, outline: { raw: syncRaw(pages), pages } };
      }),
    [patch],
  );

  const insertPage = useCallback(
    (position: number, type = 'content') =>
      patch((prev) => {
        const pages = [...prev.outline.pages];
        const at = Math.max(0, Math.min(position, pages.length));
        pages.splice(at, 0, { index: at, type, content: '' });
        const next = reindexPages(pages);
        return { ...prev, outline: { raw: syncRaw(next), pages: next } };
      }),
    [patch],
  );

  const deletePage = useCallback(
    (index: number) =>
      patch((prev) => {
        const pages = reindexPages(prev.outline.pages.filter((page) => page.index !== index));
        return { ...prev, outline: { raw: syncRaw(pages), pages } };
      }),
    [patch],
  );

  const movePage = useCallback(
    (from: number, to: number) =>
      patch((prev) => {
        const pages = [...prev.outline.pages];
        if (from < 0 || from >= pages.length) return prev;
        const [item] = pages.splice(from, 1);
        const at = Math.max(0, Math.min(to, pages.length));
        pages.splice(at, 0, item);
        const next = reindexPages(pages);
        return { ...prev, outline: { raw: syncRaw(next), pages: next } };
      }),
    [patch],
  );

  const startGeneration = useCallback(
    () =>
      patch((prev) => ({
        ...prev,
        stage: 'generating',
        progress: { current: 0, total: prev.outline.pages.length, status: 'generating' },
        images: prev.outline.pages.map((page) => ({
          index: page.index,
          url: '',
          status: 'queued' as ImageStatus,
        })),
        content: emptyContent(),
      })),
    [patch],
  );

  const updateProgress = useCallback(
    (index: number, status: ImageStatus, url?: string, error?: string) =>
      patch((prev) => {
        let current = prev.progress.current;
        const images = prev.images.map((image) => {
          if (image.index !== index) return image;
          if (status === 'done' && image.status !== 'done') current += 1;
          return {
            ...image,
            status,
            url: url || (status === 'done' ? image.url : ''),
            error: status === 'error' ? error || image.error : undefined,
          };
        });
        return {
          ...prev,
          images,
          progress: { ...prev.progress, current, status: 'generating' },
        };
      }),
    [patch],
  );

  const updateImage = useCallback(
    (index: number, url: string) =>
      patch((prev) => ({
        ...prev,
        images: prev.images.map((image) =>
          image.index === index
            ? { ...image, url: url ? withCacheBust(url) : '', status: url ? 'done' : 'error' }
            : image,
        ),
      })),
    [patch],
  );

  const setImageRetrying = useCallback(
    (index: number) =>
      patch((prev) => ({
        ...prev,
        images: prev.images.map((image) =>
          image.index === index && image.status === 'error'
            ? { ...image, status: 'retrying', error: undefined }
            : image,
        ),
      })),
    [patch],
  );

  const finishGeneration = useCallback(
    (taskId?: string | null) =>
      patch((prev) => ({
        ...prev,
        stage: 'result',
        taskId: taskId ?? prev.taskId,
        progress: {
          ...prev.progress,
          status: 'done',
          current: prev.progress.total || prev.images.length,
        },
      })),
    [patch],
  );

  /** 统一处理 SSE 帧 → store 变更；返回是否收到终止事件 */
  const applyEvent = useCallback(
    (event: ImageTextEvent, fallbackTaskId: string | null): { finished: boolean; fatal: string } => {
      let finished = false;
      let fatal = '';
      const taskId = event.task_id || fallbackTaskId;

      if (event.type === 'progress') {
        if (event.index != null) {
          const url = resolveImageUrl(taskId, event);
          updateProgress(
            event.index,
            event.status === 'done' ? 'done' : event.status === 'error' ? 'error' : 'generating',
            url || undefined,
            event.message || event.error,
          );
        }
      } else if (event.type === 'complete' && event.index != null) {
        const url = resolveImageUrl(taskId, event);
        if (url) updateImage(event.index, url);
        updateProgress(event.index, 'done', url);
      } else if (event.type === 'error' && event.index != null) {
        updateProgress(
          event.index,
          'error',
          '',
          event.message || event.error || '图片生成失败',
        );
      } else if (event.type === 'retry_start') {
        setStreamError('');
      } else if (event.type === 'finish' || event.type === 'retry_finish') {
        if (taskId) patch((prev) => ({ ...prev, taskId }));
        if (event.record_id) setRecordId(String(event.record_id));
        if (event.type === 'finish') {
          finishGeneration(taskId);
          finished = true;
        }
      } else if (event.type === 'fatal') {
        fatal = event.error || event.message || '生成过程中发生致命错误';
        setStreamError(fatal);
      }
      return { finished, fatal };
    },
    [finishGeneration, patch, setRecordId, updateImage, updateProgress],
  );

  const runGeneration = useCallback(
    async (options?: { referenceImages?: RefImage[] }) => {
      const prev = stateRef.current;
      if (runningRef.current) return;
      if (!prev.outline.pages.length) return;

      runningRef.current = true;
      setStreaming(true);
      setStreamError('');
      const refs = options?.referenceImages ?? userImagesRef.current;
      const base64Images = refs.map((item) => item.dataUrl).filter(Boolean);

      startGeneration();

      let fatal = '';
      let gotFinish = false;
      try {
        await streamGenerateImages(
          {
            topic: prev.topic || '未命名作品',
            userTopic: prev.topic,
            fullOutline: prev.outline.raw || syncRaw(prev.outline.pages),
            style: prev.selectedStyle,
            platform: prev.platform,
            pages: prev.outline.pages,
            images: base64Images,
            taskId: prev.taskId || undefined,
            recordId: prev.recordId || undefined,
          },
          (event) => {
            const result = applyEvent(event, prev.taskId);
            if (result.finished) gotFinish = true;
            if (result.fatal) fatal = result.fatal;
          },
        );
        if (!gotFinish) {
          // 流断了但没收到 finish：把未完成的页全部置错，避免卡在生成中
          patch((cur) => ({
            ...cur,
            images: cur.images.map((image) =>
              image.status === 'done' ? image : { ...image, status: 'error', error: fatal || '生成连接已中断' },
            ),
            progress: { ...cur.progress, status: 'done' },
          }));
          if (!fatal) setStreamError('生成连接已中断，请重试或回到大纲页继续生成');
        }
        // 落库：状态 + 封面（与 RedInk finish 后写历史一致）
        const rid = stateRef.current.recordId;
        if (rid) {
          const doneImages = stateRef.current.images.filter((image) => image.status === 'done');
          const failed = stateRef.current.images.some(
            (image) => image.status === 'error' || image.status === 'retrying',
          );
          const status = doneImages.length === 0 ? 'error' : failed ? 'partial' : 'completed';
          try {
            await updateImageTextRecord(rid, {
              status,
              thumbnail: filenameOf(doneImages[0]?.url) || undefined,
              images: {
                task_id: stateRef.current.taskId || '',
                generated: stateRef.current.images.map((image) => filenameOf(image.url)),
              },
            });
          } catch {
            // 历史回写失败不打断流程，后端 finish 已落库
          }
        }
      } catch (err) {
        const message = (err as Error).message || '生成失败';
        setStreamError(message);
        patch((cur) => ({
          ...cur,
          images: cur.images.map((image) =>
            image.status === 'done' ? image : { ...image, status: 'error', error: message },
          ),
          progress: { ...cur.progress, status: 'done' },
        }));
      } finally {
        runningRef.current = false;
        setStreaming(false);
      }
    },
    [applyEvent, patch, startGeneration],
  );

  const retrySingleImage = useCallback(
    async (index: number) => {
      const prev = stateRef.current;
      if (!prev.taskId) {
        setStreamError('无法重试：缺少任务ID');
        return;
      }
      const page = prev.outline.pages.find((item) => item.index === index);
      if (!page) return;
      setImageRetrying(index);
      setStreamError('');
      setStreaming(true);
      try {
        await streamRetryImage(
          {
            taskId: prev.taskId,
            page,
            useReference: true,
            fullOutline: prev.outline.raw,
            userTopic: prev.topic,
            recordId: prev.recordId || undefined,
          },
          (event) => {
            applyEvent(event, prev.taskId);
          },
        );
      } catch (err) {
        const message = (err as Error).message || '重试失败';
        setStreamError(message);
        patch((cur) => ({
          ...cur,
          images: cur.images.map((image) =>
            image.index === index ? { ...image, status: 'error', error: message } : image,
          ),
        }));
      } finally {
        setStreaming(false);
      }
    },
    [applyEvent, patch, setImageRetrying],
  );

  const retryFailedImages = useCallback(async () => {
    const prev = stateRef.current;
    if (!prev.taskId) {
      setStreamError('无法批量重试：缺少任务ID');
      return;
    }
    const failed = prev.images.filter((image) => image.status === 'error');
    if (!failed.length) return;
    // RedInk store.getFailedPages()：失败序号映射回大纲页，随请求发给后端
    const failedIndexes = new Set(failed.map((image) => image.index));
    const failedPages = prev.outline.pages.filter((page) => failedIndexes.has(page.index));
    setStreaming(true);
    setStreamError('');
    patch((cur) => ({
      ...cur,
      images: cur.images.map((image) =>
        image.status === 'error' ? { ...image, status: 'retrying', error: undefined } : image,
      ),
    }));
    try {
      await streamRetryFailedImages(
        { taskId: prev.taskId, pages: failedPages, recordId: prev.recordId || undefined },
        (event) => {
          applyEvent(event, prev.taskId);
        },
      );
      patch((cur) => ({
        ...cur,
        progress: {
          ...cur.progress,
          current: cur.images.filter((image) => image.status === 'done').length,
        },
      }));
    } catch (err) {
      const message = (err as Error).message || '批量重试失败';
      setStreamError(message);
      patch((cur) => ({
        ...cur,
        images: cur.images.map((image) =>
          image.status === 'retrying' ? { ...image, status: 'error', error: message } : image,
        ),
      }));
    } finally {
      setStreaming(false);
    }
  }, [applyEvent, patch]);

  const startContentGeneration = useCallback(
    () => patch((prev) => ({ ...prev, content: { ...prev.content, status: 'generating', error: undefined } })),
    [patch],
  );
  const setContent = useCallback(
    (result: { titles: string[]; copywriting: string; tags: string[] }) =>
      patch((prev) => ({ ...prev, content: { ...result, status: 'done' } })),
    [patch],
  );
  const setContentError = useCallback(
    (message: string) =>
      patch((prev) => ({ ...prev, content: { ...prev.content, status: 'error', error: message } })),
    [patch],
  );
  const clearContent = useCallback(
    () => patch((prev) => ({ ...prev, content: emptyContent() })),
    [patch],
  );

  const generateContent = useCallback(async (): Promise<boolean> => {
    const prev = stateRef.current;
    if (!prev.outline.raw) {
      setContentError('请先生成大纲');
      return false;
    }
    startContentGeneration();
    try {
      const result: ContentResult = await generateImageTextContent({
        topic: prev.topic,
        outline: prev.outline.raw,
        platform: prev.platform,
        recordId: prev.recordId || undefined,
        save: true,
      });
      setContent({
        titles: result.titles || [],
        copywriting: result.copywriting || '',
        tags: result.tags || [],
      });
      if (result.record_id) setRecordId(String(result.record_id));
      return true;
    } catch (err) {
      setContentError((err as Error).message || '正文生成失败');
      return false;
    }
  }, [setContent, setContentError, setRecordId, startContentGeneration]);

  const reset = useCallback(() => {
    persist(defaultState());
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    setState(defaultState());
    setUserImages([]);
    setStreamError('');
  }, [persist]);

  const hydrateFromRecord = useCallback(
    (input: Parameters<ImageTextContextValue['hydrateFromRecord']>[0]) => {
      const pages = reindexPages(
        (input.pages || input.outline?.pages || []).map((page) => ({
          ...page,
          type: page.type || 'content',
          content: page.content ?? '',
        })),
      );
      const raw = input.outline?.raw || syncRaw(pages);
      const taskId = input.taskId || '';
      const images: GeneratedImage[] = pages.map((page) => {
        const hit = (input.images || []).find((item) => Number(item.index) === page.index);
        return {
          index: page.index,
          url: hit?.filename && taskId
            ? `/api/image-text/images/${encodeURIComponent(taskId)}/${encodeURIComponent(hit.filename)}`
            : '',
          status: hit?.filename ? 'done' : 'queued',
        };
      });
      const contentState: ContentState = {
        titles: input.content?.titles || [],
        copywriting: input.content?.copywriting || '',
        tags: input.content?.tags || [],
        status: input.content?.copywriting || input.content?.titles?.length ? 'done' : 'idle',
      };
      const doneCount = images.filter((image) => image.status === 'done').length;
      const next: PersistedState = {
        ...defaultState(),
        stage: doneCount >= pages.length && pages.length > 0 ? 'result' : 'generating',
        topic: input.topic || '',
        outline: { raw, pages },
        progress: {
          current: doneCount,
          total: pages.length,
          status: doneCount >= pages.length && pages.length > 0 ? 'done' : 'generating',
        },
        images,
        taskId: taskId || null,
        recordId: input.recordId,
        content: contentState,
        outlineStatus: pages.length ? 'done' : 'idle',
        lastSavedAt: new Date().toISOString(),
        savedRaw: raw,
        requestedPageCount: input.pageCount ?? pages.length,
        outlineWarning: '',
        selectedStyle: input.style || '',
        platform: input.platform || 'xiaohongshu',
      };
      persist(next);
      setState(next);
      setUserImages([]);
    },
    [persist],
  );

  const hasUnsavedChanges = useCallback(() => {
    const prev = stateRef.current;
    if (!prev.outline.pages.length) return false;
    return prev.outline.raw !== prev.savedRaw;
  }, []);

  const value = useMemo<ImageTextContextValue>(
    () => ({
      stage: state.stage,
      topic: state.topic,
      outline: state.outline,
      pages: state.outline.pages,
      progress: state.progress,
      images: state.images,
      taskId: state.taskId,
      recordId: state.recordId,
      content: state.content,
      outlineStatus: state.outlineStatus,
      lastSavedAt: state.lastSavedAt,
      selectedStyle: state.selectedStyle,
      platform: state.platform,
      requestedPageCount: state.requestedPageCount,
      outlineWarning: state.outlineWarning,
      userImages,
      streaming,
      streamError,

      setTopic,
      setSelectedStyle,
      setPlatform,
      addReferenceImages,
      removeReferenceImage,
      clearReferenceImages,
      setOutlineStatus,
      setOutline,

      updatePage,
      updatePageType,
      addPage,
      insertPage,
      deletePage,
      movePage,

      startGeneration,
      updateProgress,
      updateImage,
      setImageRetrying,
      finishGeneration,
      runGeneration,
      retrySingleImage,
      retryFailedImages,

      startContentGeneration,
      setContent,
      setContentError,
      clearContent,
      generateContent,

      setRecordId,
      markSaved,
      hasUnsavedChanges,
      saveToStorage: () => persist(stateRef.current),
      reset,
      hydrateFromRecord,
    }),
    [
      state,
      userImages,
      streaming,
      streamError,
      setTopic,
      setSelectedStyle,
      setPlatform,
      addReferenceImages,
      removeReferenceImage,
      clearReferenceImages,
      setOutlineStatus,
      setOutline,
      updatePage,
      updatePageType,
      addPage,
      insertPage,
      deletePage,
      movePage,
      startGeneration,
      updateProgress,
      updateImage,
      setImageRetrying,
      finishGeneration,
      runGeneration,
      retrySingleImage,
      retryFailedImages,
      startContentGeneration,
      setContent,
      setContentError,
      clearContent,
      generateContent,
      setRecordId,
      markSaved,
      hasUnsavedChanges,
      persist,
      reset,
      hydrateFromRecord,
    ],
  );

  return <ImageTextContext.Provider value={value}>{children}</ImageTextContext.Provider>;
}

/** 单页状态便捷映射，供出图/结果页渲染 */
export function toPageState(image?: GeneratedImage): PageImageState {
  if (!image) return { index: -1, status: 'idle' };
  const status =
    image.status === 'done' || image.status === 'error'
      ? image.status
      : image.status === 'generating' || image.status === 'retrying'
        ? 'generating'
        : 'idle';
  return {
    index: image.index,
    status,
    imageUrl: image.url || null,
    filename: filenameOf(image.url) || null,
    message: image.error,
  };
}
