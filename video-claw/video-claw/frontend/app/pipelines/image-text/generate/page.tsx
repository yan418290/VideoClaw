'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import BrandHeader from '@/components/BrandHeader';
import GenerateStep from '@/components/imageText/GenerateStep';
import ImageTextRouteFallback from '@/components/imageText/ImageTextRouteFallback';

function GenerateRoute() {
  const params = useSearchParams();
  return <GenerateStep recordId={params.get('record') || ''} />;
}

export default function ImageTextGeneratePage() {
  return (
    <Suspense fallback={<ImageTextRouteFallback />}>
      <div className="relative flex min-h-screen flex-col text-[#e8e8f0]">
        <BrandHeader />
        <GenerateRoute />
      </div>
    </Suspense>
  );
}
