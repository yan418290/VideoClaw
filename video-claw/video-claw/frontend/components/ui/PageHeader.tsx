import type { ComponentType, ReactNode } from 'react';

type PageHeaderProps = {
  icon: ComponentType<{ className?: string }>;
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  right?: ReactNode;
  className?: string;
};

/**
 * 全站统一页头：徽章（图标 + 英文标识）+ 渐变大标题 + 副标题，整体居中。
 * 操作区（如有）居中排在副标题下方。位置、字号、徽章配色与渐变全站一致。
 */
export default function PageHeader({
  icon: Icon,
  eyebrow,
  title,
  description,
  right,
  className = '',
}: PageHeaderProps) {
  return (
    <div className={`reveal-up flex flex-col items-center text-center ${className}`.trim()}>
      <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[11px] font-medium tracking-[0.18em] text-white/50">
        <Icon className="h-3 w-3 text-[#ff8b9c]" />
        {eyebrow}
      </div>
      <h1 className="brand-gradient-text text-2xl font-bold leading-tight sm:text-3xl">
        {title}
      </h1>
      {description ? (
        <p className="mx-auto mt-2 max-w-2xl text-[13px] leading-relaxed text-white/45">{description}</p>
      ) : null}
      {right ? <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{right}</div> : null}
    </div>
  );
}
