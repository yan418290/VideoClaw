import {
  CheckCircle2,
  Clapperboard,
  Clock,
  FileText,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Loader2,
  Mic,
  Package,
  Video as VideoIcon,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';

export const STEP_ORDER = ['topic', 'plan', 'script', 'storyboard', 'voice', 'visuals', 'video', 'package'];

export const STEP_META: Record<string, { label: string; desc: string; icon: React.ComponentType<{ className?: string }> }> = {
  topic: { label: '选题定位', desc: '从一句话延伸出标题、角度与核心观点', icon: Lightbulb },
  plan: { label: '制作方案', desc: '按母版拆节拍，给出时长、镜头量与报价', icon: Layers },
  script: { label: '口播稿', desc: '逐段口播与画面大字，可直接修改', icon: FileText },
  storyboard: { label: '分镜脚本', desc: '逐拍画面、运镜与生图提示词', icon: Clapperboard },
  voice: { label: '旁白配音', desc: '按段合成配音，可选择音色与语速', icon: Mic },
  visuals: { label: '画面资产', desc: '按分镜生成配图，可单拍重绘', icon: ImageIcon },
  video: { label: '成片合成', desc: '合成镜头、拼接并混入旁白', icon: VideoIcon },
  package: { label: '发布包', desc: '标题、封面字、简介、话题与置顶评论', icon: Package },
};

export const EDGE_VOICES = [
  'zh-CN-YunjianNeural',
  'zh-CN-YunxiNeural',
  'zh-CN-XiaoxiaoNeural',
  'zh-CN-XiaoyiNeural',
  'zh-CN-YunyangNeural',
  'zh-CN-YunxiaNeural',
  'zh-CN-XiaochenNeural',
];

export function assetHref(path?: string) {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  const normalized = path.replace(/\\/g, '/');
  const marker = '/code/';
  const idx = normalized.indexOf(marker);
  if (idx >= 0) return `/code/${normalized.slice(idx + marker.length)}`;
  if (normalized.startsWith('code/')) return `/${normalized}`;
  if (normalized.startsWith('result/')) return `/code/${normalized}`;
  return normalized;
}

export function StatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string; icon: React.ReactNode }> = {
    pending: { label: '待开始', className: 'bg-gray-100 text-gray-500', icon: <Clock className="h-3 w-3" /> },
    running: { label: '生成中', className: 'bg-blue-50 text-blue-600', icon: <Loader2 className="h-3 w-3 animate-spin" /> },
    completed: { label: '待确认', className: 'bg-emerald-50 text-emerald-600', icon: <CheckCircle2 className="h-3 w-3" /> },
    error: { label: '失败', className: 'bg-red-50 text-red-500', icon: <XCircle className="h-3 w-3" /> },
    cancelled: { label: '已取消', className: 'bg-gray-100 text-gray-500', icon: <XCircle className="h-3 w-3" /> },
  };
  const item = map[status] || map.pending;
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', item.className)}>
      {item.icon}
      {item.label}
    </span>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-xs font-medium text-gray-500">{children}</span>;
}

export function OptionCards({
  items,
  value,
  onChange,
  columns = 3,
}: {
  items: Array<{ id: string; name: string; desc?: string; hint?: string }>;
  value: string;
  onChange: (id: string) => void;
  columns?: number;
}) {
  return (
    <div className={clsx('grid gap-2', columns === 2 ? 'grid-cols-2' : columns === 4 ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-2 md:grid-cols-3')}>
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => onChange(item.id)}
          className={clsx(
            'rounded-xl border px-3 py-2 text-left transition',
            value === item.id
              ? 'border-blue-300 bg-blue-50/60 ring-1 ring-blue-200'
              : 'border-gray-200 bg-white hover:border-blue-200',
          )}
        >
          <div className="text-[13px] font-medium text-gray-800">{item.name}</div>
          {item.desc && <div className="mt-0.5 text-[11px] leading-4 text-gray-500">{item.desc}</div>}
          {item.hint && <div className="mt-0.5 text-[11px] text-gray-400">{item.hint}</div>}
        </button>
      ))}
    </div>
  );
}
export function stepSupportsJson(step: string) {
  return ['topic', 'plan', 'voice', 'visuals', 'video', 'package'].includes(step);
}
