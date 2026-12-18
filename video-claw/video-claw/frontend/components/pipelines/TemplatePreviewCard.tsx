'use client';

import clsx from 'clsx';
import type { StandardTemplateOption } from '@/lib/workflowApi';
import { TEMPLATE_NAME_LABELS } from './pipelineConstants';

export function TemplatePreviewCard({
  template,
  selected,
  onClick,
}: {
  template: StandardTemplateOption;
  selected?: boolean;
  onClick?: () => void;
}) {
  const ratioClass = template.ratio === '16:9'
    ? 'aspect-[16/9] w-36'
    : template.ratio === '1:1'
      ? 'aspect-square w-28'
      : 'aspect-[9/16] w-24';
  const scale = template.ratio === '16:9'
    ? 0.075
    : template.ratio === '1:1'
      ? 0.105
      : 0.089;
  const displayName = TEMPLATE_NAME_LABELS[template.name] || template.label;

  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'group flex-shrink-0 rounded-lg border bg-white p-1.5 text-left transition-all',
        selected ? 'border-blue-400 ring-2 ring-blue-100' : 'border-gray-200 hover:border-blue-300 hover:shadow-sm'
      )}
      title={displayName}
    >
      <div className={clsx('relative overflow-hidden rounded-md bg-gray-100', ratioClass)}>
        <iframe
          src={template.preview_url}
          title={displayName}
          className="pointer-events-none absolute left-0 top-0 border-0 bg-white"
          style={{
            width: template.width,
            height: template.height,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        />
      </div>
      <div className="mt-1 max-w-36 truncate text-[10px] font-medium text-gray-500 group-hover:text-blue-600">
        {displayName}
      </div>
    </button>
  );
}
