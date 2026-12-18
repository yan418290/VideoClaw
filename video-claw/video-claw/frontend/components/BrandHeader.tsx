'use client';

import Link from 'next/link';

export default function BrandHeader() {
  return (
    <>
      <header className="glass-bar fixed top-3 right-3 left-[calc(var(--app-sidebar-width)+12px)] z-30 flex h-14 min-w-0 items-center gap-3 rounded-2xl px-4 transition-[left] duration-300">
        <Link href="/" className="group flex flex-shrink-0 items-center gap-2.5">
          <span className="brand-logo-wrap inline-flex h-8 w-8 items-center justify-center">
            <img
              src="/logo-256.png"
              alt="黑虎AI创作台"
              className="brand-logo h-8 w-8 object-contain"
            />
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-[13px] font-semibold tracking-wide text-white">黑虎AI</span>
            <span className="text-[13px] font-normal tracking-wide text-white/40">创作台</span>
          </span>
        </Link>
      </header>
      <div className="h-[68px] flex-shrink-0" />
    </>
  );
}
