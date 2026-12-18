import type { ReactNode } from 'react';
import { ImageTextProvider } from '@/components/imageText/ImageTextProvider';

/**
 * 图文创作分步流程的布局：Provider 挂在这里，
 * 保证「输入 → 大纲 → 出图 → 结果 / 历史」之间跳转时状态与 SSE 流都不中断。
 */
export default function ImageTextLayout({ children }: { children: ReactNode }) {
  return <ImageTextProvider>{children}</ImageTextProvider>;
}
