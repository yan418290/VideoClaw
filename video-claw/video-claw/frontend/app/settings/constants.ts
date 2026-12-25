import type { AssetItem, RunningHubModel } from '@/lib/workflowApi';

export type ConfigTree = Record<string, any>;

// 从 catch 到的未知错误中安全提取消息，避免直接使用 any。
export function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export type Field = {
  path: string;
  label: string;
  type?: 'text' | 'number' | 'boolean' | 'password';
  placeholder?: string;
};

export type Category = 'text' | 'image' | 'video';



export const PROVIDER_LABELS: Record<string, string> = {
  doubao_free: '豆包免费版（本机逆向·去水印）',
  dashscope: '阿里云百炼 DashScope',
  ark: '火山方舟 ARK',
  kling: 'Kling 可灵',
  openai: 'OpenAI',
  gemini: 'Gemini',
  google_gemini: 'Google Gemini',
  google_genai: 'Google GenAI 图像',
  deepseek: 'DeepSeek',
  kimi: 'KIMI（月之暗面）',
  openai_compatible: 'OpenAI 兼容接口',
  image_api: '图片接口（image_api）',
  zhipu: '智谱 GLM',
  minimax: 'MiniMax',
  mimo: '小米 MiMo',
  hunyuan: '腾讯混元',
  stepfun: '阶跃星辰 StepFun',
  runninghub: 'RunningHub',
};

// 语音合成厂商（与后端 pipelines/tts.py 的 TTS_PROVIDERS 对应）
export const TTS_PROVIDER_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'mimo', label: '小米 MiMo（限时免费）' },
  { id: 'edge', label: '微软 Edge TTS' },
  { id: 'dashscope', label: '阿里 · DashScope' },
  { id: 'minimax', label: 'MiniMax' },
  { id: 'custom', label: '自定义' },
  { id: 'my_voice', label: '我的声音' },
];

export type TtsModelInfo = {
  label: string;
  price: string;
  supportsClone: boolean;
  supportsVoiceDesign: boolean;
  presets: string[];
  note: string;
};

export const TTS_PROVIDER_META: Record<string, {
  baseUrlPath?: string;
  defaultBaseUrl?: string;
  models: string[];
  voices: string[];
  voiceLabels?: Record<string, string>;
  modelInfo?: Record<string, TtsModelInfo>;
}> = {
  mimo: {
    baseUrlPath: 'api_providers.mimo.base_url',
    defaultBaseUrl: 'https://api.xiaomimimo.com/v1',
    models: ['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign', 'mimo-v2.5-tts-voiceclone'],
    voices: ['mimo_default', '冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'],
    voiceLabels: {
      mimo_default: '默认音色',
      冰糖: '冰糖 · 女声',
      茉莉: '茉莉 · 女声',
      苏打: '苏打',
      白桦: '白桦 · 男声',
      Mia: 'Mia · 英文',
      Chloe: 'Chloe · 英文',
      Milo: 'Milo · 英文',
      Dean: 'Dean · 英文',
    },
    modelInfo: {
      'mimo-v2.5-tts': {
        label: 'MiMo-V2.5-TTS（默认配音模型）',
        price: '限时免费（¥0）',
        supportsClone: false,
        supportsVoiceDesign: false,
        presets: ['mimo_default', '冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'],
        note: '使用官方预置音色，支持唱歌；不支持音色克隆 / 音色设计。',
      },
      'mimo-v2.5-tts-voicedesign': {
        label: 'MiMo-V2.5-TTS-VoiceDesign（文字设计音色）',
        price: '限时免费（¥0）',
        supportsClone: false,
        supportsVoiceDesign: true,
        presets: [],
        note: '用文字描述设计音色：在音色栏填写如「温柔清晰的年轻女声」等描述。',
      },
      'mimo-v2.5-tts-voiceclone': {
        label: 'MiMo-V2.5-TTS-VoiceClone（克隆声音）',
        price: '限时免费（¥0）',
        supportsClone: true,
        supportsVoiceDesign: false,
        presets: [],
        note: '选择已克隆的 MiMo 声音，或填写 data:audio/wav;base64,... 参考音频。',
      },
    },
  },
  dashscope: {
    baseUrlPath: 'api_providers.dashscope.base_url',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/api/v1',
    models: ['cosyvoice-v2', 'cosyvoice-v1'],
    voices: ['longxiaochun', 'longshu', 'longwan', 'longcheng', 'longhua', 'longyifei'],
  },
  minimax: {
    baseUrlPath: 'api_providers.minimax.base_url',
    defaultBaseUrl: 'https://api.minimax.cn/v1',
    models: ['speech-2.8-hd', 'speech-2.8-turbo', 'speech-2.6-turbo'],
    voices: ['female-shaonv', 'female-yujie', 'female-chengshu', 'male-qn-qingse', 'male-qn-jingying', 'presenter_male', 'presenter_female'],
  },
};

export const EDGE_VOICE_GROUPS: Array<{ group: string; voices: Array<{ id: string; label: string }> }> = [
  {
    group: '普通话',
    voices: [
      { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 女声' },
      { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 女声' },
      { id: 'zh-CN-YunjianNeural', label: '云健 · 男声' },
      { id: 'zh-CN-YunxiNeural', label: '云希 · 男声' },
      { id: 'zh-CN-YunxiaNeural', label: '云夏 · 男声' },
      { id: 'zh-CN-YunyangNeural', label: '云扬 · 男声' },
    ],
  },
  {
    group: '粤语 / 台湾',
    voices: [
      { id: 'zh-HK-HiuGaaiNeural', label: '晓佳 · 女声 · 粤语' },
      { id: 'zh-HK-WanLungNeural', label: '云龙 · 男声 · 粤语' },
      { id: 'zh-TW-HsiaoChenNeural', label: '晓臻 · 女声 · 台湾' },
      { id: 'zh-TW-YunJheNeural', label: '云哲 · 男声 · 台湾' },
    ],
  },
];

// ===== 单类别智能体的厂商预设（4 项：厂商 / base_url / 模型 / api_key）=====
export type VendorOption = {
  id: string;
  label: string;
  provider: string;
  baseUrl: string;
  models: string[];
};

export const TEXT_VENDORS: VendorOption[] = [
  { id: 'deepseek', label: 'DeepSeek', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-flash', 'deepseek-v4.1-flash-1214', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'] },
  { id: 'qwen', label: '阿里 QWEN', provider: 'dashscope', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen4-max', 'qwen4-35b-a3b', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.8-27b', 'qwen3.7-plus', 'deepseek-v4.1-flash-1214', 'kimi-k3.1-pro', 'glm-5.4'] },
  { id: 'glm', label: '智谱 GLM', provider: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'glm-5'] },
  { id: 'kimi', label: 'KIMI（月之暗面）', provider: 'kimi', baseUrl: 'https://api.moonshot.cn/v1', models: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'] },
  { id: 'openai', label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1', models: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini'] },
  { id: 'custom', label: '自定义', provider: 'openai_compatible', baseUrl: '', models: [] },
];

export const IMAGE_VENDORS: VendorOption[] = [
  { id: 'seedream', label: '豆包 SEEDREAM', provider: 'ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', models: ['doubao-seedream-5-5-261028', 'doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'] },
  { id: 'wan', label: '阿里 WAN', provider: 'dashscope', baseUrl: 'https://dashscope.aliyuncs.com/api/v1', models: ['wan2.7-image-pro', 'wan2.7-image', 'qwen-image-3.0-pro', 'qwen-image-3.0'] },
  { id: 'gemini', label: 'Gemini 图像', provider: 'gemini', baseUrl: '', models: ['gemini-3.1-flash-image', 'gemini-2.5-flash-image'] },
  { id: 'openai', label: 'OpenAI 图像', provider: 'openai', baseUrl: 'https://api.openai.com/v1', models: ['gpt-image-2', 'sora_image'] },
  { id: 'custom', label: '自定义', provider: 'openai_compatible', baseUrl: '', models: [] },
];

export const VIDEO_VENDORS: VendorOption[] = [
  { id: 'seedance', label: '字节 SEEDANCE', provider: 'ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', models: ['doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115', 'doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615'] },
  { id: 'wan', label: '阿里 WAN', provider: 'dashscope', baseUrl: 'https://dashscope.aliyuncs.com/api/v1', models: ['wan2.7-i2v', 'wan2.7-r2v', 'wan2.7-videoedit', 'wan2.6-i2v-flash'] },
  { id: 'happyhorse', label: '乐可马 Happy Horse', provider: 'dashscope', baseUrl: 'https://dashscope.aliyuncs.com/api/v1', models: ['happyhorse-1.1-i2v', 'happyhorse-1.1-r2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit'] },
  { id: 'kling', label: '快手 KLING', provider: 'kling', baseUrl: 'https://api-beijing.klingai.com', models: ['kling-v3', 'kling-v2-6', 'kling-v2-5-turbo'] },
  { id: 'custom', label: '自定义', provider: 'dashscope', baseUrl: '', models: [] },
];

export const VENDOR_OPTIONS: Record<Category, VendorOption[]> = {
  text: TEXT_VENDORS,
  image: IMAGE_VENDORS,
  video: VIDEO_VENDORS,
};

// 自定义时允许选择的接口协议（决定后端路由）
export const CUSTOM_PROTOCOLS: Record<Category, string[]> = {
  text: ['openai_compatible'],
  image: ['openai_compatible', 'ark', 'dashscope', 'zhipu', 'minimax', 'hunyuan', 'stepfun'],
  video: ['dashscope', 'ark', 'kling', 'zhipu', 'minimax', 'hunyuan'],
};

// 图文创作「自由配置」可选协议（沿用 RedInk 的服务商类型）
export const IMAGE_TEXT_PROTOCOLS: Record<'text' | 'image', string[]> = {
  text: ['openai_compatible', 'google_gemini'],
  image: ['image_api', 'google_genai', 'openai_compatible'],
};

export const CATEGORY_LABELS: Record<Category, string> = {
  text: '文本模型',
  image: '生图模型',
  video: '视频模型',
};

// 图文创作聚合卡推荐模型（均可手动修改；kimi 走 DashScope，协议为 openai 兼容）
export const IMAGE_TEXT_TEXT_MODELS = [
  'gemini-4-argon',
  'gpt-5.5',
  'qwen4-max',
  'deepseek-v4-pro',
  'kimi-k3.1-pro',
];

export const IMAGE_TEXT_IMAGE_MODELS = [
  'gemini-3.1-flash-image',
  'gpt-image-2',
  'doubao-seedream-5-5-261028',
  'wan2.7-image',
];

// ===== 全局 API 配置（global_api）=====
// 厂商预设与后端 GLOBAL_API_VENDOR_PRESETS 保持一致
export const RUNNINGHUB_DEFAULT_MODEL = '/openapi/v2/alibaba/wan-3.0/reference-to-video';

export const GLOBAL_TEXT_VENDORS: VendorOption[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-flash', 'deepseek-v4.1-flash-1214', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'qwen',
    label: '阿里 QWEN',
    provider: 'dashscope',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen4-max', 'qwen4-35b-a3b', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.8-27b', 'qwen3.7-plus', 'deepseek-v4.1-flash-1214', 'kimi-k3.1-pro', 'glm-5.4'],
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    provider: 'zhipu',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'glm-5'],
  },
  {
    id: 'kimi',
    label: 'KIMI',
    provider: 'kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'],
  },
  { id: 'custom', label: '自定义', provider: 'openai_compatible', baseUrl: '', models: [] },
];

export const GLOBAL_IMAGE_VENDORS: VendorOption[] = [
  {
    id: 'seedream',
    label: '豆包 SEEDREAM',
    provider: 'ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seedream-5-5-261028', 'doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'],
  },
  {
    id: 'wan',
    label: '阿里 WAN',
    provider: 'dashscope',
    baseUrl: 'https://dashscope.aliyuncs.com/api/v1',
    models: ['wan2.7-image-pro', 'wan2.7-image', 'qwen-image-3.0-pro', 'qwen-image-3.0'],
  },
  { id: 'custom', label: '自定义', provider: 'image_api', baseUrl: '', models: [] },
];

export const GLOBAL_VIDEO_VENDORS: VendorOption[] = [
  {
    id: 'runninghub',
    label: 'RunningHub',
    provider: 'runninghub',
    baseUrl: 'https://www.runninghub.cn',
    models: [RUNNINGHUB_DEFAULT_MODEL],
  },
  { id: 'custom', label: '自定义', provider: 'openai_compatible', baseUrl: '', models: [] },
];

export const GLOBAL_VENDORS: Record<Category, VendorOption[]> = {
  text: GLOBAL_TEXT_VENDORS,
  image: GLOBAL_IMAGE_VENDORS,
  video: GLOBAL_VIDEO_VENDORS,
};

export const GLOBAL_CATEGORY_LABELS: Record<Category, string> = {
  text: '文本模型',
  image: '图片模型',
  video: '视频模型',
};

// 自定义时可选的接口协议：既支持真实厂商，也支持 OpenAI 兼容中转站
export const GLOBAL_CUSTOM_PROTOCOLS: string[] = [
  'openai_compatible', 'dashscope', 'ark', 'kling', 'zhipu', 'minimax',
  'hunyuan', 'kimi', 'deepseek', 'openai', 'gemini', 'image_api', 'runninghub',
];

// 自定义时 openai_compatible 的中文说法（强调可填中转站）
export const globalProviderLabel = (provider: string) => (
  provider === 'openai_compatible' ? '中转站 / OpenAI 兼容' : (PROVIDER_LABELS[provider] || provider)
);

export const RUNNINGHUB_CAPABILITY_LABELS: Record<string, string> = {
  'image-to-video': '图生视频',
  'reference-to-video': '参考生视频',
};

// 判定 RunningHub 模型能否接收上传的参考视频（「动作迁移」流水线的硬性要求）。
// 后端的 supports_reference_video 派生字段可能尚未生效，因此以前端 inputs / capability 兜底。
export function supportsReferenceVideo(model: RunningHubModel | null | undefined): boolean {
  if (!model) return false;
  if ((model as any).supports_reference_video === true) return true;
  if (model.capability === 'reference-to-video') return true;
  return Array.isArray(model.inputs) && model.inputs.includes('videoUrls');
}

export const globalVendorOptions = (category: Category) => GLOBAL_VENDORS[category];
export const globalDefaultVendor = (category: Category) => GLOBAL_VENDORS[category][0];

// 后端归一化时 base_url / model 只在「为空才补默认」，因此这里要在加载时补齐，
// 否则表单里看不到真正生效的地址与模型
export function withGlobalApiDefaults(source: ConfigTree): ConfigTree {
  let next: ConfigTree = source && typeof source === 'object' ? source : {};
  if (typeof getValue(next, 'global_api.enabled') !== 'boolean') {
    next = setValue(next, 'global_api.enabled', false);
  }
  (['text', 'image', 'video'] as Category[]).forEach(category => {
    const storedVendor = String(getValue(next, `global_api.${category}.vendor`) || '').trim();
    const option = globalVendorOptions(category).find(item => item.id === storedVendor) || globalDefaultVendor(category);
    if (!storedVendor) {
      next = setValue(next, `global_api.${category}.vendor`, option.id);
    }
    if (!String(getValue(next, `global_api.${category}.provider`) || '').trim()) {
      next = setValue(next, `global_api.${category}.provider`, option.provider);
    }
    if (!String(getValue(next, `global_api.${category}.base_url`) || '').trim()) {
      next = setValue(next, `global_api.${category}.base_url`, option.baseUrl);
    }
    if (!String(getValue(next, `global_api.${category}.model`) || '').trim()) {
      next = setValue(next, `global_api.${category}.model`, option.models[0] || '');
    }
  });
  return withDoubaoFreeDefaults(next);
}

// 豆包免费版：服务本体配置 + 免费全局接管配置
export const FREE_MODEL_DEFAULTS: Record<string, string> = {
  text: 'doubao-2.1-turbo',
  image: 'doubao-image',
  video: 'doubao-video',
};

export function withDoubaoFreeDefaults(source: ConfigTree): ConfigTree {
  let next: ConfigTree = source;
  const service: Array<[string, string | boolean | number]> = [
    ['enabled', false],
    ['auto_start', false],
    ['host', '127.0.0.1'],
    ['port', 9190],
    ['headless', 'auto'],
    ['strip_watermark', true],
    ['strip_video_watermark', true],
    ['auto_delete_conv', true],
    ['request_timeout', 300],
  ];
  service.forEach(([key, fallback]) => {
    if (getValue(next, `doubao_free.${key}`) === undefined) {
      next = setValue(next, `doubao_free.${key}`, fallback);
    }
  });
  if (typeof getValue(next, 'free_api.enabled') !== 'boolean') {
    next = setValue(next, 'free_api.enabled', false);
  }
  (['text', 'image', 'video'] as Category[]).forEach(category => {
    if (typeof getValue(next, `free_api.${category}.enabled`) !== 'boolean') {
      next = setValue(next, `free_api.${category}.enabled`, true);
    }
    if (!String(getValue(next, `free_api.${category}.model`) || '').trim()) {
      next = setValue(next, `free_api.${category}.model`, FREE_MODEL_DEFAULTS[category]);
    }
  });
  return next;
}

// 自定义配置多条目（每个类别可添加多条，激活项生效）
export type CustomItem = {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  model: string;
  api_key: string;
};

export type CustomState = { items: CustomItem[]; active: string };

// 测试连接结果（key 为配置项唯一标识）
export type TestState = { status: 'testing' | 'success' | 'warning' | 'error'; message?: string };

export type TestPayload = {
  category: Category;
  provider: string;
  base_url: string;
  model: string;
  api_key: string;
};


export const MIMO_TTS_MODELS = {
  preset: 'mimo-v2.5-tts',
  design: 'mimo-v2.5-tts-voicedesign',
  clone: 'mimo-v2.5-tts-voiceclone',
} as const;

/** 按用途自动选择 MiMo 模型：预置音色→配音，克隆样本→克隆，其余文字描述→音色设计。 */
export function resolveMimoTtsModel(voice: string, voices: AssetItem[] = []): string {
  const value = (voice || '').trim();
  const presets = TTS_PROVIDER_META.mimo?.voices || [];
  if (!value || presets.includes(value)) return MIMO_TTS_MODELS.preset;
  if (value.startsWith('mimo_vc_') || value.startsWith('data:audio/')) return MIMO_TTS_MODELS.clone;
  const matched = voices.find(item => item.voice?.provider === 'mimo' && item.voice?.voice_id === value);
  if (matched?.voice?.model && TTS_PROVIDER_META.mimo?.models.includes(matched.voice.model)) {
    return matched.voice.model;
  }
  return MIMO_TTS_MODELS.design;
}

export function inferTtsMode(config: ConfigTree, voices: AssetItem[]) {
  const provider = String(getValue(config, 'tts.provider') || 'mimo');
  const voice = String(getValue(config, 'tts.voice') || '');
  if (provider === 'mimo' || provider === 'dashscope' || provider === 'minimax') {
    const matched = voices.some(item => item.voice?.provider === provider && item.voice?.voice_id === voice);
    return matched ? 'my_voice' : provider;
  }
  if (provider === 'custom') return 'custom';
  if (provider === 'edge') return 'edge';
  return 'mimo';
}

// 多类别智能体：一个厂商通用（文本 / 生图 / 视频共用一份密钥与地址）
export type MultiVendor = {
  id: string;
  label: string;
  baseUrl: string;
  protocols: Record<Category, string>;
  models: Record<Category, string[]>;
};

export const MULTI_VENDORS: MultiVendor[] = [
  {
    id: 'dashscope',
    label: '阿里云百炼 DashScope',
    baseUrl: 'https://dashscope.aliyuncs.com/api/v1',
    protocols: { text: 'dashscope', image: 'dashscope', video: 'dashscope' },
    models: {
      text: ['qwen4-max', 'qwen4-35b-a3b', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.8-27b', 'qwen3.7-plus', 'deepseek-v4.1-flash-1214', 'kimi-k3.1-pro', 'glm-5.4'],
      image: ['wan2.7-image-pro', 'wan2.7-image', 'qwen-image-3.0-pro', 'qwen-image-3.0'],
      video: ['wan2.7-i2v', 'wan2.7-r2v', 'wan2.7-videoedit', 'wan2.6-i2v-flash'],
    },
  },
  {
    id: 'ark',
    label: '火山方舟 ARK',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    protocols: { text: 'ark', image: 'ark', video: 'ark' },
    models: {
      text: ['doubao-seed-evolving', 'doubao-seed-2-2-turbo-261215', 'doubao-seed-2-1-pro-260915', 'doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-mini-260428'],
      image: ['doubao-seedream-5-5-261028', 'doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'],
      video: ['doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115', 'doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615'],
    },
  },
  {
    id: 'hunyuan',
    label: '腾讯混元',
    baseUrl: 'https://tokenhub.tencentmaas.com/v1',
    protocols: { text: 'hunyuan', image: 'hunyuan', video: 'hunyuan' },
    models: {
      text: ['hy4', 'hunyuan-turbos-latest', 'hunyuan-large', 'hunyuan-standard'],
      image: ['hy-image-v3.5-preview', 'hy-image-v3.0', 'hy-image-lite'],
      video: ['hy-video-1.5', 'hunyuan-video'],
    },
  },
  {
    id: 'custom',
    label: '自定义（含中转站）',
    baseUrl: '',
    protocols: { text: 'openai_compatible', image: 'openai_compatible', video: 'dashscope' },
    models: { text: [], image: [], video: [] },
  },
];

export type AgentShape = 'multi' | 'single-text' | 'single-video' | 'text-image' | 'image-text';

export type AgentMeta = {
  id: string;
  name: string;
  description: string;
  categories: Category[];
  shape: AgentShape;
};

// 每个创作智能体按自身需要的模型类别独立配置。
// 顺序与左侧菜单栏保持一致（图文创作在最前）。
export const AGENT_META: AgentMeta[] = [
  {
    id: 'image_text',
    name: '图文创作',
    description: '生成多图图文作品（封面 + 内容页），共享一份 API Key 与 Base URL，分别配置文本大纲模型与生图模型；也可展开「自由配置」添加多个服务商并激活使用。',
    categories: ['text', 'image'],
    shape: 'image-text',
  },
  {
    id: 'standard',
    name: '文艺短视频',
    description: '按脚本分段生成画面并合成短视频（含快速创作），需要文本、生图与视频三种模型。',
    categories: ['text', 'image', 'video'],
    shape: 'multi',
  },
  {
    id: 'action_transfer',
    name: '动作迁移',
    description: '基于参考视频做动作迁移，仅需视频模型。',
    categories: ['video'],
    shape: 'single-video',
  },
  {
    id: 'digital_human',
    name: '数字人口播',
    description: '生成数字人口播产品视频，需要文本、生图与视频三种模型。',
    categories: ['text', 'image', 'video'],
    shape: 'multi',
  },
  {
    id: 'short_drama',
    name: '微短剧带货',
    description: '生成短剧带货视频，需要文本、生图与视频三种模型。',
    categories: ['text', 'image', 'video'],
    shape: 'multi',
  },
  {
    id: 'product_promo',
    name: '产品宣传片',
    description: '根据商品信息生成品牌宣传片（huashu-motion 本机渲染动效与配乐），仅需文本模型。',
    categories: ['text'],
    shape: 'single-text',
  },
  {
    id: 'talk_explainer',
    name: '口播讲解',
    description: '根据主题生成口播讲解视频，仅需文本模型。',
    categories: ['text'],
    shape: 'single-text',
  },
  {
    id: 'vibe',
    name: 'Vibe知识大赏',
    description: '一句话生成知识口播视频，需要文本模型与生图模型，两者分别独立配置；此配置独立于其他智能体。',
    categories: ['text', 'image'],
    shape: 'text-image',
  },
  {
    id: 'free_create',
    name: '自由创作 / 临时工作台',
    description: '自由创作与临时工作台共用这一套配置，需要文本、生图与视频三种模型；与其他创作智能体相互独立。',
    categories: ['text', 'image', 'video'],
    shape: 'multi',
  },
];

// 「动作迁移」智能体只吃视频模型，且必须能上传参考视频
export const ACTION_TRANSFER_NAME =
  AGENT_META.find(item => item.id === 'action_transfer')?.name || '动作迁移';

export function getValue(config: ConfigTree, path: string) {
  return path.split('.').reduce((current, key) => current?.[key], config);
}
export function setValue(config: ConfigTree, path: string, value: any): ConfigTree {
  const next = structuredClone(config || {});
  const parts = path.split('.');
  let current = next;
  for (const part of parts.slice(0, -1)) {
    current[part] = current[part] || {};
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
  return next;
}

export function formatConfigPath(path: string) {
  if (!path) return 'backend/config.yaml';
  const normalized = path.replace(/\\/g, '/');
  const marker = '/video-claw/video-claw/';
  const markerIndex = normalized.lastIndexOf(marker);
  if (markerIndex >= 0) return normalized.slice(markerIndex + marker.length);
  const backendIndex = normalized.lastIndexOf('/backend/config.yaml');
  if (backendIndex >= 0) return normalized.slice(backendIndex + 1);
  return normalized;
}

export function maskSecret(value: unknown) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text.length <= 10) return '*'.repeat(text.length);
  return `${text.slice(0, 5)}${'*'.repeat(Math.min(12, text.length - 10))}${text.slice(-5)}`;
}
