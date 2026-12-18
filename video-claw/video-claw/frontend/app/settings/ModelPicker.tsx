'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

// 模型选择器：输入框可直接编辑；下拉面板最多同时显示 5 项，超出滚动，不足 5 项全部展示
export function ModelPicker({
  value,
  options,
  placeholder,
  onChange,
  inputClassName = 'h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-blue-300',
}: {
  value: string;
  options: string[];
  placeholder?: string;
  onChange: (next: string) => void;
  inputClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const merged = Array.from(new Set([...options, value].filter(Boolean)));
  return (
    <div
      className="relative min-w-0"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={event => onChange(event.target.value)}
        onFocus={() => setOpen(true)}
        className={`${inputClassName} w-full pr-8`}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setOpen(current => !current)}
        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 transition hover:text-gray-600"
        aria-label="展开模型列表"
      >
        <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && merged.length > 0 && (
        <ul
          className="absolute z-30 mt-1 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
          style={{ maxHeight: `${Math.min(merged.length, 5) * 2.25 + 0.5}rem` }}
        >
          {merged.map(item => (
            <li key={item}>
              <button
                type="button"
                onClick={() => {
                  onChange(item);
                  setOpen(false);
                }}
                className={`flex h-9 w-full items-center truncate px-3 text-left text-xs transition ${
                  item === value ? 'bg-blue-50 text-blue-600' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                {item}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
