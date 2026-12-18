'use client';

/**
 * 图文创作 · 我的创作（历史作品）
 * 逐字移植自 RedInk frontend/src/views/HistoryView.vue（template + script setup），
 * 并把 components/history/StatsOverview.vue 的三个统计卡片按源码结构内联在本文件里
 * （本任务只允许改动 4 个组件文件，StatsOverview 不是其中之一）。
 *
 * 与源码一一对应的部分：
 * - 页头 h1「我的创作」；统计概览 v-if="stats"：总作品数 / 多图模式 / 我有产品；
 * - 工具栏：tab「多图模式」「我有产品」（默认多图模式）+ 搜索框 `搜索标题...`，回车触发搜索（源码无防抖）；
 * - 加载中 spinner；空态 `暂无相关记录` + `去创建一个新的作品吧`；
 * - `.gallery-grid` = repeat(auto-fill, minmax(200px, 1fr)) / gap 20px；分页 v-if="totalPages > 1"；
 * - 列表取 getHistoryList(1, 100) → fetchImageTextHistory({page:1, pageSize:100})，
 *   多图模式过滤条件 `record.title !== '产品营销文案' && record.page_count > 0`，
 *   该条件在 loadData（列表）、handleSearch（搜索）、calculateStats（多图统计）三处都应用；
 *   totalPages 源码固定为 1（客户端过滤），changePage 仍按源码调 loadData()；
 * - loadRecord（卡片「编辑」）：回填大纲/图片后，状态为生成中/排队中且有大纲 → 出图页，否则 → 大纲页；
 *   viewImages（卡片「预览」）：未完成走 loadRecord，完成则打开画廊；
 * - confirmDelete：`confirm('确定删除吗？')` → 删除 → loadData() + loadStats()；
 * - regenerateHistoryImage：缺 task_id 时 `无法重新生成：缺少任务信息`，失败时
 *   `重新生成失败: ` + (error || '未知错误') / `重新生成失败: ` + String(e)，成功后写回 updateImageTextRecord；
 * - downloadImage / downloadAllImages：无 task_id 时 `该记录没有关联的图片`，异常 `保存失败: ` + String(e)；
 * - 轮询 3000ms，存在 generating / queued 记录时静默刷新列表。
 *
 * 无法 1:1 适配的点（详见行内注释）：RedInk 的 taskQueue（内存任务队列）在本仓库没有对应实现；
 * 下载改为浏览器另存（本仓库没有 saveImageToDownloads 落盘接口）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import PageHeader from '@/components/ui/PageHeader';
import {
  FileText,
  Image as ImageIcon,
  Loader2,
  Package,
  Briefcase,
  Search,
} from 'lucide-react';
import GalleryCard from './GalleryCard';
import RecordDetailModal from './RecordDetailModal';
import OutlineModal from './OutlineModal';
import { useImageText } from './ImageTextProvider';
import {
  deleteImageTextRecord,
  fetchImageTextHistory,
  fetchImageTextHistoryStats,
  fetchImageTextRecord,
  imageTextDownloadUrl,
  imageTextImageUrl,
  regenerateImage,
  searchImageTextHistory,
  updateImageTextRecord,
  type HistoryStats,
  type ImageTextRecord,
  type OutlinePage,
} from '@/lib/imageTextApi';

/** 源码 getHistoryList(1, 100)：一次取满，客户端再按 tab 过滤 */
const PAGE_SIZE = 100;
/** 源码 onMounted 里的轮询间隔 */
const POLL_INTERVAL = 3000;
/** 源码判定「我有产品」模式的固定标题 */
const PRODUCT_TITLE = '产品营销文案';

const OUTLINE_ROUTE = '/pipelines/image-text/outline';
const GENERATE_ROUTE = '/pipelines/image-text/generate';

type TabKey = 'multi-image' | 'product';

/** 源码多图模式条件 */
function isMultiImage(record: ImageTextRecord): boolean {
  return record.title !== PRODUCT_TITLE && (record.page_count ?? 0) > 0;
}

/** 源码我有产品模式条件 */
function isProduct(record: ImageTextRecord): boolean {
  return record.title === PRODUCT_TITLE;
}

/** 源码按 currentTab 过滤 */
function filterByTab(list: ImageTextRecord[], tab: TabKey): ImageTextRecord[] {
  if (tab === 'multi-image') return list.filter(isMultiImage);
  if (tab === 'product') return list.filter(isProduct);
  return list;
}

/** 源码 record.outline.pages */
function pagesOf(record: ImageTextRecord): OutlinePage[] {
  return (record.outline?.pages || record.pages || []) as OutlinePage[];
}

/** 源码 record.images.generated：摊平列表还原成按页码对齐的位置数组 */
function generatedOf(record: ImageTextRecord): string[] {
  const list = Array.isArray(record.images) ? record.images : [];
  const byIndex = new Map<number, string>();
  list.forEach((item, position) => {
    if (!item?.filename) return;
    const index = Number(item.index);
    byIndex.set(Number.isNaN(index) ? position : index, item.filename);
  });
  const length = Math.max(pagesOf(record).length, record.page_count ?? 0, byIndex.size);
  return Array.from({ length }, (_, index) => byIndex.get(index) || '');
}

/**
 * 源码 saveImageToDownloads / saveZipToDownloads 由后端落盘并返回路径，
 * 本仓库只有浏览器直链，因此改为 fetch 成 blob 后触发另存。
 */
async function saveToDownloads(url: string, filename: string): Promise<void> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const blob = await resp.blob();
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(href);
}

interface HistoryStepProps {
  /** 源码 route.params.id：带记录 ID 进入时自动打开画廊 */
  recordId?: string;
  /** 卡片「编辑」入口：直接走大纲回填 + 跳转，而不是打开画廊 */
  editOutline?: boolean;
}

export default function HistoryStep({ recordId = '', editOutline = false }: HistoryStepProps) {
  const router = useRouter();
  const { hydrateFromRecord } = useImageText();

  const [records, setRecords] = useState<ImageTextRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<HistoryStats | null>(null);
  const [currentTab, setCurrentTab] = useState<TabKey>('multi-image');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [multiImageCount, setMultiImageCount] = useState(0);
  const [productCount, setProductCount] = useState(0);

  const [viewingRecord, setViewingRecord] = useState<ImageTextRecord | null>(null);
  const [regeneratingImages, setRegeneratingImages] = useState<Set<number>>(new Set());
  const [showOutlineModal, setShowOutlineModal] = useState(false);

  const tabRef = useRef<TabKey>(currentTab);
  const recordsRef = useRef<ImageTextRecord[]>(records);
  useEffect(() => {
    tabRef.current = currentTab;
  }, [currentTab]);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  /** 源码 calculateStats：两种模式的数量都基于同一份全量记录 */
  const calculateStats = useCallback((all: ImageTextRecord[]) => {
    setMultiImageCount(all.filter(isMultiImage).length);
    setProductCount(all.filter(isProduct).length);
  }, []);

  /** 源码 loadData(silent) */
  const loadData = useCallback(
    async (silent = false, tab?: TabKey) => {
      const activeTab = tab ?? tabRef.current;
      if (!silent) setLoading(true);
      try {
        const res = await fetchImageTextHistory({ page: 1, pageSize: PAGE_SIZE });
        const list = res.records || [];
        setRecords(filterByTab(list, activeTab));
        setTotalPages(1); // 由于是客户端过滤，设置为1
        calculateStats(list);
      } catch (e) {
        console.error(e);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [calculateStats],
  );

  /** 源码 loadStats：/history/stats 的 total + 全量列表算出两种模式的数量 */
  const loadStats = useCallback(async () => {
    try {
      const res = await fetchImageTextHistoryStats();
      setStats(res);
      const all = await fetchImageTextHistory({ page: 1, pageSize: PAGE_SIZE });
      calculateStats(all.records || []);
    } catch {
      // 源码同样忽略统计失败
    }
  }, [calculateStats]);

  /** 源码 switchTab */
  const switchTab = useCallback(
    (tab: TabKey) => {
      setCurrentTab(tab);
      tabRef.current = tab;
      setCurrentPage(1);
      void loadData(false, tab);
    },
    [loadData],
  );

  /** 源码 loadRecord：回填流程状态后跳大纲页 / 出图页 */
  const loadRecord = useCallback(
    async (id: string) => {
      try {
        const record = await fetchImageTextRecord(id);
        const pages = pagesOf(record);
        hydrateFromRecord({
          recordId: record.id,
          taskId: record.task_id || record.id,
          topic: record.title,
          outline: { raw: record.outline?.raw || record.full_outline || '', pages },
          images: Array.isArray(record.images) ? record.images : [],
          content: record.content,
          status: record.status,
          platform: record.platform,
          style: record.style,
          pageCount: record.page_count,
        });
        // 源码第 1 步（该记录已有运行中任务 → 直接进执行界面）依赖 taskQueue，本仓库无对应实现，跳过。
        // 2. 后端状态仍是生成中/排队中：断点续传，进入执行界面
        if ((record.status === 'generating' || record.status === 'queued') && pages.length > 0) {
          router.push(GENERATE_ROUTE);
          return;
        }
        router.push(OUTLINE_ROUTE);
      } catch (e) {
        console.error(e);
      }
    },
    [hydrateFromRecord, router],
  );

  /** 源码 viewImages */
  const viewImages = useCallback(
    async (id: string) => {
      try {
        const record = await fetchImageTextRecord(id);
        const unfinished = record.status === 'generating' || record.status === 'queued';
        if (unfinished) {
          await loadRecord(id);
          return;
        }
        setViewingRecord(record);
      } catch (e) {
        console.error(e);
      }
    },
    [loadRecord],
  );

  /** 源码 handleSearch：空关键词回到列表，否则 /history/search 后按 tab 过滤 */
  const handleSearch = useCallback(async () => {
    const keyword = searchKeyword.trim();
    if (!keyword) {
      await loadData();
      return;
    }
    setLoading(true);
    try {
      const list = await searchImageTextHistory(keyword);
      setRecords(filterByTab(list, tabRef.current));
      setTotalPages(1);
    } catch {
      // 源码忽略搜索失败
    } finally {
      setLoading(false);
    }
  }, [loadData, searchKeyword]);

  /** 源码 closeGallery */
  const closeGallery = useCallback(() => {
    setViewingRecord(null);
    setShowOutlineModal(false);
  }, []);

  /** 源码 confirmDelete */
  const confirmDelete = useCallback(
    async (record: ImageTextRecord) => {
      if (!window.confirm('确定删除吗？')) return;
      try {
        await deleteImageTextRecord(record.id);
        void loadData();
        void loadStats();
      } catch (e) {
        console.error(e);
      }
    },
    [loadData, loadStats],
  );

  /** 源码 changePage */
  const changePage = useCallback(
    (page: number) => {
      setCurrentPage(page);
      void loadData();
    },
    [loadData],
  );

  const markRegenerating = useCallback((index: number, active: boolean) => {
    setRegeneratingImages((previous) => {
      const next = new Set(previous);
      if (active) next.add(index);
      else next.delete(index);
      return next;
    });
  }, []);

  /** 源码 regenerateHistoryImage */
  const regenerateHistoryImage = useCallback(
    async (index: number) => {
      const record = viewingRecord;
      if (!record || !record.task_id) {
        alert('无法重新生成：缺少任务信息');
        return;
      }
      const pages = pagesOf(record);
      const page = pages[index];
      if (!page) return;

      markRegenerating(index, true);
      try {
        const result = await regenerateImage({
          taskId: record.task_id,
          page,
          useReference: true,
          fullOutline: record.outline?.raw || '',
          userTopic: record.title || '',
          recordId: record.id,
        });
        if (result.success && result.image_url) {
          const filename = result.image_url.split('/').pop() || '';
          const generated = generatedOf(record);
          generated[index] = filename;
          setViewingRecord({
            ...record,
            images: generated
              .map((name, position) => ({ index: position, filename: name }))
              .filter((item) => item.filename),
          });
          await updateImageTextRecord(record.id, {
            images: { task_id: record.task_id, generated },
          });
          markRegenerating(index, false);
        } else {
          markRegenerating(index, false);
          const error = (result as unknown as { error?: string }).error;
          alert('重新生成失败: ' + (error || '未知错误'));
        }
      } catch (e) {
        markRegenerating(index, false);
        alert('重新生成失败: ' + String(e));
      }
    },
    [markRegenerating, viewingRecord],
  );

  /** 源码 downloadImage */
  const downloadImage = useCallback(
    async (filename: string) => {
      if (!viewingRecord) return;
      const taskId = viewingRecord.task_id;
      if (!taskId) {
        alert('该记录没有关联的图片');
        return;
      }
      try {
        await saveToDownloads(imageTextImageUrl(taskId, filename), filename);
      } catch (e) {
        alert('保存失败: ' + String(e));
      }
    },
    [viewingRecord],
  );

  /** 源码 downloadAllImages */
  const downloadAllImages = useCallback(async () => {
    if (!viewingRecord) return;
    try {
      await saveToDownloads(
        imageTextDownloadUrl(viewingRecord.id),
        `${viewingRecord.title || viewingRecord.id}.zip`,
      );
    } catch (e) {
      alert('保存失败: ' + String(e));
    }
  }, [viewingRecord]);

  // 源码 onMounted / onUnmounted
  useEffect(() => {
    void (async () => {
      await loadData();
      await loadStats();
      if (recordId) {
        if (editOutline) await loadRecord(recordId);
        else await viewImages(recordId);
      }
    })();

    const pollTimer = window.setInterval(() => {
      // 源码 hasUnfinishedRecords 还包含 taskQueue.isBusy，本仓库无内存队列，只看记录状态
      const unfinished = recordsRef.current.some(
        (item) => item.status === 'generating' || item.status === 'queued',
      );
      if (unfinished) void loadData(true);
    }, POLL_INTERVAL);

    return () => window.clearInterval(pollTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="relative z-[1] mx-auto w-full max-w-[1200px] flex-1 px-5 pb-20 pt-8 sm:px-8">
      {/* 页头 */}
      <PageHeader
        className="mx-auto mb-8 w-full max-w-[1000px]"
        icon={ImageIcon}
        eyebrow="图文工作台"
        title="我的创作"
      />

      {/* 统计概览（StatsOverview） */}
      {stats ? (
        <div className="mb-8 grid grid-cols-1 gap-5 sm:grid-cols-3">
          <div className="glass-panel flex items-center gap-4 rounded-2xl p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1890ff]/15 text-[#69b7ff]">
              <FileText className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h4 className="text-[13px] text-white/55">总作品数</h4>
              <div className="text-[28px] font-semibold leading-tight text-white">
                {stats.total || 0}
              </div>
            </div>
          </div>
          <div className="glass-panel flex items-center gap-4 rounded-2xl p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#52c41a]/15 text-[#95de64]">
              <ImageIcon className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h4 className="text-[13px] text-white/55">多图模式</h4>
              <div className="text-[28px] font-semibold leading-tight text-white">
                {multiImageCount || 0}
              </div>
            </div>
          </div>
          <div className="glass-panel flex items-center gap-4 rounded-2xl p-5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#fa8c16]/15 text-[#ffa940]">
              <Briefcase className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h4 className="text-[13px] text-white/55">我有产品</h4>
              <div className="text-[28px] font-semibold leading-tight text-white">
                {productCount || 0}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* 工具栏：标签页 + 搜索 */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-white/10">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => switchTab('multi-image')}
            className={`-mb-px border-b-2 px-0 py-2.5 text-[13px] transition ${
              currentTab === 'multi-image'
                ? 'border-[#ff2d55] font-medium text-white'
                : 'border-transparent text-white/70 hover:text-white'
            }`}
          >
            多图模式
          </button>
          <button
            type="button"
            onClick={() => switchTab('product')}
            className={`-mb-px border-b-2 px-0 py-2.5 text-[13px] transition ${
              currentTab === 'product'
                ? 'border-[#ff2d55] font-medium text-white'
                : 'border-transparent text-white/70 hover:text-white'
            }`}
          >
            我有产品
          </button>
        </div>

        <div className="relative mb-2.5 w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60" />
          <input
            value={searchKeyword}
            onChange={(event) => setSearchKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleSearch();
            }}
            type="text"
            placeholder="搜索标题..."
            className="glass-field w-full rounded-full border border-white/[0.18] py-2 pl-9 pr-3 text-[13px] text-white outline-none transition placeholder:text-white/60 focus:border-white/30"
          />
        </div>
      </div>

      {/* 内容区 */}
      {loading ? (
        <div className="flex justify-center py-24 text-white/60">
          <Loader2 className="h-8 w-8 animate-spin" />
        </div>
      ) : records.length === 0 ? (
        <div className="py-20 text-center text-white/80">
          <div className="mb-3 flex justify-center opacity-50">
            <Package className="h-16 w-16" strokeWidth={1} />
          </div>
          <h3 className="text-[18px] font-semibold text-white">暂无相关记录</h3>
          <p className="mt-2 text-[13px] text-white/60">去创建一个新的作品吧</p>
        </div>
      ) : (
        <div className="mb-10 grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5">
          {records.map((record) => (
            <GalleryCard
              key={record.id}
              record={record}
              onPreview={viewImages}
              onEdit={loadRecord}
              onDelete={confirmDelete}
            />
          ))}
        </div>
      )}

      {/* 分页 */}
      {totalPages > 1 ? (
        <div className="mb-10 flex items-center justify-center gap-4">
          <button
            type="button"
            disabled={currentPage === 1}
            onClick={() => changePage(currentPage - 1)}
            className="rounded-lg border border-white/12 bg-white/[0.06] px-4 py-2 text-[13px] text-white/75 transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-[13px] text-white/60">
            {currentPage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={currentPage === totalPages}
            onClick={() => changePage(currentPage + 1)}
            className="rounded-lg border border-white/12 bg-white/[0.06] px-4 py-2 text-[13px] text-white/75 transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      ) : null}

      {/* 图片查看器 */}
      {viewingRecord ? (
        <RecordDetailModal
          record={viewingRecord}
          regeneratingImages={regeneratingImages}
          onClose={closeGallery}
          onShowOutline={() => setShowOutlineModal(true)}
          onRegenerate={regenerateHistoryImage}
          onDownload={downloadImage}
          onDownloadAll={downloadAllImages}
        />
      ) : null}

      {/* 大纲查看器 */}
      {showOutlineModal && viewingRecord ? (
        <OutlineModal pages={pagesOf(viewingRecord)} onClose={() => setShowOutlineModal(false)} />
      ) : null}
    </main>
  );
}
