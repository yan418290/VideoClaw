'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import BrandHeader from '@/components/BrandHeader';
import VibeStudio from '@/components/pipelines/VibeStudio';

function VibePageInner() {
  const search = useSearchParams();
  const sessionId = search.get('session') || undefined;
  return (
    <>
      <BrandHeader />
      <VibeStudio initialSessionId={sessionId} />
    </>
  );
}

export default function VibePipelinePage() {
  return (
    <Suspense fallback={null}>
      <VibePageInner />
    </Suspense>
  );
}