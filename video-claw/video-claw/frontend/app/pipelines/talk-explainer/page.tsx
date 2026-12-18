import { Suspense } from 'react';
import TalkExplainerPage from '@/components/pipelines/TalkExplainerPage';

export default function TalkExplainerPipelinePage() {
  return (
    <Suspense fallback={null}>
      <TalkExplainerPage />
    </Suspense>
  );
}