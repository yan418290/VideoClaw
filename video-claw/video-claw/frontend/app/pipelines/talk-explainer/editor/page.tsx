import dynamic from 'next/dynamic';

// 编辑器较重，按需拆分加载，避免进入首屏主包。
const TalkExplainerEditor = dynamic(() => import('@/components/pipelines/TalkExplainerEditor'), {
  loading: () => null,
});

export default function TalkExplainerEditorPage() {
  return <TalkExplainerEditor />;
}