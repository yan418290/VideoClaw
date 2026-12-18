'use client';

import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Check, Loader2, PackagePlus, X } from 'lucide-react';
import { importAsset, type AssetCategory } from '@/lib/workflowApi';

const CATEGORY_OPTIONS: Array<{ key: AssetCategory; label: string }> = [
  { key: 'character', label: '人物' },
  { key: 'prop', label: '物品' },
  { key: 'scene', label: '场景' },
  { key: 'other', label: '其他' },
];

export default function AddToAssetButton({
  sourcePath,
  defaultName = '',
  defaultCategory = 'other',
  label = '存入资产',
  className,
  compact = false,
}: {
  sourcePath: string;
  defaultName?: string;
  defaultCategory?: AssetCategory;
  label?: string;
  className?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<AssetCategory>(defaultCategory);
  const [name, setName] = useState(defaultName);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setCategory(defaultCategory);
      setError('');
    }
  }, [open, defaultName, defaultCategory]);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 1800);
    return () => window.clearTimeout(timer);
  }, [done]);

  const submit = async () => {
    setSubmitting(true);
    setError('');
    try {
      await importAsset({
        source_path: sourcePath,
        category,
        name: name.trim() || defaultName || undefined,
        source: 'project',
        source_label: '创作产出',
      });
      setOpen(false);
      setDone(true);
    } catch (err: any) {
      setError(err?.message || '添加失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        title={label}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
        className={clsx(
          'inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white/95 text-[11px] font-medium text-gray-600 transition hover:border-blue-200 hover:text-blue-600',
          compact ? 'px-1.5 py-1' : 'px-2 py-1.5',
          done && 'border-green-200 text-green-600',
          className,
        )}
      >
        {done ? <Check className="h-3.5 w-3.5" /> : <PackagePlus className="h-3.5 w-3.5" />}
        {!compact && (done ? '已存入' : label)}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-4"
          onClick={event => event.stopPropagation()}
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-gray-900">存入我的资产</h3>
              <button type="button" onClick={() => setOpen(false)} aria-label="关闭" className="text-gray-400 hover:text-gray-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-3">
              <div>
                <label className="text-xs font-medium text-gray-500">资产分类</label>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {CATEGORY_OPTIONS.map(option => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setCategory(option.key)}
                      className={clsx(
                        'rounded-lg border px-2.5 py-1 text-[12px] font-medium transition',
                        category === option.key
                          ? 'border-blue-200 bg-blue-50 text-blue-600'
                          : 'border-gray-200 bg-white text-gray-500 hover:border-blue-200',
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500">资产名称</label>
                <input
                  value={name}
                  onChange={event => setName(event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-blue-300"
                />
              </div>
            </div>

            {error && <p className="mt-3 text-xs text-red-500">{error}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-xl border border-gray-200 px-4 py-2 text-sm text-gray-600 transition hover:bg-gray-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={submitting}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                存入资产
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
