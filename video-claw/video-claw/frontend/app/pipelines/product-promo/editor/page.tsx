import dynamic from 'next/dynamic';

// 编辑器较重，按需拆分加载，避免进入首屏主包。
const ProductPromoEditor = dynamic(() => import('@/components/pipelines/ProductPromoEditor'), {
  loading: () => null,
});

export default function ProductPromoEditorPage() {
  return <ProductPromoEditor />;
}
