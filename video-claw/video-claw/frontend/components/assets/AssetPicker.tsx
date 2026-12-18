'use client';

import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Film, ImageIcon, Loader2, Music, Search, Wallet, X } from 'lucide-react';
import { fetchAssets, type AssetCategory, type AssetItem } from '@/lib/workflowApi';

const FILTERS: Array<{ key: AssetCategory | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'character', label: '人物' },
  { key: 'prop', label: '物品' },
  { key: 'scene', label: '场景' },
  { key: 'other', label: '其他' },
];

export default function AssetPicker({
  open,
  onClose,
  onSelect,
  accept = 'all',
  title = '从资产库选择',
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (asset: AssetItem) => void;
  accept?: 'image' | 'video' | 'audio' | 'all';
  title?: string;
}) {
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [category, setCategory] = useState<AssetCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    fetchAssets('all')
      .then(data => {
        if (active) setAssets(data.items || []);
      })
      .catch(() => {
        if (active) setAssets([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return assets.filter(asset => {
      if (accept !== 'all' && asset.kind !== accept) return false;
      if (category !== 'all' && asset.category !== category) return false;
      if (needle) {
        return (
          asset.name.toLowerCase().includes(needle)
          || asset.id.toLowerCase().includes(needle)
          || (asset.description || '').toLowerCase().includes(needle)
        );
      }
      return true;
    });
  }, [assets, accept, category, query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 px-4">
      <div className="flex max-h-[82vh] w-full max-w-3xl flex-col rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-base font-semibold text-gray-900">{title}</h3>
            <p className="mt-0.5 text-xs text-gray-500">选择资产后可直接作为参考图或素材使用。</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="text-gray-400 hover:text-gray-600">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {FILTERS.map(item => (
            <button
              key={item.key}
              type="button"
              onClick={() => setCategory(item.key)}
              className={clsx(
                'rounded-lg border px-2.5 py-1 text-[12px] font-medium transition',
                category === item.key
                  ? 'border-blue-200 bg-blue-50 text-blue-600'
                  : 'border-gray-200 bg-white text-gray-500 hover:border-blue-200',
              )}
            >
              {item.label}
            </button>
          ))}
          <div className="relative ml-auto w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索资产"
              className="w-full rounded-lg border border-gray-200 py-1.5 pl-8 pr-2 text-[12px] text-gray-700 outline-none focus:border-blue-300"
            />
          </div>
        </div>

        <div className="mt-3 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 text-sm text-gray-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载资产…
            </div>
          ) : filtered.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {filtered.map(asset => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => onSelect(asset)}
                  className="group overflow-hidden rounded-xl border border-gray-200 bg-white text-left transition hover:border-blue-300 hover:shadow-sm"
                >
                  <div className="relative h-28 bg-gray-50">
                    {asset.kind === 'image' ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={asset.url} alt={asset.name} className="h-full w-full object-cover" />
                    ) : asset.kind === 'video' ? (
                      <video src={asset.url} muted className="h-full w-full bg-black object-cover" />
                    ) : asset.kind === 'audio' ? (
                      <div className="flex h-full w-full items-center justify-center text-gray-300">
                        <Music className="h-7 w-7" />
                      </div>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-gray-300">
                        <Wallet className="h-7 w-7" />
                      </div>
                    )}
                    <span className="absolute left-1.5 top-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {asset.id}
                    </span>
                  </div>
                  <div className="p-2">
                    <p className="truncate text-[12px] font-medium text-gray-800">{asset.name}</p>
                    <p className="mt-0.5 flex items-center gap-1 text-[10px] text-gray-400">
                      {asset.kind === 'image' ? <ImageIcon className="h-3 w-3" /> : <Film className="h-3 w-3" />}
                      {asset.category_label}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-gray-400">
              <Wallet className="h-7 w-7 text-gray-300" />
              暂无可用资产，请先在「我的资产」中上传或添加
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
