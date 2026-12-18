'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import BrandHeader from '@/components/BrandHeader';
import HistoryStep from '@/components/imageText/HistoryStep';
import ImageTextRouteFallback from '@/components/imageText/ImageTextRouteFallback';

function HistoryRoute() {
  const params = useSearchParams();
  return (
    <HistoryStep
      recordId={params.get('record') || ''}
      editOutline={params.get('edit') === '1'}
    />
  );
}

export default function ImageTextHistoryPage() {
  return (
    <Suspense fallback={<ImageTextRouteFallback />}>
      <div className="relative flex min-h-screen flex-col text-[#e8e8f0]">
        <BrandHeader />
        <HistoryRoute />
      </div>
    </Suspense>
  );
}
