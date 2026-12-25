'use client';

import clsx from 'clsx';

export interface VoiceOption {
  value: string;
  label?: string;
}

interface VoiceFieldProps {
  label?: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  options?: VoiceOption[];
  placeholder?: string;
  hint?: React.ReactNode;
  selectPlaceholder?: string;
  theme?: 'dark' | 'light';
  labelClassName?: string;
  className?: string;
  compact?: boolean;
  chips?: boolean;
  chipsLimit?: number;
}

/** 音色字段：下拉候选 + 手动输入 + 可见候选列表（解决 datalist 不易发现的问题）。 */
export default function VoiceField({
  label,
  value,
  onChange,
  options = [],
  placeholder = '选择或输入音色',
  hint,
  selectPlaceholder = '从下拉列表选择音色…',
  theme = 'dark',
  labelClassName,
  className,
  compact = false,
  chips = true,
  chipsLimit = 12,
}: VoiceFieldProps) {
  const items: VoiceOption[] = [];
  const seen = new Set<string>();
  for (const option of options) {
    const optionValue = (option.value || '').trim();
    if (!optionValue || seen.has(optionValue)) continue;
    seen.add(optionValue);
    items.push({ value: optionValue, label: option.label || optionValue });
  }
  const known = items.some(item => item.value === value);
  const dark = theme !== 'light';
  const fieldClass = clsx(
    'w-full rounded-lg border outline-none transition',
    compact ? 'h-9 px-2 text-[12px]' : 'h-10 px-3 text-[13px]',
    dark
      ? 'border-white/10 bg-white/[0.04] text-white/80 placeholder:text-white/25 focus:border-[rgba(255,45,85,0.5)]'
      : 'border-gray-200 bg-white text-gray-700 placeholder:text-gray-400 focus:border-[rgba(255,45,85,0.5)]',
  );
  const labelClass = labelClassName || clsx(
    'text-[11px] font-medium',
    dark ? 'text-white/50' : 'text-gray-500',
  );
  const hintClass = dark ? 'text-[11px] leading-4 text-white/35' : 'text-[11px] leading-4 text-gray-400';
  const chipIdle = dark
    ? 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:text-white'
    : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900';
  const chipActive = dark
    ? 'border-[rgba(255,45,85,0.5)] bg-[rgba(255,45,85,0.16)] text-white'
    : 'border-[rgba(255,45,85,0.45)] bg-[rgba(255,45,85,0.08)] text-[#c9184a]';
  const showChips = chips && items.length > 0 && items.length <= chipsLimit;

  return (
    <div className={clsx('flex min-w-0 flex-col gap-1.5', className)}>
      {label && <span className={labelClass}>{label}</span>}
      {items.length > 0 && (
        <select
          aria-label={typeof label === 'string' ? `${label}（选择）` : '选择音色'}
          value={known ? value : ''}
          onChange={event => {
            if (event.target.value) onChange(event.target.value);
          }}
          className={fieldClass}
        >
          <option value="">
            {known || !value ? selectPlaceholder : '当前为自定义输入，可从列表重新选择'}
          </option>
          {items.map(item => (
            <option key={item.value} value={item.value}>
              {item.label || item.value}
            </option>
          ))}
        </select>
      )}
      <input
        aria-label={typeof label === 'string' ? `${label}（手动输入）` : '手动输入音色'}
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={placeholder}
        className={fieldClass}
      />
      {showChips && (
        <div className="flex flex-wrap gap-1.5">
          {items.map(item => {
            const active = item.value === value;
            return (
              <button
                key={item.value}
                type="button"
                title={item.value}
                aria-pressed={active}
                onClick={() => onChange(item.value)}
                className={clsx(
                  'rounded-full border px-2 py-0.5 text-[11px] transition',
                  active ? chipActive : chipIdle,
                )}
              >
                {item.label || item.value}
              </button>
            );
          })}
        </div>
      )}
      {hint && <span className={hintClass}>{hint}</span>}
    </div>
  );
}
