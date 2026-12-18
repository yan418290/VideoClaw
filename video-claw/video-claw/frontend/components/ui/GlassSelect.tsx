"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import clsx from "clsx";

export interface GlassSelectOption {
  value: string;
  label: string;
  hint?: string;
  /** 悬浮预览图地址（如主题风格封面） */
  preview?: string;
}

export interface GlassSelectGroup {
  label?: string;
  options: GlassSelectOption[];
}

interface GlassSelectProps {
  value: string;
  onChange: (value: string) => void;
  options?: GlassSelectOption[];
  groups?: GlassSelectGroup[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
  panelClassName?: string;
  align?: "left" | "right";
  ariaLabel?: string;
  prefix?: React.ReactNode;
}

export default function GlassSelect({
  value,
  onChange,
  options,
  groups,
  placeholder = "请选择",
  disabled,
  className,
  buttonClassName,
  panelClassName,
  align = "left",
  ariaLabel,
  prefix,
}: GlassSelectProps) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const [hovered, setHovered] = useState<GlassSelectOption | null>(null);
  const [previewBroken, setPreviewBroken] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const prevValue = useRef(value);

  useEffect(() => {
    setHovered(null);
    setPreviewBroken(false);
  }, [open]);

  useEffect(() => {
    setPreviewBroken(false);
  }, [hovered?.preview]);

  // 值变化后强制收起，避免点击选择后面板残留
  useEffect(() => {
    if (prevValue.current !== value) {
      prevValue.current = value;
      setOpen(false);
    }
  }, [value]);

  // 触发按钮靠近视口底部时向上展开，避免面板被裁切
  useEffect(() => {
    if (!open) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    setDropUp(spaceBelow < 300 && rect.top > spaceBelow);
  }, [open]);

  const mergedGroups = useMemo<GlassSelectGroup[]>(() => {
    if (groups?.length) return groups;
    return [{ options: options ?? [] }];
  }, [groups, options]);

  const selected = useMemo(() => {
    for (const group of mergedGroups) {
      const hit = group.options.find((item) => item.value === value);
      if (hit) return hit;
    }
    return null;
  }, [mergedGroups, value]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={clsx("relative", className)}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        data-open={open}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={clsx(
          "glass-field flex w-full items-center justify-between gap-2 px-3 text-left text-[13px] font-medium",
          "disabled:cursor-not-allowed disabled:opacity-50",
          buttonClassName
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {prefix}
          <span className={clsx("truncate", selected || value ? "text-white" : "text-white/40")}>
            {selected?.label ?? (value || placeholder)}
          </span>
        </span>
        <ChevronDown
          className={clsx(
            "h-3.5 w-3.5 shrink-0 text-white/45 transition-transform duration-200",
            open && "rotate-180 text-white/80"
          )}
        />
      </button>

      {open && (
        <>
          <div
            role="listbox"
            className={clsx(
              "glass-menu absolute z-50 max-h-[min(18rem,calc(100vh-140px))] min-w-full overflow-y-auto rounded-2xl p-1.5",
              dropUp ? "bottom-[calc(100%+8px)] origin-bottom" : "top-[calc(100%+8px)] origin-top",
              align === "right" ? "right-0" : "left-0",
              panelClassName
            )}
          >
            {mergedGroups.map((group, groupIndex) => (
              <div key={`${group.label ?? "group"}-${groupIndex}`}>
                {group.label && (
                  <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/35">
                    {group.label}
                  </div>
                )}
                {group.options.map((option) => {
                  const active = option.value === value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setHovered(option.preview ? option : null)}
                      onFocus={() => setHovered(option.preview ? option : null)}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onChange(option.value);
                        setOpen(false);
                      }}
                      className={clsx(
                        "group flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors",
                        active
                          ? "bg-white/10 text-white"
                          : "text-white/70 hover:bg-white/[0.07] hover:text-white"
                      )}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{option.label}</span>
                        {option.hint && (
                          <span className="truncate text-[11px] text-white/35">{option.hint}</span>
                        )}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#ff6b7f]" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {hovered?.preview && (
            <div
              className={clsx(
                "glass-menu pointer-events-none absolute z-[60] hidden w-44 rounded-2xl p-2 md:block",
                dropUp ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]",
                align === "right"
                  ? "right-[calc(100%+8px)]"
                  : "left-[calc(100%+8px)]"
              )}
            >
              <div className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.05]">
                {previewBroken ? (
                  <div className="flex aspect-[4/5] w-full items-center justify-center text-[11px] text-white/35">
                    暂无预览
                  </div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={hovered.preview}
                    alt={hovered.label}
                    className="aspect-[4/5] w-full object-cover"
                    onError={() => setPreviewBroken(true)}
                  />
                )}
              </div>
              <div className="mt-2 px-0.5 pb-0.5">
                <div className="text-[12px] font-medium text-white/85">{hovered.label}</div>
                {hovered.hint && (
                  <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-white/45">
                    {hovered.hint}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
