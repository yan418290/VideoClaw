'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  Save,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import BrandHeader from '@/components/BrandHeader';
import VoiceField from '@/components/ui/VoiceField';
import { notifyError } from '@/lib/notify';
import {
  fetchAssets,
  fetchRunningHubModels,
  fetchTtsProviders,
  type AssetItem,
  type RunningHubCatalog,
  type RunningHubModel,
  type TtsProviderInfo,
} from '@/lib/workflowApi';
import {
  ACTION_TRANSFER_NAME,
  AGENT_META,
  CATEGORY_LABELS,
  CUSTOM_PROTOCOLS,
  EDGE_VOICE_GROUPS,
  GLOBAL_CATEGORY_LABELS,
  GLOBAL_CUSTOM_PROTOCOLS,
  IMAGE_TEXT_IMAGE_MODELS,
  IMAGE_TEXT_PROTOCOLS,
  IMAGE_TEXT_TEXT_MODELS,
  MULTI_VENDORS,
  PROVIDER_LABELS,
  RUNNINGHUB_CAPABILITY_LABELS,
  MIMO_TTS_MODELS,
  TTS_PROVIDER_META,
  TTS_PROVIDER_OPTIONS,
  VENDOR_OPTIONS,
  errorMessage,
  globalDefaultVendor,
  globalProviderLabel,
  globalVendorOptions,
  getValue,
  inferTtsMode,
  maskSecret,
  resolveMimoTtsModel,
  setValue,
  supportsReferenceVideo,
  withGlobalApiDefaults,
  type AgentMeta,
  type Category,
  type ConfigTree,
  type CustomItem,
  type CustomState,
  type Field,
  type TestPayload,
  type TestState,
} from './constants';
import { ModelPicker } from './ModelPicker';
import FreeSection from './FreeSection';

export default function SettingsPage() {
  const [config, setConfig] = useState<ConfigTree>({});
  const [path, setPath] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [secretDrafts, setSecretDrafts] = useState<Record<string, string>>({});
  const [expandedAgents, setExpandedAgents] = useState<Record<string, boolean>>({});
  const [expandedCustom, setExpandedCustom] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [voiceAssets, setVoiceAssets] = useState<AssetItem[]>([]);
  const [ttsProviders, setTtsProviders] = useState<TtsProviderInfo[]>([]);
  const [ttsMode, setTtsMode] = useState('mimo');
  // 「单独配置API」区块默认折叠
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // 两个全局 API 配置区块同样默认折叠
  const [globalSectionOpen, setGlobalSectionOpen] = useState(false);
  const [freeSectionOpen, setFreeSectionOpen] = useState(false);
  // 图文创作与语音合成区块同样默认折叠
  const [imageTextOpen, setImageTextOpen] = useState(false);
  const [ttsOpen, setTtsOpen] = useState(false);
  // RunningHub 视频模型目录（全局 API 配置里的视频三级联动）
  const [rhCatalog, setRhCatalog] = useState<RunningHubCatalog | null>(null);
  const [rhLoading, setRhLoading] = useState(false);
  const [rhError, setRhError] = useState('');
  const [rhVendor, setRhVendor] = useState('');
  const [rhLine, setRhLine] = useState('');
  // 视频「模型说明」弹窗
  const [rhSummaryOpen, setRhSummaryOpen] = useState(false);

  useEffect(() => {
    if (!rhSummaryOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRhSummaryOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rhSummaryOpen]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [resp, assetData, providerData] = await Promise.all([
          fetch('/api/config'),
          fetchAssets('voice').catch(() => ({ items: [] as AssetItem[] })),
          fetchTtsProviders().catch((error) => { notifyError(error, '获取语音厂商列表失败'); return null; }),
        ]);
        if (!resp.ok) throw new Error('读取配置失败');
        const data = await resp.json();
        const nextConfig = withGlobalApiDefaults(data.config || {});
        const voices = (assetData.items || []).filter(item => !!item.voice?.voice_id);
        setConfig(nextConfig);
        setPath(data.path || '');
        setVoiceAssets(voices);
        if (providerData?.providers) setTtsProviders(providerData.providers);
        setTtsMode(inferTtsMode(nextConfig, voices));
        setSecretDrafts({});
      } catch (e: unknown) {
        setError(errorMessage(e, '读取配置失败'));
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  // ===== 全局 API 配置：读写与厂商联动 =====
  const globalEnabled = Boolean(getValue(config, 'global_api.enabled'));
  const globalValue = (category: Category, key: string) => (
    String(getValue(config, `global_api.${category}.${key}`) ?? '')
  );
  const setGlobalValue = (category: Category, key: string, value: string | boolean) => {
    setConfig(current => setValue(current, `global_api.${category}.${key}`, value));
  };
  const setGlobalEnabled = (next: boolean) => {
    setConfig(current => setValue(current, 'global_api.enabled', next));
  };
  // 当前生效的全局厂商；缺失或非法时回落到默认厂商
  const globalVendorId = (category: Category) => {
    const stored = globalValue(category, 'vendor').trim().toLowerCase();
    return globalVendorOptions(category).some(item => item.id === stored) ? stored : globalDefaultVendor(category).id;
  };
  // 切换厂商：后端只对空值补默认，因此这里必须主动重置 provider / base_url / model
  const applyGlobalVendor = (category: Category, vendorId: string) => {
    const option = globalVendorOptions(category).find(item => item.id === vendorId);
    if (!option) return;
    setConfig(current => {
      let next = setValue(current, `global_api.${category}.vendor`, option.id);
      next = setValue(next, `global_api.${category}.provider`, option.provider);
      next = setValue(next, `global_api.${category}.base_url`, option.baseUrl);
      next = setValue(next, `global_api.${category}.model`, option.models[0] || '');
      return next;
    });
  };

  // ===== RunningHub 模型目录：厂商 / 产品线 / 模型三级联动 =====
  const loadRunningHubCatalog = async () => {
    setRhLoading(true);
    setRhError('');
    try {
      const data = await fetchRunningHubModels();
      setRhCatalog(data);
    } catch (e: unknown) {
      setRhCatalog(null);
      setRhError(errorMessage(e, '获取 RunningHub 模型目录失败，可手动填写模型路径'));
    } finally {
      setRhLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const data = await fetchRunningHubModels();
        if (active) setRhCatalog(data);
      } catch (e: unknown) {
        if (active) setRhError(errorMessage(e, '获取 RunningHub 模型目录失败，可手动填写模型路径'));
      }
    };
    run();
    return () => { active = false; };
  }, []);

  const globalVideoModel = globalValue('video', 'model').trim();
  const rhGroups = rhCatalog?.groups || [];
  const rhSelectedModel: RunningHubModel | null = (
    (rhCatalog?.models || []).find(item => String(item.api || '').trim() === globalVideoModel) || null
  );
  // 选中模型后同步一、二级，保证下拉与配置值一致
  useEffect(() => {
    if (!rhSelectedModel) return;
    setRhVendor(current => (current === rhSelectedModel.vendor ? current : rhSelectedModel.vendor));
    setRhLine(current => (current === rhSelectedModel.line ? current : rhSelectedModel.line));
  }, [rhSelectedModel]);

  const rhActiveGroup = rhGroups.find(item => item.vendor === rhVendor) || null;
  const rhGroup = rhActiveGroup || rhGroups[0] || null;
  const rhLines = rhGroup?.lines || [];
  const rhActiveLine = rhLines.find(item => item.line === rhLine) || null;
  const rhLineModels = (rhActiveLine || rhLines[0])?.models || [];

  // 目录中支持上传参考视频的「厂商 / 产品线」清单，用于引导改选模型
  const rhReferenceVideoOptions = (() => {
    const seen = new Set<string>();
    const list: { key: string; label: string }[] = [];
    (rhCatalog?.models || []).forEach(item => {
      if (!supportsReferenceVideo(item)) return;
      const vendor = item.vendor_label || item.vendor || '未知厂商';
      const line = item.line || '默认产品线';
      const key = `${vendor}/${line}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ key, label: `${vendor} · ${line}` });
    });
    return list;
  })();

  const setGlobalVideoModel = (api: string) => setGlobalValue('video', 'model', api);

  const handleRhVendorChange = (vendor: string) => {
    setRhVendor(vendor);
    const group = rhGroups.find(item => item.vendor === vendor);
    const firstLine = group?.lines?.[0];
    setRhLine(firstLine?.line || '');
    const firstModel = firstLine?.models?.[0];
    if (firstModel?.api) setGlobalVideoModel(firstModel.api);
  };

  const handleRhLineChange = (line: string) => {
    setRhLine(line);
    const target = (rhGroup?.lines || []).find(item => item.line === line);
    const firstModel = target?.models?.[0];
    if (firstModel?.api) setGlobalVideoModel(firstModel.api);
  };

  const updateField = (field: Field, raw: string | boolean) => {
    const value = field.type === 'number' ? Number(raw) || 0 : raw;
    setConfig(current => setValue(current, field.path, value));
  };

  const save = async () => {
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const resp = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: config }),
      });
      if (!resp.ok) throw new Error('保存配置失败');
      const data = await resp.json();
      setConfig(data.config || {});
      setPath(data.path || '');
      setSecretDrafts({});
      setMessage('配置已保存');
    } catch (e: unknown) {
      setError(errorMessage(e, '保存配置失败'));
    } finally {
      setSaving(false);
    }
  };

  const updateSecretField = (field: Field, raw: string) => {
    setSecretDrafts(current => ({ ...current, [field.path]: raw }));
    setConfig(current => setValue(current, field.path, raw));
  };

  const clonedVoices = voiceAssets.filter(item => !!item.voice?.voice_id);
  const ttsProvider = String(getValue(config, 'tts.provider') || 'mimo');
  const ttsVoice = String(getValue(config, 'tts.voice') || '');
  const ttsProviderInfo = ttsProviders.find(item => item.id === ttsMode);
  const ttsMeta = TTS_PROVIDER_META[ttsMode];
  const ttsModelOptions = ttsMode === 'mimo'
    ? (TTS_PROVIDER_META.mimo?.models || [])
    : ttsProviderInfo?.models?.length
      ? ttsProviderInfo.models.map(item => item.id).filter(Boolean)
      : (ttsMeta?.models || []);
  const providerClonedVoices = clonedVoices.filter(item => item.voice?.provider === ttsMode);
  const activeMyVoice = clonedVoices.find(
    item => item.voice?.provider === ttsProvider && item.voice?.voice_id === ttsVoice,
  );

  // MiMo 模型由音色 / 用途自动决定：预置音色→配音，克隆音色→克隆，文字描述或设计音色→设计。
  useEffect(() => {
    if (loading || ttsMode !== 'mimo') return;
    const autoModel = resolveMimoTtsModel(ttsVoice, voiceAssets);
    setConfig(current => {
      const currentModel = String(getValue(current, 'tts.model') || '');
      return currentModel === autoModel ? current : setValue(current, 'tts.model', autoModel);
    });
  }, [loading, ttsMode, ttsVoice, voiceAssets]);

  const handleTtsModeChange = (mode: string) => {
    setTtsMode(mode);
    if (mode === 'my_voice') return;
    setConfig(current => {
      if (mode === 'mimo') {
        let next = setValue(current, 'tts.provider', 'mimo');
        next = setValue(next, 'tts.model', 'mimo-v2.5-tts');
        next = setValue(next, 'tts.voice', 'mimo_default');
        if (!getValue(next, 'api_providers.mimo.base_url')) {
          next = setValue(next, 'api_providers.mimo.base_url', 'https://api.xiaomimimo.com/v1');
        }
        return next;
      }
      if (mode === 'edge') {
        let next = setValue(current, 'tts.provider', 'edge');
        next = setValue(next, 'tts.model', '');
        next = setValue(next, 'tts.voice', 'zh-CN-YunjianNeural');
        return next;
      }
      if (mode === 'custom') {
        let next = setValue(current, 'tts.provider', 'custom');
        next = setValue(next, 'tts.custom.model', getValue(current, 'tts.custom.model') || 'tts-1');
        next = setValue(next, 'tts.custom.voice', getValue(current, 'tts.custom.voice') || 'alloy');
        return next;
      }
      const meta = TTS_PROVIDER_META[mode];
      const info = ttsProviders.find(item => item.id === mode);
      const models = info?.models?.length ? info.models.map(item => item.id).filter(Boolean) : (meta?.models || []);
      const clonedVoice = clonedVoices.find(item => item.voice?.provider === mode)?.voice?.voice_id;
      let next = setValue(current, 'tts.provider', mode);
      next = setValue(next, 'tts.model', models[0] || info?.default_model || '');
      next = setValue(next, 'tts.voice', clonedVoice || meta?.voices[0] || '');
      if (meta?.baseUrlPath && !getValue(next, meta.baseUrlPath)) {
        next = setValue(next, meta.baseUrlPath, meta.defaultBaseUrl || '');
      }
      return next;
    });
  };

  const handleTtsVoiceChange = (value: string) => {
    setConfig(current => {
      let next = setValue(current, 'tts.voice', value);
      if (ttsMode !== 'mimo') return next;
      next = setValue(next, 'tts.model', resolveMimoTtsModel(value, clonedVoices));
      return next;
    });
  };

  const handleMyVoiceSelect = (assetId: string) => {
    const asset = clonedVoices.find(item => item.id === assetId);
    const voice = asset?.voice;
    if (!voice?.voice_id) return;
    const voiceId = voice.voice_id;
    setConfig(current => {
      let next = setValue(current, 'tts.provider', voice.provider || 'mimo');
      const model =
        voice.model ||
        (voice.provider === 'mimo' ? resolveMimoTtsModel(voiceId, clonedVoices) : '');
      next = setValue(next, 'tts.model', model);
      next = setValue(next, 'tts.voice', voiceId);
      return next;
    });
  };

  

  const renderField = (field: Field) => {
    const value = getValue(config, field.path);
    return (
      <label key={field.path} className="flex flex-col gap-1.5 min-w-0">
        <span className="text-xs font-medium text-white/50">{field.label}</span>
        {field.type === 'boolean' ? (
          <select
            value={String(Boolean(value))}
            onChange={event => updateField(field, event.target.value === 'true')}
            className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
          >
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
        ) : field.type === 'password' ? (
          <input
            type="text"
            value={secretDrafts[field.path] ?? maskSecret(value)}
            onFocus={event => event.currentTarget.select()}
            onChange={event => updateSecretField(field, event.target.value)}
            placeholder="输入新密钥覆盖"
            className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
          />
        ) : (
          <input
            type={field.type === 'number' ? 'number' : 'text'}
            value={String(value ?? '')}
            onChange={event => updateField(field, event.target.value)}
            placeholder={field.placeholder ?? '输入模型 ID'}
            className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
          />
        )}
      </label>
    );
  };

  const agentField = (agentId: string, category: Category, field: string) =>
    getValue(config, `agents.${agentId}.${category}.${field}`);

  const setAgentField = (agentId: string, category: Category, field: string, value: string) => {
    setConfig(current => setValue(current, `agents.${agentId}.${category}.${field}`, value));
  };

  const agentCategories = (agentId: string): Category[] =>
    AGENT_META.find(agent => agent.id === agentId)?.categories || [];

  const runConnectionTest = async (key: string, payload: TestPayload) => {
    setTests(current => ({ ...current, [key]: { status: 'testing' } }));
    try {
      const resp = await fetch('/api/config/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.detail || `服务返回 HTTP ${resp.status}`);
      const level: TestState['status'] = data?.level || (data?.ok ? 'success' : 'error');
      setTests(current => ({ ...current, [key]: { status: level, message: data?.message || '' } }));
    } catch (e: unknown) {
      setTests(current => ({
        ...current,
        [key]: { status: 'error', message: errorMessage(e, '测试失败') },
      }));
    }
  };

  // 统一的小号「测试连接」按钮 + 就近结果提示
  const renderTestControl = (key: string, payload: TestPayload) => {
    const result = tests[key];
    const testing = result?.status === 'testing';
    const tone =
      result?.status === 'success'
        ? 'text-[#8df0b7]'
        : result?.status === 'warning'
          ? 'text-[#ffcf70]'
          : 'text-[#ff8080]';
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={testing}
          onClick={() => runConnectionTest(key, payload)}
          className="flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 text-[11px] font-medium text-white/55 transition hover:border-white/25 hover:bg-white/[0.08] hover:text-[#ff8b9c] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Zap className="h-3 w-3" />}
          测试连接
        </button>
        {result?.message && <span className={`text-[11px] ${tone}`}>{result.message}</span>}
      </div>
    );
  };

  const vendorStoragePath = (agentId: string, category: Category) =>
    `agents.${agentId}.${category === 'image' ? 'imageVendor' : 'vendor'}`;

  // 读取已选厂商；旧配置没有记录厂商时按 provider + base_url 推断
  const detectVendor = (agentId: string, category: Category) => {
    const options = VENDOR_OPTIONS[category];
    const stored = String(getValue(config, vendorStoragePath(agentId, category)) || '');
    if (options.some(option => option.id === stored)) return stored;
    const provider = String(agentField(agentId, category, 'provider') || '');
    const baseUrl = String(agentField(agentId, category, 'base_url') || '').replace(/\/+$/, '');
    const matched = options.find(
      option => option.id !== 'custom'
        && option.provider === provider
        && option.baseUrl.replace(/\/+$/, '') === baseUrl,
    );
    return matched?.id || 'custom';
  };

  // 切换厂商：自动带出 base_url 与推荐模型（均可再修改）
  const applySimpleVendor = (agentId: string, category: Category, vendorId: string) => {
    const option = VENDOR_OPTIONS[category].find(item => item.id === vendorId);
    if (!option) return;
    setConfig(current => {
      let next = setValue(current, vendorStoragePath(agentId, category), vendorId);
      next = setValue(next, `agents.${agentId}.${category}.provider`, option.provider);
      next = setValue(next, `agents.${agentId}.${category}.base_url`, option.baseUrl);
      next = setValue(next, `agents.${agentId}.${category}.model`, option.models[0] || '');
      return next;
    });
  };

  // 单类别 4 项配置：厂商 / base_url / 模型 / api_key
  const renderVendorForm = (agentId: string, category: Category, heading?: string) => {
    const options = VENDOR_OPTIONS[category];
    const vendorId = detectVendor(agentId, category);
    const option = options.find(item => item.id === vendorId) || options[0];
    const baseUrl = String(agentField(agentId, category, 'base_url') || '');
    const model = String(agentField(agentId, category, 'model') || '');
    const provider = String(agentField(agentId, category, 'provider') || option.provider);
    const protocols = CUSTOM_PROTOCOLS[category];
    return (
      <div key={`${agentId}-${category}`} className="rounded-xl border border-white/10 bg-white/[0.05] p-3">
        {heading && <h4 className="mb-2 text-xs font-semibold text-white/70">{heading}</h4>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">厂商</span>
            <select
              value={vendorId}
              onChange={event => applySimpleVendor(agentId, category, event.target.value)}
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            >
              {options.map(item => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">base_url</span>
            <input
              type="text"
              value={baseUrl}
              onChange={event => setAgentField(agentId, category, 'base_url', event.target.value)}
              placeholder={vendorId === 'custom' ? '填写兼容接口或中转站地址' : '留空则使用厂商默认地址'}
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            />
          </label>
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">模型</span>
            <ModelPicker
              value={model}
              options={option.models}
              placeholder={option.models[0] || '填写模型 ID'}
              onChange={next => setAgentField(agentId, category, 'model', next)}
            />
          </div>
          {renderField({
            path: `agents.${agentId}.${category}.api_key`,
            label: 'api_key API 密钥',
            type: 'password',
          })}
          {vendorId === 'custom' && protocols.length > 1 && (
            <label className="flex flex-col gap-1.5 min-w-0">
              <span className="text-xs font-medium text-white/50">接口协议</span>
              <select
                value={provider || protocols[0]}
                onChange={event => setAgentField(agentId, category, 'provider', event.target.value)}
                className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
              >
                {provider && !protocols.includes(provider) && (
                  <option value={provider}>{PROVIDER_LABELS[provider] || provider}</option>
                )}
                {protocols.map(item => (
                  <option key={item} value={item}>{PROVIDER_LABELS[item] || item}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        {renderTestControl(`simple.${agentId}.${category}`, {
          category,
          provider,
          base_url: baseUrl,
          model,
          api_key: String(getValue(config, `agents.${agentId}.${category}.api_key`) || ''),
        })}
        {vendorId === 'custom' && (
          <p className="mt-2 text-[11px] text-[#ffcf70]">
            自定义支持任意兼容接口或中转站：填写 base_url 与模型，需要时选择接口协议。
          </p>
        )}
      </div>
    );
  };

  // ===== 多类别智能体：模式切换（一个厂商通用 / 自定义） =====
  const agentMode = (agentId: string): 'vendor' | 'custom' => {
    const stored = String(getValue(config, `agents.${agentId}.mode`) || '');
    return stored === 'custom' ? 'custom' : 'vendor';
  };

  const setAgentMode = (agentId: string, mode: 'vendor' | 'custom') => {
    setConfig(current => setValue(current, `agents.${agentId}.mode`, mode));
  };

  // 读取该智能体已选的通用厂商；旧配置按 provider + base_url 推断
  const detectMultiVendor = (agentId: string) => {
    const stored = String(getValue(config, `agents.${agentId}.vendor`) || '');
    if (MULTI_VENDORS.some(vendor => vendor.id === stored)) return stored;
    const categories = agentCategories(agentId);
    const matched = MULTI_VENDORS.find(vendor => vendor.id !== 'custom' && categories.every(category => {
      const provider = String(agentField(agentId, category, 'provider') || '');
      const baseUrl = String(agentField(agentId, category, 'base_url') || '').replace(/\/+$/, '');
      return provider === vendor.protocols[category]
        && (!baseUrl || baseUrl === vendor.baseUrl.replace(/\/+$/, ''));
    }));
    return matched?.id || 'custom';
  };

  // 切换通用厂商：自动带出接口地址、三类模型与接口协议（密钥保留、均可再修改）
  const applyMultiVendor = (agentId: string, vendorId: string) => {
    const vendor = MULTI_VENDORS.find(item => item.id === vendorId);
    if (!vendor) return;
    setConfig(current => {
      const next = setValue(current, `agents.${agentId}.vendor`, vendorId);
      if (vendorId === 'custom') return next; // 自定义保留已填内容，由用户自行修改
      let merged = next;
      agentCategories(agentId).forEach(category => {
        merged = setValue(merged, `agents.${agentId}.${category}.provider`, vendor.protocols[category]);
        merged = setValue(merged, `agents.${agentId}.${category}.base_url`, vendor.baseUrl);
        merged = setValue(merged, `agents.${agentId}.${category}.model`, vendor.models[category]?.[0] || '');
      });
      return merged;
    });
  };

  // 读取该智能体各类别一致的共享值；不一致时返回第一个非空值便于展示
  const agentSharedValue = (agentId: string, categories: Category[], field: 'api_key' | 'base_url') => {
    if (!categories.length) return '';
    const values = categories.map(category => String(agentField(agentId, category, field) || ''));
    if (values.every(value => value === values[0])) return values[0];
    return values.find(value => value.trim().length > 0) || '';
  };

  const setAgentSharedValue = (
    agentId: string,
    categories: Category[],
    field: 'api_key' | 'base_url',
    value: string,
  ) => {
    if (field === 'api_key') {
      setSecretDrafts(current => ({ ...current, [`agent.${agentId}.api_key`]: value }));
    }
    setConfig(current => {
      let next = current;
      categories.forEach(category => {
        next = setValue(next, `agents.${agentId}.${category}.${field}`, value);
      });
      return next;
    });
  };

  // ===== 自定义配置：每个类别可添加多条，激活项镜像到扁平块供后端读取 =====
  const readCustom = (agentId: string, category: Category): CustomState => {
    const raw = getValue(config, `agents.${agentId}.custom.${category}`);
    const items: CustomItem[] = Array.isArray(raw?.items) ? raw.items : [];
    return { items, active: String(raw?.active || '') };
  };

  const writeCustom = (agentId: string, category: Category, next: CustomState) => {
    setConfig(current => setValue(current, `agents.${agentId}.custom.${category}`, next));
  };

  const mirrorCustom = (agentId: string, category: Category, item: CustomItem) => {
    setConfig(current => {
      const basePath = `agents.${agentId}.${category}`;
      let next = setValue(current, `${basePath}.provider`, item.provider);
      next = setValue(next, `${basePath}.base_url`, item.base_url);
      next = setValue(next, `${basePath}.model`, item.model);
      next = setValue(next, `${basePath}.api_key`, item.api_key);
      return next;
    });
  };

  const addCustomItem = (agentId: string, category: Category, protocols: string[]) => {
    const state = readCustom(agentId, category);
    const item: CustomItem = {
      id: `item-${Date.now()}`,
      name: `配置 ${state.items.length + 1}`,
      provider: protocols[0] || '',
      base_url: '',
      model: '',
      api_key: '',
    };
    writeCustom(agentId, category, { items: [...state.items, item], active: state.active || item.id });
    if (!state.active) mirrorCustom(agentId, category, item);
  };

  const updateCustomItem = (
    agentId: string,
    category: Category,
    itemId: string,
    field: keyof Omit<CustomItem, 'id'>,
    value: string,
  ) => {
    const state = readCustom(agentId, category);
    const items = state.items.map(item => (item.id === itemId ? { ...item, [field]: value } : item));
    writeCustom(agentId, category, { items, active: state.active });
    if (state.active === itemId && field !== 'name') {
      const activeItem = items.find(item => item.id === itemId);
      if (activeItem) mirrorCustom(agentId, category, activeItem);
    }
  };

  const activateCustomItem = (agentId: string, category: Category, itemId: string) => {
    const state = readCustom(agentId, category);
    const item = state.items.find(entry => entry.id === itemId);
    if (!item) return;
    writeCustom(agentId, category, { items: state.items, active: itemId });
    mirrorCustom(agentId, category, item);
  };

  const removeCustomItem = (agentId: string, category: Category, itemId: string) => {
    const state = readCustom(agentId, category);
    const items = state.items.filter(item => item.id !== itemId);
    if (!items.length) {
      writeCustom(agentId, category, { items: [], active: '' });
      return;
    }
    const active = state.active === itemId ? items[0].id : state.active;
    writeCustom(agentId, category, { items, active });
    if (state.active === itemId) mirrorCustom(agentId, category, items[0]);
  };

  const renderCustomItems = (
    agentId: string,
    category: Category,
    protocols: string[],
    heading?: string,
  ) => {
    const state = readCustom(agentId, category);
    return (
      <div key={`custom-${agentId}-${category}`} className="rounded-xl border border-white/10 bg-white/[0.05] p-3">
        <div className="mb-2 flex items-center gap-2">
          <h4 className="text-xs font-semibold text-white/70">{heading || CATEGORY_LABELS[category]}</h4>
          <button
            type="button"
            onClick={() => addCustomItem(agentId, category, protocols)}
            className="ml-auto rounded-lg border border-[rgba(255,45,85,0.4)] px-2 py-1 text-[11px] font-medium text-[#ff8b9c] transition hover:bg-white/[0.08]"
          >
            添加配置
          </button>
        </div>
        {state.items.length === 0 && (
          <p className="text-[11px] leading-relaxed text-white/40">
            尚未添加配置。点击「添加配置」后填写 base_url、模型与密钥，激活后生效。
          </p>
        )}
        <div className="space-y-2">
          {state.items.map(item => {
            const active = state.active === item.id;
            const apiDraft =
              secretDrafts[`agents.${agentId}.custom.${category}.items.${item.id}.api_key`] ??
              maskSecret(item.api_key);
            return (
              <div
                key={item.id}
                className={`rounded-lg border p-2 ${active ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)]' : 'border-white/10'}`}
              >
                <div className="mb-2 flex items-center gap-2">
                  <input
                    type="text"
                    value={item.name}
                    onChange={event => updateCustomItem(agentId, category, item.id, 'name', event.target.value)}
                    placeholder="配置名称"
                    className="h-8 flex-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                  />
                  <button
                    type="button"
                    onClick={() => activateCustomItem(agentId, category, item.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'bg-[#ff2d55] text-white'
                        : 'border border-white/10 text-white/55 hover:bg-white/[0.08]'
                    }`}
                  >
                    {active ? '已激活' : '激活'}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeCustomItem(agentId, category, item.id)}
                    className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-white/50 transition hover:bg-[rgba(248,81,73,0.12)] hover:text-[#ff8080]"
                  >
                    删除
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {protocols.length > 1 && (
                    <label className="flex flex-col gap-1 min-w-0">
                      <span className="text-[11px] font-medium text-white/50">接口协议</span>
                      <select
                        value={item.provider || protocols[0]}
                        onChange={event => updateCustomItem(agentId, category, item.id, 'provider', event.target.value)}
                        className="h-9 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                      >
                        {item.provider && !protocols.includes(item.provider) && (
                          <option value={item.provider}>{PROVIDER_LABELS[item.provider] || item.provider}</option>
                        )}
                        {protocols.map(option => (
                          <option key={option} value={option}>{PROVIDER_LABELS[option] || option}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="flex flex-col gap-1 min-w-0">
                    <span className="text-[11px] font-medium text-white/50">base_url</span>
                    <input
                      type="text"
                      value={item.base_url}
                      onChange={event => updateCustomItem(agentId, category, item.id, 'base_url', event.target.value)}
                      placeholder="接口地址或中转站地址"
                      className="h-9 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 min-w-0">
                    <span className="text-[11px] font-medium text-white/50">模型</span>
                    <input
                      type="text"
                      value={item.model}
                      onChange={event => updateCustomItem(agentId, category, item.id, 'model', event.target.value)}
                      placeholder="填写模型 ID"
                      className="h-9 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 min-w-0">
                    <span className="text-[11px] font-medium text-white/50">api_key</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={apiDraft}
                      onChange={event =>
                        updateCustomItem(agentId, category, item.id, 'api_key', event.target.value)
                      }
                      placeholder="填写 API Key"
                      className="h-9 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-xs text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                    />
                  </label>
                </div>
                {renderTestControl(`custom.${agentId}.${category}.${item.id}`, {
                  category,
                  provider: item.provider || protocols[0] || '',
                  base_url: item.base_url,
                  model: item.model,
                  api_key: item.api_key,
                })}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // ===== 一个厂商通用：共享一份密钥与地址，自动带出三类模型（均可修改） =====
  const renderMultiVendorPanel = (agent: AgentMeta) => {
    const categories = agent.categories;
    const vendorId = detectMultiVendor(agent.id);
    const vendor = MULTI_VENDORS.find(item => item.id === vendorId) || MULTI_VENDORS[0];
    const keyDraft =
      secretDrafts[`agent.${agent.id}.api_key`] ??
      maskSecret(agentSharedValue(agent.id, categories, 'api_key'));
    const sharedBaseUrl = agentSharedValue(agent.id, categories, 'base_url');
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.05] p-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">厂商</span>
            <select
              value={vendorId}
              onChange={event => applyMultiVendor(agent.id, event.target.value)}
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            >
              {MULTI_VENDORS.map(item => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">api_key API 密钥</span>
            <input
              type="password"
              autoComplete="new-password"
              value={keyDraft}
              onFocus={event => event.currentTarget.select()}
              onChange={event => setAgentSharedValue(agent.id, categories, 'api_key', event.target.value)}
              placeholder="输入新密钥覆盖"
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            />
          </label>
          <label className="flex flex-col gap-1.5 min-w-0 sm:col-span-2">
            <span className="text-xs font-medium text-white/50">base_url（可填中转站地址）</span>
            <input
              type="text"
              value={sharedBaseUrl}
              onChange={event => setAgentSharedValue(agent.id, categories, 'base_url', event.target.value)}
              placeholder="留空则使用该厂商默认接口地址"
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            />
          </label>
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {categories.map(category => {
            const model = String(agentField(agent.id, category, 'model') || '');
            const options = vendor.models[category] || [];
            return (
              <div key={category} className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-white/50">{CATEGORY_LABELS[category]}</span>
                <ModelPicker
                  value={model}
                  options={options}
                  placeholder={options[0] || '填写模型 ID'}
                  onChange={next => setAgentField(agent.id, category, 'model', next)}
                />
                {renderTestControl(`multi.${agent.id}.${category}`, {
                  category,
                  provider: String(agentField(agent.id, category, 'provider') || ''),
                  base_url: String(agentField(agent.id, category, 'base_url') || sharedBaseUrl),
                  model,
                  api_key: String(
                    agentField(agent.id, category, 'api_key')
                    || agentSharedValue(agent.id, categories, 'api_key'),
                  ),
                })}
              </div>
            );
          })}
        </div>
        {vendorId === 'custom' && (
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {categories.map(category => {
              const provider = String(agentField(agent.id, category, 'provider') || '');
              const options = CUSTOM_PROTOCOLS[category];
              return (
                <label key={`protocol-${category}`} className="flex flex-col gap-1.5 min-w-0">
                  <span className="text-xs font-medium text-white/50">
                    {CATEGORY_LABELS[category]}接口协议
                  </span>
                  <select
                    value={provider || options[0]}
                    onChange={event => setAgentField(agent.id, category, 'provider', event.target.value)}
                    className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                  >
                    {provider && !options.includes(provider) && (
                      <option value={provider}>{PROVIDER_LABELS[provider] || provider}</option>
                    )}
                    {options.map(option => (
                      <option key={option} value={option}>{PROVIDER_LABELS[option] || option}</option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-white/40">
          {vendorId === 'custom'
            ? '自定义厂商 / 中转站：填写统一的 base_url 与密钥，并为每类模型选择接口协议后填写模型 ID。'
            : '选择厂商后自动带出 base_url、接口协议与推荐模型，密钥一份通用；以上内容均可修改。'}
        </p>
      </div>
    );
  };

  // 多类别智能体：模式切换（一个厂商通用 / 自定义多条目）
  const renderMultiBody = (agent: AgentMeta) => {
    const mode = agentMode(agent.id);
    const expanded = !!expandedCustom[agent.id];
    const gridCols = agent.categories.length >= 3 ? 'xl:grid-cols-3' : 'xl:grid-cols-2';
    return (
      <>
        <div className="mb-2 inline-flex rounded-lg border border-white/10 bg-white/[0.05] p-0.5">
          <button
            type="button"
            onClick={() => setAgentMode(agent.id, 'vendor')}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              mode === 'vendor' ? 'bg-[#ff2d55] text-white' : 'text-white/55 hover:bg-white/[0.08]'
            }`}
          >
            一个厂商通用
          </button>
          <button
            type="button"
            onClick={() => setAgentMode(agent.id, 'custom')}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              mode === 'custom' ? 'bg-[#ff2d55] text-white' : 'text-white/55 hover:bg-white/[0.08]'
            }`}
          >
            自定义
          </button>
        </div>
        {mode === 'vendor' ? renderMultiVendorPanel(agent) : (
          <div className="rounded-xl border border-white/10 bg-white/[0.04]">
            <button
              type="button"
              onClick={() => setExpandedCustom(current => ({ ...current, [agent.id]: !current[agent.id] }))}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
            >
              {expanded
                ? <ChevronDown className="h-4 w-4 shrink-0 text-white/40" />
                : <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />}
              <span className="text-xs font-semibold text-white/70">自定义配置</span>
              <span className="ml-auto text-[11px] text-white/40">文本 / 生图 / 视频分别添加并激活</span>
            </button>
            {expanded && (
              <div className={`grid grid-cols-1 gap-3 px-3 pb-3 ${gridCols}`}>
                {agent.categories.map(category => (
                  renderCustomItems(agent.id, category, CUSTOM_PROTOCOLS[category])
                ))}
              </div>
            )}
          </div>
        )}
      </>
    );
  };

  // ===== 图文创作：沿用 RedInk 的「统一服务商 + 自由配置」形式 =====
  const renderImageTextAggregate = () => {
    const agentId = 'image_text';
    const categories: Category[] = ['text', 'image'];
    const keyDraft =
      secretDrafts[`agent.${agentId}.api_key`] ??
      maskSecret(agentSharedValue(agentId, categories, 'api_key'));
    const sharedBaseUrl = agentSharedValue(agentId, categories, 'base_url');
    const textModel = String(agentField(agentId, 'text', 'model') || '');
    const imageModel = String(agentField(agentId, 'image', 'model') || '');
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.05] p-3">
        <div className="mb-2">
          <h4 className="text-xs font-semibold text-white/70">统一服务商配置</h4>
          <p className="mt-0.5 text-[11px] leading-relaxed text-white/40">
            同一服务商（或中转站）同时提供文本与图片接口时，填写一份 API Key 与 Base URL，再分别填写文本模型与图片模型即可。
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">api_key API 密钥</span>
            <input
              type="password"
              autoComplete="new-password"
              value={keyDraft}
              onFocus={event => event.currentTarget.select()}
              onChange={event => setAgentSharedValue(agentId, categories, 'api_key', event.target.value)}
              placeholder="输入新密钥覆盖"
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            />
          </label>
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">base_url（可填中转站地址）</span>
            <input
              type="text"
              value={sharedBaseUrl}
              onChange={event => setAgentSharedValue(agentId, categories, 'base_url', event.target.value)}
              placeholder="留空则使用默认接口地址"
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            />
          </label>
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">文本模型</span>
            <ModelPicker
              value={textModel}
              options={IMAGE_TEXT_TEXT_MODELS}
              placeholder="填写文本模型 ID"
              onChange={next => setAgentField(agentId, 'text', 'model', next)}
            />
            {renderTestControl('imagetext.text', {
              category: 'text',
              provider: String(agentField(agentId, 'text', 'provider') || 'openai_compatible'),
              base_url: String(agentField(agentId, 'text', 'base_url') || sharedBaseUrl),
              model: textModel,
              api_key: String(agentField(agentId, 'text', 'api_key') || ''),
            })}
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">图片模型</span>
            <ModelPicker
              value={imageModel}
              options={IMAGE_TEXT_IMAGE_MODELS}
              placeholder="填写图片模型 ID"
              onChange={next => setAgentField(agentId, 'image', 'model', next)}
            />
            {renderTestControl('imagetext.image', {
              category: 'image',
              provider: String(agentField(agentId, 'image', 'provider') || 'image_api'),
              base_url: String(agentField(agentId, 'image', 'base_url') || sharedBaseUrl),
              model: imageModel,
              api_key: String(agentField(agentId, 'image', 'api_key') || ''),
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderImageTextBody = () => {
    const agentId = 'image_text';
    const expanded = !!expandedCustom[agentId];
    return (
      <>
        {renderImageTextAggregate()}
        <div className="mt-2 rounded-xl border border-white/10 bg-white/[0.04]">
          <button
            type="button"
            onClick={() => setExpandedCustom(current => ({ ...current, [agentId]: !current[agentId] }))}
            className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
          >
            {expanded
              ? <ChevronDown className="h-4 w-4 shrink-0 text-white/40" />
              : <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />}
            <span className="text-xs font-semibold text-white/70">自由配置</span>
            <span className="ml-auto text-[11px] text-white/40">文本 / 图片服务商可分别添加多个，激活后生效</span>
          </button>
          {expanded && (
            <div className="grid grid-cols-1 gap-3 px-3 pb-3 xl:grid-cols-2">
              {renderCustomItems(agentId, 'text', IMAGE_TEXT_PROTOCOLS.text, '文本模型服务商')}
              {renderCustomItems(agentId, 'image', IMAGE_TEXT_PROTOCOLS.image, '图片模型服务商')}
            </div>
          )}
        </div>
      </>
    );
  };

  // 按智能体所需类别与配置形式分发
  const renderAgentBody = (agent: AgentMeta) => {
    switch (agent.shape) {
      case 'image-text':
        return renderImageTextBody();
      case 'multi':
        return renderMultiBody(agent);
      case 'text-image':
        return (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {renderVendorForm(agent.id, 'text', '文本模型')}
            {renderVendorForm(agent.id, 'image', '生图模型')}
          </div>
        );
      case 'single-video':
        return renderVendorForm(agent.id, 'video');
      case 'single-text':
      default:
        return renderVendorForm(agent.id, 'text');
    }
  };

  // ===== 全局 API 配置：文本 / 图片 / 视频三类模型 =====
  const globalTestPayload = (category: Category): TestPayload => ({
    category,
    provider: globalValue(category, 'provider') || globalDefaultVendor(category).provider,
    base_url: globalValue(category, 'base_url'),
    model: globalValue(category, 'model'),
    api_key: globalValue(category, 'api_key'),
  });

  // 「自定义」时的接口协议：既可选真实厂商，也可选中转站（OpenAI 兼容）
  const renderGlobalProtocolField = (category: Category) => {
    const provider = globalValue(category, 'provider') || globalDefaultVendor(category).provider;
    return (
      <label className="flex flex-col gap-1.5 min-w-0">
        <span className="text-xs font-medium text-white/50">接口协议</span>
        <select
          value={provider}
          onChange={event => setGlobalValue(category, 'provider', event.target.value)}
          className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
        >
          {!GLOBAL_CUSTOM_PROTOCOLS.includes(provider) && (
            <option value={provider}>{globalProviderLabel(provider)}</option>
          )}
          {GLOBAL_CUSTOM_PROTOCOLS.map(item => (
            <option key={item} value={item}>{globalProviderLabel(item)}</option>
          ))}
        </select>
      </label>
    );
  };

  const globalInputClass =
    'h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]';

  // 文本 / 图片小卡片：厂商 / base_url / 模型 / api_key
  const renderGlobalVendorCard = (category: Category) => {
    const option = globalVendorOptions(category).find(item => item.id === globalVendorId(category))
      || globalDefaultVendor(category);
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.05] p-3">
        <h3 className="mb-2 text-sm font-semibold text-white/75">{GLOBAL_CATEGORY_LABELS[category]}</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">厂商</span>
            <select
              value={option.id}
              onChange={event => applyGlobalVendor(category, event.target.value)}
              className={globalInputClass}
            >
              {globalVendorOptions(category).map(item => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">base_url</span>
            <input
              type="text"
              value={globalValue(category, 'base_url')}
              onChange={event => setGlobalValue(category, 'base_url', event.target.value)}
              placeholder={option.id === 'custom' ? '填写兼容接口或中转站地址' : '留空则使用厂商默认地址'}
              className={globalInputClass}
            />
          </label>
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">模型</span>
            <ModelPicker
              value={globalValue(category, 'model')}
              options={option.models}
              placeholder={option.models[0] || '填写模型 ID'}
              onChange={next => setGlobalValue(category, 'model', next)}
            />
          </div>
          {renderField({
            path: `global_api.${category}.api_key`,
            label: 'api_key API 密钥',
            type: 'password',
          })}
          {option.id === 'custom' && renderGlobalProtocolField(category)}
        </div>
        {renderTestControl(`global.${category}`, globalTestPayload(category))}
        {option.id === 'custom' && (
          <p className="mt-2 text-[11px] text-[#ffcf70]">
            自定义支持任意厂商接口或中转站：填写 base_url 与模型，并按接口选择协议。
          </p>
        )}
      </div>
    );
  };

  // 「动作迁移」流水线的强约束提示：仅支持上传参考视频的模型可用
  const renderActionTransferHint = (canReferenceVideo: boolean) => {
    if (canReferenceVideo) {
      return (
        <p className="mt-1.5 text-[11px] font-medium text-[#8df0b7]">
          可用于「{ACTION_TRANSFER_NAME}」流水线
        </p>
      );
    }
    return (
      <div className="mt-2 rounded-md border border-[rgba(255,184,0,0.4)] bg-[rgba(255,184,0,0.12)] px-2.5 py-2 text-[11px] leading-relaxed text-[#ffcf70]">
        <p className="font-medium">
          「{ACTION_TRANSFER_NAME}」需要支持上传参考视频的模型，当前模型不可用于该流水线。
        </p>
        {rhReferenceVideoOptions.length ? (
          <p className="mt-1">
            可改选支持上传参考视频的：
            {rhReferenceVideoOptions.slice(0, 5).map(item => (
              <span
                key={item.key}
                className="mr-1 mt-1 inline-block rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-[#ffcf70] ring-1 ring-[rgba(255,184,0,0.35)]"
              >
                {item.label}
              </span>
            ))}
            {rhReferenceVideoOptions.length > 5 ? `等 ${rhReferenceVideoOptions.length} 个产品线` : null}
          </p>
        ) : (
          <p className="mt-1">
            目录中暂未找到支持上传参考视频的模型，请改用「自定义」厂商并填写支持视频参考的模型路径。
          </p>
        )}
      </div>
    );
  };

  // 视频卡片内的精简摘要：模型名 + 关键徽标 + 价格 + 打开「模型说明」弹窗
  const renderRunningHubSummary = (model: RunningHubModel) => {
    const canReferenceVideo = supportsReferenceVideo(model);
    return (
      <div className="mt-3 rounded-lg border border-[rgba(255,45,85,0.25)] bg-[rgba(255,45,85,0.1)] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-white/75">{model.name || model.id}</span>
          <span className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] text-white/50 ring-1 ring-white/20">
            {RUNNINGHUB_CAPABILITY_LABELS[model.capability] || model.capability}
          </span>
          {model.native_audio ? (
            <span className="rounded-md bg-[rgba(74,222,128,0.14)] px-2 py-0.5 text-[11px] text-[#8df0b7] ring-1 ring-[rgba(74,222,128,0.35)]">
              支持原生音频
            </span>
          ) : (
            <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-white/50 ring-1 ring-white/20">
              不支持原生音频
            </span>
          )}
          {canReferenceVideo ? (
            <span className="rounded-md bg-[rgba(74,222,128,0.14)] px-2 py-0.5 text-[11px] text-[#8df0b7] ring-1 ring-[rgba(74,222,128,0.35)]">
              支持上传参考视频
            </span>
          ) : (
            <span className="rounded-md bg-[rgba(248,81,73,0.12)] px-2 py-0.5 text-[11px] text-[#ff8080] ring-1 ring-[rgba(248,81,73,0.35)]">
              不支持上传参考视频
            </span>
          )}
          <button
            type="button"
            onClick={() => setRhSummaryOpen(true)}
            className="ml-auto shrink-0 rounded-md border border-[rgba(255,45,85,0.4)] bg-white/[0.05] px-2 py-0.5 text-[11px] text-[#ff8b9c] transition hover:bg-[rgba(255,45,85,0.14)]"
          >
            查看模型说明
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-white/55">
          价格：{model.price_display || model.price_text || '价格详见官方页面'}
          {model.price_unit_note ? <span className="text-white/50">（{model.price_unit_note}）</span> : null}
        </p>
        {renderActionTransferHint(canReferenceVideo)}
      </div>
    );
  };

  // 「模型说明」弹窗：完整简介 + 参考视频能力 + 官方文档
  const renderRunningHubSummaryModal = () => {
    if (!rhSummaryOpen || !rhSelectedModel) return null;
    const model = rhSelectedModel;
    const canReferenceVideo = supportsReferenceVideo(model);
    const infoRow = (label: string, value: string, mono = false) => (
      <div className="flex items-start gap-3 text-xs">
        <span className="w-24 shrink-0 text-white/40">{label}</span>
        <span
          className={`min-w-0 flex-1 break-all ${mono ? 'font-mono text-[11px] text-white/50' : 'text-white/70'}`}
        >
          {value}
        </span>
      </div>
    );
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        onClick={() => setRhSummaryOpen(false)}
      >
        <div
          className="flex max-h-[70vh] w-full max-w-lg flex-col overflow-hidden glass-panel rounded-[26px] shadow-2xl"
          onClick={event => event.stopPropagation()}
        >
          <div className="flex items-center gap-2 border-b border-white/[0.08] px-4 py-3">
            <h3 className="shrink-0 text-sm font-semibold text-white/75">模型说明</h3>
            <span className="truncate text-xs text-white/50">{model.name || model.id}</span>
            <button
              type="button"
              aria-label="关闭模型说明"
              onClick={() => setRhSummaryOpen(false)}
              className="ml-auto shrink-0 rounded-md p-1 text-white/40 transition hover:bg-white/[0.08] hover:text-white/55"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
            {infoRow('模型名称', model.name || model.id)}
            {infoRow('厂商', model.vendor_label || model.vendor || '—')}
            {model.line ? infoRow('产品线', model.line) : null}
            {infoRow('能力', RUNNINGHUB_CAPABILITY_LABELS[model.capability] || model.capability)}
            {infoRow('原生音频', model.native_audio ? '支持' : '不支持')}
            {model.reference_audio ? infoRow('参考音频', '支持') : null}
            {infoRow('上传参考视频', canReferenceVideo ? '支持' : '不支持')}
            {infoRow('价格', model.price_display || model.price_text || '未采集到价格，以官方页面为准')}
            {model.price_unit_note ? infoRow('计价口径', model.price_unit_note) : null}
            {infoRow('模型路径', model.api || model.id, true)}
            {model.summary ? (
              <div className="rounded-lg bg-white/[0.04] px-3 py-2 text-[11px] leading-relaxed text-white/55">
                {model.summary}
              </div>
            ) : null}
            {model.doc ? (
              <a
                href={model.doc}
                target="_blank"
                rel="noreferrer"
                className="inline-block text-[11px] text-[#ff8b9c] hover:underline"
              >
                查看官方文档
              </a>
            ) : null}
            {renderActionTransferHint(canReferenceVideo)}
          </div>
        </div>
      </div>
    );
  };

  // 视频小卡片：默认 RunningHub，按厂商 / 产品线 / 模型三级联动选择
  const renderGlobalVideoCard = () => {
    const option = globalVendorOptions('video').find(item => item.id === globalVendorId('video'))
      || globalDefaultVendor('video');
    const model = globalValue('video', 'model');
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.05] p-3">
        <h3 className="mb-2 text-sm font-semibold text-white/75">{GLOBAL_CATEGORY_LABELS.video}</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">厂商</span>
            <select
              value={option.id}
              onChange={event => applyGlobalVendor('video', event.target.value)}
              className={globalInputClass}
            >
              {globalVendorOptions('video').map(item => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">base_url</span>
            <input
              type="text"
              value={globalValue('video', 'base_url')}
              onChange={event => setGlobalValue('video', 'base_url', event.target.value)}
              placeholder={option.id === 'custom' ? '填写兼容接口或中转站地址' : '留空则使用厂商默认地址'}
              className={globalInputClass}
            />
          </label>
          {option.id === 'runninghub' ? (
            <>
              <label className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-white/50">模型厂商</span>
                <select
                  value={rhGroup?.vendor || ''}
                  onChange={event => handleRhVendorChange(event.target.value)}
                  disabled={rhLoading || !rhGroups.length}
                  className={globalInputClass}
                >
                  {!rhGroups.length && <option value="">目录未就绪</option>}
                  {rhGroups.map(group => (
                    <option key={group.vendor} value={group.vendor}>
                      {group.vendor_label || group.vendor}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-white/50">产品线</span>
                <select
                  value={rhActiveLine?.line || rhLines[0]?.line || ''}
                  onChange={event => handleRhLineChange(event.target.value)}
                  disabled={rhLoading || !rhLines.length}
                  className={globalInputClass}
                >
                  {!rhLines.length && <option value="">目录未就绪</option>}
                  {rhLines.map(line => (
                    <option key={line.line} value={line.line}>{line.line}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-white/50">模型名称</span>
                <select
                  value={rhSelectedModel?.api || ''}
                  onChange={event => setGlobalVideoModel(event.target.value)}
                  disabled={rhLoading || !rhLineModels.length}
                  className={globalInputClass}
                >
                  <option value="">
                    {rhLineModels.length ? '选择模型（当前为手填路径）' : '目录未就绪'}
                  </option>
                  {rhLineModels.map(item => (
                    <option key={item.api || item.id} value={item.api}>
                      {[
                        item.name || item.id,
                        item.price_display,
                        supportsReferenceVideo(item) ? '支持参考视频' : '不支持参考视频',
                      ].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-white/50">模型路径（可手动修改）</span>
                <input
                  type="text"
                  value={model}
                  onChange={event => setGlobalValue('video', 'model', event.target.value)}
                  placeholder="/openapi/v2/xxx/model/task-code"
                  className={globalInputClass}
                />
              </label>
            </>
          ) : (
            <>
              {renderGlobalProtocolField('video')}
              <div className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs font-medium text-white/50">模型</span>
                <ModelPicker
                  value={model}
                  options={option.models}
                  placeholder={option.models[0] || '填写模型 ID'}
                  onChange={next => setGlobalValue('video', 'model', next)}
                />
              </div>
            </>
          )}
          {renderField({
            path: 'global_api.video.api_key',
            label: 'api_key API 密钥',
            type: 'password',
          })}
        </div>
        {option.id === 'runninghub' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {rhLoading && (
              <span className="flex items-center gap-1 text-[11px] text-white/40">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在加载 RunningHub 模型目录…
              </span>
            )}
            {!rhLoading && rhError && (
              <>
                <span className="text-[11px] text-[#ffcf70]">{rhError}</span>
                <button
                  type="button"
                  onClick={loadRunningHubCatalog}
                  className="rounded-md border border-white/10 px-2 py-0.5 text-[11px] text-white/55 transition hover:border-white/25 hover:text-[#ff8b9c]"
                >
                  重新加载
                </button>
              </>
            )}
            {!rhLoading && !rhError && !rhSelectedModel && (
              <span className="text-[11px] text-[#ffcf70]">
                {model ? '当前模型路径不在目录中，可手动修改或重新选择模型。' : '请选择模型，或直接填写模型路径。'}
              </span>
            )}
          </div>
        )}
        {option.id === 'custom' && (
          <p className="mt-2 text-[11px] text-[#ffcf70]">
            自定义支持任意视频接口或中转站：选择协议后填写 base_url 与模型。
          </p>
        )}
        {rhSelectedModel && renderRunningHubSummary(rhSelectedModel)}
        {renderTestControl('global.video', globalTestPayload('video'))}
      </div>
    );
  };

  const renderGlobalSection = () => (
    <section className="glass-panel rounded-[26px] p-4 sm:p-5">
      <button
        type="button"
        onClick={() => setGlobalSectionOpen(current => !current)}
        className="flex w-full items-start gap-2 text-left"
      >
        {globalSectionOpen
          ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-white/40" />
          : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-white/40" />}
        <span className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-white/85">全局 API 配置</h2>
          <span className="mt-1 block text-xs text-white/50">
            勾选启用后，整个项目统一使用这里的文本 / 图片 / 视频模型，无需逐个智能体配置；图文创作不使用全局配置，仍见下方专属区块。
          </span>
        </span>
        <span className={`shrink-0 text-[11px] ${globalEnabled ? 'text-[#8df0b7]' : 'text-white/40'}`}>
          {globalEnabled ? '已启用：全站生效（图文创作除外）' : '未启用：各智能体使用「单独配置API」'}
        </span>
        <span className="shrink-0 text-[11px] text-white/40">{globalSectionOpen ? '收起' : '展开'}</span>
      </button>
      {globalSectionOpen && (
        <>
          <label className="mb-4 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
            <input
              type="checkbox"
              checked={globalEnabled}
              onChange={event => setGlobalEnabled(event.target.checked)}
              className="h-4 w-4 rounded border-white/20 text-[#ff8b9c]"
            />
            <span className="text-xs font-medium text-white/70">启用全局 API 配置（整个项目都用这里的配置）</span>
          </label>
          <div className="flex flex-col gap-4">
            {renderGlobalVendorCard('text')}
            {renderGlobalVendorCard('image')}
            {renderGlobalVideoCard()}
          </div>
        </>
      )}
    </section>
  );

  // 图文创作：不受全局 API 配置影响，单独成块且始终生效
  const renderImageTextSection = () => {
    const agentId = 'image_text';
    const categories: Category[] = ['text', 'image'];
    const configured = categories.filter(
      category => String(agentField(agentId, category, 'api_key') || '').trim().length > 0,
    ).length;
    const agent = AGENT_META.find(item => item.id === agentId);
    return (
      <section className="glass-panel rounded-[26px] p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImageTextOpen(current => !current)}
            className="flex min-w-[18rem] flex-1 items-center gap-2 text-left"
          >
            {imageTextOpen
              ? <ChevronDown className="h-4 w-4 shrink-0 text-white/40" />
              : <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />}
            <h2 className="text-base font-semibold text-white/85">图文创作 API 配置</h2>
            <span className="rounded-md bg-[rgba(255,45,85,0.12)] px-2 py-0.5 text-[11px] text-[#ff8b9c] ring-1 ring-[rgba(255,45,85,0.25)]">
              不受全局配置影响，始终生效
            </span>
          </button>
          <span className="text-[11px] text-white/40">{configured}/{categories.length} 已配置</span>
          <span className="text-[11px] text-white/40">{imageTextOpen ? '收起' : '展开'}</span>
          <a
            href="https://api2.laozhang.ai/register/?aff_code=Swsp"
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-[11px] text-[#ff8b9c] underline underline-offset-2 hover:text-white"
          >
            获取专用API
          </a>
        </div>
        {imageTextOpen && (
          <div className="mt-3">
            {agent?.description && <p className="mb-3 text-xs text-white/50">{agent.description}</p>}
            {renderImageTextBody()}
          </div>
        )}
      </section>
    );
  };

  // 单独配置API：默认折叠，启用全局配置后不生效
  const renderAgentsSection = () => {
    const agents = AGENT_META.filter(agent => agent.id !== 'image_text');
    return (
      <section className="glass-panel rounded-[26px] p-4 sm:p-5">
        <button
          type="button"
          onClick={() => setAdvancedOpen(current => !current)}
          className="flex w-full flex-wrap items-center gap-2 text-left"
        >
          {advancedOpen
            ? <ChevronDown className="h-4 w-4 shrink-0 text-white/40" />
            : <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />}
          <h2 className="text-base font-semibold text-white/85">单独配置API</h2>
          {globalEnabled && (
            <span className="rounded-md bg-[rgba(255,184,0,0.12)] px-2 py-0.5 text-[11px] font-medium text-[#ffcf70] ring-1 ring-[rgba(255,184,0,0.35)]">
              当前未生效（已启用全局 API 配置）
            </span>
          )}
          <span className="ml-auto text-[11px] text-white/40">{advancedOpen ? '收起' : '展开'}</span>
        </button>
        <p className="mt-1 text-xs text-white/50">
          未启用全局 API 配置时，每个智能体按自身需要的模型能力独立配置。简单智能体只填写厂商、base_url、模型与密钥；需要文本 / 生图 / 视频的智能体可在「一个厂商通用」与「自定义」之间切换，自定义支持添加多条配置并激活使用。自由创作与临时工作台共用同一套配置。
        </p>
        {advancedOpen && (
          <div className="mt-4 space-y-3">
            {agents.map(agent => {
              const expanded = !!expandedAgents[agent.id];
              const configured = agent.categories.filter(
                category => String(agentField(agent.id, category, 'api_key') || '').trim().length > 0,
              ).length;
              return (
                <div key={agent.id} className="rounded-2xl border border-white/[0.08] bg-white/[0.03]">
                  <button
                    type="button"
                    onClick={() => setExpandedAgents(current => ({ ...current, [agent.id]: !current[agent.id] }))}
                    className="flex w-full items-center gap-2 px-3 py-3 text-left"
                  >
                    {expanded
                      ? <ChevronDown className="h-4 w-4 shrink-0 text-white/40" />
                      : <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />}
                    <h3 className="text-sm font-semibold text-white/75">{agent.name}</h3>
                    <span className="ml-auto text-[11px] text-white/40">
                      {configured}/{agent.categories.length} 已配置
                    </span>
                  </button>
                  {expanded && (
                    <div className="px-3 pb-3">
                      <p className="mb-3 text-xs text-white/50">{agent.description}</p>
                      {renderAgentBody(agent)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  

  const renderTtsSection = () => {
    const ttsModel = String(getValue(config, 'tts.model') || '');
    const modelChoices = ttsModel && !ttsModelOptions.includes(ttsModel)
      ? [ttsModel, ...ttsModelOptions]
      : ttsModelOptions;
    const mimoMeta = TTS_PROVIDER_META.mimo;
    const autoMimoModel = ttsMode === 'mimo' ? resolveMimoTtsModel(ttsVoice, clonedVoices) : '';
    const effectiveMimoModel = autoMimoModel || ttsModel;
    const mimoModelInfo = ttsMode === 'mimo' ? mimoMeta?.modelInfo?.[effectiveMimoModel] : undefined;
    const modelLabel = (id: string) => (
      ttsMode === 'mimo' ? (mimoMeta?.modelInfo?.[id]?.label || id) : id
    );
    const speedField = renderField({ path: 'tts.speed', label: '语速（1.0 为正常）', type: 'number' });
    let voiceSuggestions: Array<{ value: string; label: string }> = [];
    let voicePlaceholder = '选择或输入音色';
    let voiceHint = '';
    const clonedMimoVoices = providerClonedVoices.filter(
      item =>
        !!item.voice?.voice_id &&
        (item.voice?.model === MIMO_TTS_MODELS.clone ||
          item.voice?.status === 'cloned' ||
          item.voice?.source === 'clone'),
    );
    const designedMimoVoices = providerClonedVoices.filter(
      item =>
        !!item.voice?.voice_id &&
        (item.voice?.model === MIMO_TTS_MODELS.design ||
          item.voice?.status === 'designed' ||
          item.voice?.source === 'design'),
    );
    if (ttsMode === 'edge') {
      voiceSuggestions = EDGE_VOICE_GROUPS.flatMap(group =>
        group.voices.map(voice => ({ value: voice.id, label: `${voice.label} · ${group.group}` })),
      );
      voicePlaceholder = '选择或输入 Edge 音色 ID';
      voiceHint = '可从下拉选择，也可手动输入任意 Edge 音色 ID。';
    } else if (ttsMode === 'mimo') {
      voiceSuggestions = [
        ...(ttsMeta?.voices || []).map(voice => ({
          value: voice,
          label: ttsMeta?.voiceLabels?.[voice] || voice,
        })),
        ...clonedMimoVoices.map(item => ({
          value: item.voice?.voice_id || '',
          label: `${item.name || item.voice?.voice_id || '克隆声音'}（克隆）`,
        })),
        ...designedMimoVoices.map(item => ({
          value: item.voice?.voice_id || '',
          label: `${item.name || item.voice?.voice_id || '设计音色'}（设计）`,
        })),
      ];
      voicePlaceholder = '选择预置 / 克隆 / 设计音色，或输入音色描述';
      voiceHint = '预置音色自动用 MiMo-V2.5-TTS，克隆声音自动用 VoiceClone，设计音色或文字描述自动用 VoiceDesign。';
    } else if (ttsMeta) {
      voiceSuggestions = [
        ...(ttsMeta.voices || []).map(voice => ({ value: voice, label: voice })),
        ...providerClonedVoices.map(item => ({
          value: item.voice?.voice_id || '',
          label: `${item.name || item.voice?.voice_id || ''}（克隆）`,
        })),
      ];
      voiceHint = '可从预置或克隆音色选择，也可手动输入音色 ID。';
    }
    const renderVoiceField = () => (
      <VoiceField
        label="音色"
        value={ttsVoice}
        onChange={handleTtsVoiceChange}
        options={voiceSuggestions}
        placeholder={voicePlaceholder}
        hint={voiceHint}
        selectPlaceholder="从下拉列表选择音色…"
        theme="dark"
      />
    );
    return (
      <section className="glass-panel rounded-[26px] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <button
            type="button"
            onClick={() => setTtsOpen(current => !current)}
            className="flex min-w-[18rem] flex-1 items-start gap-2 text-left"
          >
            {ttsOpen
              ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-white/40" />
              : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-white/40" />}
            <span className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-white/85">语音合成 TTS</h2>
              <span className="mt-1 block text-xs text-white/50">
                默认使用小米 MiMo TTS（限时免费），需填写小米 MiMo API Key。音色支持下拉选择与手动输入，模型按用途自动选择：预置音色用 MiMo-V2.5-TTS，克隆声音用 VoiceClone，设计音色或文字描述用 VoiceDesign；选择其他厂商后会自动带出对应音色、模型与接口地址；选择「我的声音」可直接使用资产库中已克隆的音色。
              </span>
            </span>
          </button>
          <span className="text-[11px] text-white/40">{ttsOpen ? '收起' : '展开'}</span>
        </div>
        {ttsOpen && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1.5 min-w-0">
            <span className="text-xs font-medium text-white/50">厂商</span>
            <select
              value={ttsMode}
              onChange={event => handleTtsModeChange(event.target.value)}
              className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
            >
              {TTS_PROVIDER_OPTIONS.map(option => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </label>

          {ttsMode === 'edge' && (
            <>
              {renderVoiceField()}
              {speedField}
            </>
          )}

          {(ttsMode === 'mimo' || ttsMode === 'dashscope' || ttsMode === 'minimax') && ttsMeta && (
            <>
              {ttsMode === 'mimo' ? (
                <label className="flex flex-col gap-1.5 min-w-0">
                  <span className="text-xs font-medium text-white/50">模型（自动选择）</span>
                  <div className="flex h-10 items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white/70">
                    <span className="truncate">{mimoModelInfo?.label || modelLabel(effectiveMimoModel)}</span>
                    <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/45">按用途自动</span>
                  </div>
                  <span className="text-[11px] leading-4 text-white/35">
                    3 个限时免费模型：MiMo-V2.5-TTS（配音）/ MiMo-V2.5-TTS-VoiceClone（克隆）/ MiMo-V2.5-TTS-VoiceDesign（设计）
                  </span>
                </label>
              ) : (
                <label className="flex flex-col gap-1.5 min-w-0">
                  <span className="text-xs font-medium text-white/50">模型</span>
                  <select
                    value={ttsModel}
                    onChange={event => setConfig(current => setValue(current, 'tts.model', event.target.value))}
                    className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                  >
                    {!ttsModel && (
                      <option value="">请选择模型…</option>
                    )}
                    {modelChoices.map(model => (
                      <option key={model} value={model}>{model}</option>
                    ))}
                  </select>
                </label>
              )}
              {renderVoiceField()}
              {ttsMeta.baseUrlPath && renderField({
                path: ttsMeta.baseUrlPath,
                label: 'base_url 接口地址',
                placeholder: ttsMeta.defaultBaseUrl,
              })}
              {renderField({
                path: `api_providers.${ttsMode}.api_key`,
                label: 'api_key API 密钥',
                type: 'password',
              })}
              {speedField}
              {mimoModelInfo && (
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-white/55 md:col-span-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-white/80">{mimoModelInfo.label}</span>
                    <span className="rounded-full border border-[#8df0b7]/30 bg-[#8df0b7]/10 px-2 py-0.5 text-[11px] text-[#8df0b7]">
                      价格：{mimoModelInfo.price}
                    </span>
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/60">
                      音色克隆：{mimoModelInfo.supportsClone ? '支持' : '不支持'}
                    </span>
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/60">
                      音色设计：{mimoModelInfo.supportsVoiceDesign ? '支持' : '不支持'}
                    </span>
                  </div>
                  {mimoModelInfo.presets.length > 0 && (
                    <p className="mt-2 leading-5">
                      预置音色：{mimoModelInfo.presets.map(id => mimoMeta?.voiceLabels?.[id] || id).join('、')}
                    </p>
                  )}
                  <p className="mt-1 leading-5 text-white/40">{mimoModelInfo.note}</p>
                </div>
              )}
            </>
          )}

          {ttsMode === 'custom' && (
            <>
              {renderField({ path: 'tts.custom.model', label: '模型', placeholder: '例如 tts-1' })}
              {renderField({ path: 'tts.custom.voice', label: '音色', placeholder: '例如 alloy' })}
              {renderField({ path: 'tts.custom.base_url', label: 'base_url 接口地址', placeholder: '例如 https://api.openai.com/v1' })}
              {renderField({ path: 'tts.custom.api_key', label: 'api_key API 密钥', type: 'password' })}
              {speedField}
            </>
          )}

          {ttsMode === 'my_voice' && (
            <>
              <label className="flex flex-col gap-1.5 min-w-0 md:col-span-2">
                <span className="text-xs font-medium text-white/50">我的声音</span>
                <select
                  value={activeMyVoice?.id || ''}
                  onChange={event => handleMyVoiceSelect(event.target.value)}
                  className="h-10 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-sm text-white/70 outline-none focus:border-[rgba(255,45,85,0.5)]"
                >
                  <option value="">请选择已克隆 / 设计的音色…</option>
                  {clonedVoices.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.name || item.voice?.voice_id} · {PROVIDER_LABELS[item.voice?.provider || ''] || item.voice?.provider || '未知厂商'}
                      {item.voice?.status === 'designed' || item.voice?.model === MIMO_TTS_MODELS.design ? ' · 设计音色' : ''}
                    </option>
                  ))}
                </select>
                {clonedVoices.length === 0 && (
                  <span className="text-xs text-[#ffcf70]">资产库还没有克隆或设计的音色，请先到「我的资产 → 声音」里克隆或设计。</span>
                )}
              </label>
              {activeMyVoice && (
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-white/50 md:col-span-2">
                  厂商：{PROVIDER_LABELS[activeMyVoice.voice?.provider || ''] || activeMyVoice.voice?.provider || '未知'}
                  <span className="mx-2 text-white/30">|</span>
                  模型：{activeMyVoice.voice?.model || '默认'}
                  <span className="mx-2 text-white/30">|</span>
                  音色 ID：{activeMyVoice.voice?.voice_id}
                </div>
              )}
              {speedField}
            </>
          )}
        </div>
        )}
      </section>
    );
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <BrandHeader />
      <main className="w-full max-w-5xl px-5 pb-14 pt-6 sm:px-8 sm:pt-8">
        {loading ? (
          <div className="h-56 rounded-2xl border border-white/10 bg-white/[0.05] flex items-center justify-center text-sm text-white/40">
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            正在读取配置
          </div>
        ) : (
          <div className="space-y-5">
            {renderGlobalSection()}
            <FreeSection
              config={config}
              setConfig={setConfig}
              sectionOpen={freeSectionOpen}
              setSectionOpen={setFreeSectionOpen}
            />

            {renderImageTextSection()}

            {renderTtsSection()}

            {renderAgentsSection()}

            <div className="sticky bottom-4 flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-[#1a1522]/95 p-3 shadow-lg backdrop-blur">
              {message && (
                <span className="flex items-center gap-1.5 text-sm text-[#8df0b7]">
                  <CheckCircle className="w-4 h-4" />
                  {message}
                </span>
              )}
              {error && (
                <span className="flex items-center gap-1.5 text-sm text-[#ff8080]">
                  <XCircle className="w-4 h-4" />
                  {error}
                </span>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <button
                  onClick={save}
                  disabled={saving}
                  className="primary-cta flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  保存配置
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
      {renderRunningHubSummaryModal()}
    </div>
  );
}