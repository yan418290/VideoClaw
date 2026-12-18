import { Clapperboard, Flame, Repeat2, UserRound } from 'lucide-react';
import type { ProviderGroup } from '@/config/models';

export type PipelineId = 'standard' | 'action_transfer' | 'digital_human' | 'short_drama';

interface PipelinePageProps {
  pipeline: PipelineId;
  title: string;
  subtitle: string;
}

export const STANDARD_STYLE_PRESETS = [
  {
    label: '印象油画',
    prompt:
      'Impressionist painting style, visible broken brushstrokes, pure colors juxtaposed. The scene is bathed in natural, fleeting light with a shimmering, grainy texture in the air. Soft, blurred outlines, emphasizing color contrast over precise lines. Slight oil paint canvas texture, warm and luminous tone.',
  },
  {
    label: '极简线条',
    prompt:
      'Minimalist black-and-white matchstick figure style illustration, clean lines, simple sketch style',
  },
  {
    label: '中国水墨',
    prompt:
      'Traditional Chinese ink wash painting style, visible xuan paper texture. Layered ink tones from deep black to pale gray, with dry brush strokes (feibai) and natural ink bleeding. Expressive and spontaneous brushwork, large negative space (liubai), interplay between solid and void. Wet and dry contrast, calligraphic rhythm in lines. Minimal color palette, a hint of light ochre or floral blue.',
  },
  {
    label: '写实',
    prompt:
      'Photorealistic cinematic style, 8K resolution, physically accurate. Natural or practical lighting with sharp shadow edges. Materials exhibit realistic specular reflection and roughness, subtle surface textures and imperfections visible. Natural depth of field (sharp foreground with blurred background or vice versa). Motion includes inertial easing, mimicking real human eye observation. No stylized filters, true-to-life color reproduction.',
  },
];

export const TEMPLATE_TEXT_DEFAULTS = {
  text: '心之所向，素履而往',
};

export const TEMPLATE_FIELD_LABELS: Record<string, string> = {
  author: '作者',
  describe: '简介',
  brand: '品牌',
  signature: '签名',
  subtitle: '副标题',
};

export const TEMPLATE_NAME_LABELS: Record<string, string> = {
  image_blur_card: '模糊卡片',
  image_book: '书页',
  image_default: '默认',
  image_elegant: '优雅',
  image_excerpt: '摘录',
  static_excerpt: '摘录（静态）',
  image_fashion_vintage: '复古时尚',
  image_full: '全屏',
  image_healing: '治愈',
  image_life_insights: '生活感悟',
  image_life_insights_light: '生活感悟·浅色',
  image_long_text: '长文',
  image_modern: '现代',
  image_neon: '霓虹',
  image_psychology_card: '心理卡片',
  image_purple: '紫调',
  image_satirical_cartoon: '讽刺漫画',
  image_simple_black: '极简黑',
  image_simple_line_drawing: '简笔线条',
  static_default: '默认（静态）',
  image_minimal_framed: '极简边框',
  image_film: '胶片',
  image_ultrawide_minimal: '超宽极简',
  image_wide_darktech: '宽屏暗科技',
};

export const TTS_VOICE_GROUPS: ProviderGroup[] = [
  {
    provider: 'zh-cn',
    label: '普通话',
    models: [
      { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 女声' },
      { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 女声' },
      { id: 'zh-CN-YunjianNeural', label: '云健 · 男声', default: true },
      { id: 'zh-CN-YunxiNeural', label: '云希 · 男声' },
      { id: 'zh-CN-YunxiaNeural', label: '云夏 · 男声' },
      { id: 'zh-CN-YunyangNeural', label: '云扬 · 男声' },
    ],
  },
  {
    provider: 'zh-cn-regional',
    label: '方言/地区普通话',
    models: [
      { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北 · 女声 · 东北官话' },
      { id: 'zh-CN-shaanxi-XiaoniNeural', label: '晓妮 · 女声 · 陕西中原官话' },
    ],
  },
  {
    provider: 'zh-hk',
    label: '香港中文/粤语',
    models: [
      { id: 'zh-HK-HiuGaaiNeural', label: '晓佳 · 女声 · 粤语' },
      { id: 'zh-HK-HiuMaanNeural', label: '晓曼 · 女声' },
      { id: 'zh-HK-WanLungNeural', label: '云龙 · 男声' },
    ],
  },
  {
    provider: 'zh-tw',
    label: '台湾中文',
    models: [
      { id: 'zh-TW-HsiaoChenNeural', label: '晓臻 · 女声' },
      { id: 'zh-TW-HsiaoYuNeural', label: '晓雨 · 女声' },
      { id: 'zh-TW-YunJheNeural', label: '云哲 · 男声' },
    ],
  },
];

export const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-gray-100 text-gray-500',
  running: 'bg-blue-50 text-blue-600',
  completed: 'bg-green-50 text-green-600',
  failed: 'bg-red-50 text-red-600',
  cancelled: 'bg-gray-100 text-gray-400',
};

export const PIPELINE_TITLE_ICONS = {
  standard: Clapperboard,
  action_transfer: Repeat2,
  digital_human: UserRound,
  short_drama: Flame,
};

/** 徽章英文名，与后端 /api/pipelines 的智能体名称保持一致 */
export const PIPELINE_BADGES: Record<PipelineId, string> = {
  standard: 'ARTISTIC SHORT VIDEO',
  action_transfer: 'ACTION TRANSFER',
  digital_human: 'DIGITAL HUMAN',
  short_drama: 'SHORT DRAMA PRODUCT VIDEO',
};

export const DRAMA_TYPE_OPTIONS = [
  { id: 'AI选择', label: '✨ AI选择（智能匹配）' },
  { id: '反转逆袭', label: '🔄 反转逆袭' },
  { id: '霸道总裁', label: '👔 霸道总裁' },
  { id: '闺蜜种草', label: '👭 闺蜜种草' },
  { id: '家庭伦理', label: '🏠 家庭伦理' },
  { id: '悬疑探案', label: '🔍 悬疑探案' },
  { id: '搞笑沙雕', label: '🤣 搞笑沙雕' },
  { id: '情感治愈', label: '💗 情感治愈' },
  { id: '职场爽剧', label: '💼 职场爽剧' },
  { id: '测评打假', label: '🧪 测评打假' },
  { id: '夫妻婆媳', label: '💑 夫妻婆媳' },
  { id: '古装宫斗', label: '👑 古装宫斗' },
];

export type DurationCapability = {
  min?: number;
  max?: number;
  step?: number;
  values?: number[];
  verified?: boolean;
};

export type DurationGuard = {
  kind: 'segment' | 'nearest' | 'below_min';
  title: string;
  message: string;
  requested: number;
  effective: number;
  segments: number;
  mode?: 'step' | 'oneclick';
};
