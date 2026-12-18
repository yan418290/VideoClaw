import { Suspense } from 'react';
import AssetPage from '@/components/assets/AssetPage';

export default function Page() {
  return (
    <Suspense fallback={<div className="p-8">加载中...</div>}>
      <AssetPage />
    </Suspense>
  );
}
