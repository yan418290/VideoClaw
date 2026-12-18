'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import BrandHeader from '@/components/BrandHeader';
import ResultStep from '@/components/imageText/ResultStep';
import ImageTextRouteFallback from '@/components/imageText/ImageTextRouteFallback';

function ResultRoute() {
  const params = useSearchParams();
  return <ResultStep recordId={params.get('record') || ''} />;
}

export default function ImageTextResultPage() {
  return (
    <Suspense fallback={<ImageTextRouteFallback />}>
      <div className="relative flex min-h-screen flex-col text-[#e8e8f0]">
        <BrandHeader />
        <ResultRoute />
      </div>
    </Suspense>
  );
}
