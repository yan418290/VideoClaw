'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import BrandHeader from '@/components/BrandHeader';
import ComposerStep from '@/components/imageText/ComposerStep';
import ImageTextRouteFallback from '@/components/imageText/ImageTextRouteFallback';

function ComposerRoute() {
  const router = useRouter();
  const params = useSearchParams();
  const recordId = params.get('task') || params.get('record') || '';

  // 旧入口 ?task=<record_id>：转到结果步骤，由它判断该继续出图还是看成品
  useEffect(() => {
    if (recordId) {
      router.replace(`/pipelines/image-text/result?record=${encodeURIComponent(recordId)}`);
    }
  }, [recordId, router]);

  if (recordId) return <ImageTextRouteFallback />;
  return <ComposerStep />;
}

export default function ImageTextEntryPage() {
  return (
    <Suspense fallback={<ImageTextRouteFallback />}>
      <div className="relative flex min-h-screen flex-col text-[#e8e8f0]">
        <BrandHeader />
        <ComposerRoute />
      </div>
    </Suspense>
  );
}
