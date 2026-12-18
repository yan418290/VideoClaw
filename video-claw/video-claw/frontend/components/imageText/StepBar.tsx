'use client';

import { useRouter } from 'next/navigation';
import { Check, History } from 'lucide-react';

export const IMAGE_TEXT_STEPS = [
  { id: 'input', label: '输入主题', href: '/pipelines/image-text' },
  { id: 'outline', label: '编辑大纲', href: '/pipelines/image-text/outline' },
  { id: 'generate', label: '生成图片', href: '/pipelines/image-text/generate' },
  { id: 'result', label: '成品文案', href: '/pipelines/image-text/result' },
] as const;

interface Props {
  current: 'input' | 'outline' | 'generate' | 'result';
  /** 允许点击回退到的最远步骤（含）；未达到的步骤只显示不可点 */
  reachable?: Array<'input' | 'outline' | 'generate' | 'result'>;
}

/**
 * 分步流程导航条：只允许回退到已完成的步骤，前跳由各自的「下一步」按钮控制，
 * 与 RedInk 的四阶段流程（input → outline → generating → result）对应。
 */
export default function StepBar({ current, reachable = [] }: Props) {
  const router = useRouter();
  const currentIndex = IMAGE_TEXT_STEPS.findIndex((step) => step.id === current);

  return (
    <div className="glass-bar sticky top-[68px] z-20 mb-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {IMAGE_TEXT_STEPS.map((step, index) => {
          const done = index < currentIndex;
          const active = index === currentIndex;
          const canGo = reachable.includes(step.id) && !active;
          const inner = (
            <>
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                  done
                    ? 'bg-[#ff2d55] text-white'
                    : active
                      ? 'border border-[#ff2d55]/60 bg-[#ff2d55]/15 text-[#ff6b8a]'
                      : 'border border-white/15 bg-white/5 text-white/40'
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : index + 1}
              </span>
              <span
                className={`text-[11px] ${
                  active ? 'font-medium text-white' : done ? 'text-white/70' : 'text-white/40'
                }`}
              >
                {step.label}
              </span>
            </>
          );
          const node = canGo ? (
            <button
              type="button"
              onClick={() => router.push(step.href)}
              className="flex items-center gap-1.5 rounded-full px-2 py-1 transition hover:bg-white/10"
            >
              {inner}
            </button>
          ) : (
            <span className="flex items-center gap-1.5 px-2 py-1">{inner}</span>
          );
          return (
            <div key={step.id} className="flex items-center gap-2">
              {index > 0 ? <span className="h-px w-6 bg-white/10" /> : null}
              {node}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={() => router.push('/pipelines/image-text/history')}
        className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/5 px-3 py-1.5 text-[11px] text-white/70 transition hover:border-white/25 hover:text-white"
      >
        <History className="h-3.5 w-3.5" />
        历史作品
      </button>
    </div>
  );
}
