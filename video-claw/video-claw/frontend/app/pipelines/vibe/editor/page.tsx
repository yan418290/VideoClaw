'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import BrandHeader from '@/components/BrandHeader';

// 编辑器较重，按需拆分加载；仅客户端渲染，避免 SSR 拉满编辑器首屏。
const VibeStoryboardEditor = dynamic(() => import('@/components/pipelines/VibeStoryboardEditor'), {
  ssr: false,
  loading: () => null,
});

function VibeEditorInner() {
  const search = useSearchParams();
  const sessionId = search.get('session') || undefined;
  return (
    <>
      <BrandHeader />
      <VibeStoryboardEditor sessionId={sessionId} />
    </>
  );
}

export default function VibeEditorPage() {
  return (
    <Suspense fallback={null}>
      <VibeEditorInner />
    </Suspense>
  );
}