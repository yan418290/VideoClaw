import { Suspense } from 'react';
import ProductPromoPage from '@/components/pipelines/ProductPromoPage';

export default function ProductPromoPipelinePage() {
  return (
    <Suspense fallback={null}>
      <ProductPromoPage />
    </Suspense>
  );
}
