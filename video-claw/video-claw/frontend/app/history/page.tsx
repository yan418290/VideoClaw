import { Suspense } from 'react';
import HistoryPage from '@/components/HistoryPage';

export default function Page() {
  return (
    <Suspense fallback={<div className="p-8">加载中...</div>}>
      <HistoryPage />
    </Suspense>
  );
}
