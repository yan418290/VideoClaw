import { Suspense } from 'react';
import PipelinePage from '@/components/pipelines/PipelinePage';

export default function ShortDramaPipelinePage() {
  return (
    <Suspense fallback={null}>
      <PipelinePage
        pipeline="short_drama"
        title="微短剧带货"
        subtitle="输入产品或店铺，自定义时长生成微短剧剧情带货视频，超长自动分段接力"
      />
    </Suspense>
  );
}
