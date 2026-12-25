'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  Check,
  Copy,
  Film,
  ImageIcon,
  Loader2,
  Mic,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import BrandHeader from '@/components/BrandHeader';
import { notifyError } from '@/lib/notify';
import {
  cloneVoice,
  deleteAsset,
  designVoice,
  fetchAssetSources,
  fetchAssets,
  fetchTtsProviders,
  importAsset,
  updateAsset,
  uploadAsset,
  type AssetCategory,
  type AssetItem,
  type AssetSourceItem,
  type TtsProviderInfo,
} from '@/lib/workflowApi';

const CATEGORY_OPTIONS: Array<{ key: AssetCategory | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'character', label: '人物' },
  { key: 'prop', label: '物品' },
  { key: 'scene', label: '场景' },
  { key: 'voice', label: '声音' },
  { key: 'other', label: '其他' },
];

const VOICE_STATUS_LABELS: Record<string, string> = {
  cloned: '已克隆',
  designed: '已设计',
  pending: '待克隆',
  unsupported: '仅样本',
  failed: '克隆失败',
  sample: '样本',
};

function kindIcon(kind: AssetItem['kind']) {
  if (kind === 'video') return Film;
  if (kind === 'audio') return Music;
  if (kind === 'image') return ImageIcon;
  return Wallet;
}

function AssetPreview({ asset, className }: { asset: AssetItem; className?: string }) {
  if (asset.voice?.source === 'design') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-white/[0.05] px-3 text-center">
        <Sparkles className="h-8 w-8 text-[#c4b5fd]" />
        <span className="text-[11px] text-white/50">文字设计音色</span>
        {asset.description && (
          <span className="line-clamp-2 text-[11px] text-white/35">{asset.description}</span>
        )}
      </div>
    );
  }
  if (asset.kind === 'image') {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={asset.url} alt={asset.name} className={clsx('h-full w-full object-cover', className)} />
    );
  }
  if (asset.kind === 'video') {
    return <video src={asset.url} controls className={clsx('h-full w-full object-contain bg-black', className)} />;
  }
  if (asset.kind === 'audio') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-white/[0.05] px-3">
        <Music className="h-8 w-8 text-white/25" />
        <audio src={asset.url} controls className="w-full" />
      </div>
    );
  }
  const Icon = kindIcon(asset.kind);
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-white/[0.05] text-white/25">
      <Icon className="h-8 w-8" />
      <span className="text-[11px] text-white/40">文件资产</span>
    </div>
  );
}

function UploadDialog({
  onClose,
  onUploaded,
}: {
  onClose: () => void;
  onUploaded: (asset: AssetItem) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<AssetCategory>('other');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (!file) {
      setError('请选择要上传的文件');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const asset = await uploadAsset(file, { category, name: name.trim(), description: description.trim() });
      onUploaded(asset);
    } catch (err: any) {
      setError(err?.message || '上传失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="w-full max-w-md glass-panel rounded-[26px] p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-white/90">上传资产</h3>
          <button type="button" onClick={onClose} aria-label="关闭" className="text-white/35 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-6 text-center transition hover:border-[rgba(255,45,85,0.4)] hover:bg-[rgba(255,45,85,0.06)]">
          <Upload className="h-6 w-6 text-white/35" />
          <span className="text-[13px] text-white/65">{file ? file.name : '点击选择图片、视频或音频'}</span>
          <span className="text-[11px] text-white/35">支持 png / jpg / webp / mp4 / mov / mp3 / wav 等</span>
          <input
            type="file"
            className="hidden"
            accept="image/*,video/*,audio/*,.pdf,.txt,.md,.json"
            onChange={event => setFile(event.target.files?.[0] || null)}
          />
        </label>

        <div className="mt-4 grid gap-3">
          <div>
            <label className="text-[11px] font-medium text-white/45">资产分类</label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {CATEGORY_OPTIONS.filter(option => option.key !== 'all').map(option => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setCategory(option.key as AssetCategory)}
                  className={clsx(
                    'rounded-lg border px-3 py-1.5 text-[13px] font-medium transition',
                    category === option.key
                      ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                      : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-white/45">资产名称</label>
            <input
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder="不填写则使用文件名"
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-white/45">备注（可选）</label>
            <textarea
              value={description}
              onChange={event => setDescription(event.target.value)}
              rows={2}
              className="mt-1.5 w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            />
          </div>
        </div>

        {error && <p className="mt-3 text-[12px] text-[#ff8080]">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-[13px] text-white/60 transition hover:bg-white/[0.09] hover:text-white"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            className="primary-cta flex items-center gap-1.5 rounded-xl px-4 py-2 text-[14px] font-medium disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            上传
          </button>
        </div>
      </div>
    </div>
  );
}

function SourcesDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (count: number) => void;
}) {
  const [sources, setSources] = useState<AssetSourceItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState<AssetCategory>('other');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetchAssetSources()
      .then(data => {
        if (active) setSources(data.items || []);
      })
      .catch(err => {
        if (active) setError(err?.message || '加载项目产出失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggle = (key: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleImport = async () => {
    const chosen = sources.filter(item => selected.has(item.key) && !item.already_added);
    if (!chosen.length) {
      setError('请选择要添加的项目产出');
      return;
    }
    setSubmitting(true);
    setError('');
    let imported = 0;
    try {
      for (const item of chosen) {
        await importAsset({
          source_path: item.abs_path,
          category,
          name: item.title,
          source: item.source,
          source_label: item.group,
        });
        imported += 1;
      }
      onImported(imported);
    } catch (err: any) {
      setError(err?.message || '添加失败');
      if (imported > 0) onImported(imported);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col glass-panel rounded-[26px] p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-semibold text-white/90">从项目产出添加</h3>
            <p className="mt-0.5 text-[11px] text-white/45">选择创作过程中生成的图片、视频或音频，复制一份加入资产库。</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="text-white/35 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-white/45">添加到分类</span>
          {CATEGORY_OPTIONS.filter(option => option.key !== 'all').map(option => (
            <button
              key={option.key}
              type="button"
              onClick={() => setCategory(option.key as AssetCategory)}
              className={clsx(
                'rounded-lg border px-2.5 py-1 text-[12px] font-medium transition',
                category === option.key
                  ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                  : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex-1 overflow-y-auto rounded-xl border border-white/[0.08]">
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 text-[13px] text-white/35">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在扫描项目产出…
            </div>
          ) : sources.length ? (
            <ul className="divide-y divide-white/[0.06]">
              {sources.map(item => {
                const checked = selected.has(item.key);
                const disabled = Boolean(item.already_added);
                return (
                  <li
                    key={item.key}
                    className={clsx('flex items-center gap-3 px-3 py-2.5', disabled && 'opacity-50')}
                  >
                    <button
                      type="button"
                      onClick={() => !disabled && toggle(item.key)}
                      className={clsx(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition',
                        checked ? 'border-[#ff2d55] bg-[#ff2d55] text-white' : 'border-white/20 bg-white/[0.06] text-transparent',
                      )}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-white/[0.05]">
                      {item.kind === 'image' ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.url} alt={item.title} className="h-full w-full object-cover" />
                      ) : item.kind === 'video' ? (
                        <video src={item.url} muted className="h-full w-full bg-black object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-white/25">
                          <Music className="h-5 w-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-white/75">{item.title}</p>
                      <p className="truncate text-[11px] text-white/35">
                        {item.group}
                        {item.already_added ? ' · 已在资产库' : ''}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex h-40 items-center justify-center text-[13px] text-white/35">
              暂无项目产出，先去创作一些内容吧
            </div>
          )}
        </div>

        {error && <p className="mt-3 text-[12px] text-[#ff8080]">{error}</p>}

        <div className="mt-4 flex items-center justify-between">
          <span className="text-[11px] text-white/45">已选择 {selected.size} 项</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-[13px] text-white/60 transition hover:bg-white/[0.09] hover:text-white"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleImport}
              disabled={submitting || selected.size === 0}
              className="primary-cta flex items-center gap-1.5 rounded-xl px-4 py-2 text-[14px] font-medium disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              加入资产库
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function VoiceCloneDialog({
  onClose,
  onCloned,
}: {
  onClose: () => void;
  onCloned: (asset: AssetItem, message: string) => void;
}) {
  const [mode, setMode] = useState<'clone' | 'design'>('clone');
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [designDescription, setDesignDescription] = useState('');
  const [provider, setProvider] = useState('mimo');
  const [model, setModel] = useState('');
  const [sampleUrl, setSampleUrl] = useState('');
  const [providers, setProviders] = useState<TtsProviderInfo[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetchTtsProviders()
      .then(data => {
        if (!active) return;
        const list = data.providers || [];
        setProviders(list);
        const defaultProvider = data.default?.provider || list[0]?.id || 'mimo';
        setProvider(defaultProvider);
        const current = list.find(item => item.id === defaultProvider);
        const cloneModel = current?.clone_model || current?.models?.find(item => item.supports_clone)?.id;
        setModel(cloneModel || data.default?.model || current?.default_model || '');
      })
      .catch((error) => notifyError(error, '获取语音厂商列表失败'));
    return () => {
      active = false;
    };
  }, []);

  const currentProvider = providers.find(item => item.id === provider);
  const supportsDesign = !!currentProvider?.supports_voice_design;
  const designModel =
    currentProvider?.models?.find(item => item.supports_voice_design)?.id || 'mimo-v2.5-tts-voicedesign';

  const handleProviderChange = (next: string) => {
    setProvider(next);
    const current = providers.find(item => item.id === next);
    setModel(
      current?.clone_model ||
        current?.models?.find(item => item.supports_clone)?.id ||
        current?.default_model ||
        '',
    );
    if (mode === 'design' && !current?.supports_voice_design) setMode('clone');
  };

  const handleSubmit = async () => {
    if (mode === 'design') {
      if (!supportsDesign) {
        setError('当前厂商不支持文字设计音色');
        return;
      }
      if (!designDescription.trim()) {
        setError('请填写音色描述');
        return;
      }
      setSubmitting(true);
      setError('');
      try {
        const asset = await designVoice({
          name: name.trim(),
          description: designDescription.trim(),
          provider,
          model: designModel,
          language: 'zh-CN',
        });
        onCloned(asset, asset.design?.message || '音色已保存');
      } catch (err: any) {
        setError(err?.message || '音色设计保存失败');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (!file) {
      setError('请选择一段用于克隆的音频样本');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const asset = await cloneVoice(file, {
        name: name.trim(),
        description: description.trim(),
        provider,
        model: model.trim(),
        language: 'zh-CN',
        sampleUrl: sampleUrl.trim(),
      });
      onCloned(asset, asset.clone?.message || '声音已保存');
    } catch (err: any) {
      setError(err?.message || '声音克隆失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="w-full max-w-md glass-panel rounded-[26px] p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold text-white/90">
            {mode === 'design' ? '文字设计音色' : '克隆我的声音'}
          </h3>
          <button type="button" onClick={onClose} aria-label="关闭" className="text-white/35 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-[12px] text-white/45">
          上传音频样本克隆音色，或用文字描述设计一个可全局选用的音色。
        </p>

        <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('clone');
              setError('');
            }}
            className={clsx(
              'rounded-lg px-3 py-1.5 text-[12px] font-medium transition',
              mode === 'clone' ? 'bg-white/10 text-white' : 'text-white/45 hover:text-white/75',
            )}
          >
            上传样本克隆
          </button>
          <button
            type="button"
            onClick={() => {
              if (!supportsDesign) return;
              setMode('design');
              setError('');
            }}
            disabled={!supportsDesign}
            className={clsx(
              'rounded-lg px-3 py-1.5 text-[12px] font-medium transition',
              mode === 'design' ? 'bg-white/10 text-white' : 'text-white/45 hover:text-white/75',
              !supportsDesign && 'cursor-not-allowed opacity-40',
            )}
          >
            文字设计音色
          </button>
        </div>

        {mode === 'design' ? (
          <div className="mt-4">
            <label className="text-[11px] font-medium text-white/45">音色描述（必填）</label>
            <textarea
              value={designDescription}
              onChange={event => setDesignDescription(event.target.value)}
              rows={3}
              placeholder="例如：温柔知性的年轻女声，语速偏慢，声音干净有磁性"
              className="mt-1.5 w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            />
            <p className="mt-1 text-[11px] text-white/35">
              描述会直接作为 MiMo 音色设计模型的提示词，无需上传样本。
            </p>
          </div>
        ) : (
          <label className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-6 text-center transition hover:border-[rgba(255,45,85,0.4)] hover:bg-[rgba(255,45,85,0.06)]">
            <Mic className="h-6 w-6 text-white/35" />
            <span className="text-[13px] text-white/65">{file ? file.name : '点击选择音频样本'}</span>
            <span className="text-[11px] text-white/35">建议 10 秒以上、单人清晰无背景音乐的 mp3 / wav / m4a</span>
            <input
              type="file"
              className="hidden"
              accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg"
              onChange={event => setFile(event.target.files?.[0] || null)}
            />
          </label>
        )}

        <div className="mt-4 grid gap-3">
          <div>
            <label className="text-[11px] font-medium text-white/45">
              {mode === 'design' ? '设计厂商' : '克隆厂商'}
            </label>
            <select
              value={provider}
              onChange={event => handleProviderChange(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            >
              {providers.map(item => (
                <option key={item.id} value={item.id}>
                  {item.label}
                  {mode === 'design'
                    ? item.supports_voice_design
                      ? ''
                      : '（不支持音色设计）'
                    : item.supports_clone
                      ? ''
                      : '（不支持克隆）'}
                </option>
              ))}
            </select>
            {currentProvider && (
              <p className="mt-1 text-[11px] text-white/35">
                {mode === 'design'
                  ? currentProvider.supports_voice_design
                    ? '将自动使用音色设计模型，用文字描述生成专属音色。'
                    : '该厂商暂不支持文字设计音色。'
                  : currentProvider.supports_clone
                    ? currentProvider.implemented
                      ? '将调用厂商克隆接口，自动使用克隆模型生成专属音色。'
                      : '厂商克隆接口待接入，本轮会先保存为声音样本。'
                    : '该厂商暂不支持声音克隆，样本会作为声音资产保存。'}
              </p>
            )}
          </div>
          <div>
            <label className="text-[11px] font-medium text-white/45">自动模型</label>
            <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[13px] text-white/70">
              <span className="truncate">{mode === 'design' ? designModel : model || '默认'}</span>
              <span className="ml-auto shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/40">
                按用途自动选择
              </span>
            </div>
          </div>
          {provider === 'dashscope' && mode === 'clone' && (
            <div>
              <label className="text-[11px] font-medium text-white/45">音频公开链接（可选）</label>
              <input
                value={sampleUrl}
                onChange={event => setSampleUrl(event.target.value)}
                placeholder="留空则自动上传到 DashScope 临时存储"
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
              />
            </div>
          )}
          <div>
            <label className="text-[11px] font-medium text-white/45">声音名称</label>
            <input
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder={mode === 'design' ? '例如：温柔女声' : '例如：我的声音'}
              className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            />
          </div>
          {mode === 'clone' && (
            <div>
              <label className="text-[11px] font-medium text-white/45">备注（可选）</label>
              <textarea
                value={description}
                onChange={event => setDescription(event.target.value)}
                rows={2}
                className="mt-1.5 w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
              />
            </div>
          )}
        </div>

        {error && <p className="mt-3 text-[12px] text-[#ff8080]">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-[13px] text-white/60 transition hover:bg-white/[0.09] hover:text-white"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting || (mode === 'design' && (!supportsDesign || !designDescription.trim()))}
            className="primary-cta flex items-center gap-1.5 rounded-xl px-4 py-2 text-[14px] font-medium disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {mode === 'design' ? '保存设计音色' : '克隆并保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AssetPage() {
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [category, setCategory] = useState<AssetCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [editing, setEditing] = useState<AssetItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');

  const load = useCallback(
    async (spinner = false) => {
      if (spinner) setRefreshing(true);
      else setLoading(true);
      try {
        const data = await fetchAssets(category, query);
        setAssets(data.items || []);
        setCounts(data.counts || {});
      } catch (err: any) {
        setToast(err?.message || '加载资产失败');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [category, query],
  );

  useEffect(() => {
    load(false);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const total = useMemo(() => Object.values(counts).reduce((sum, value) => sum + value, 0), [counts]);

  const copyReference = async (asset: AssetItem) => {
    const text = `${asset.id} · ${asset.name}`;
    try {
      await navigator.clipboard.writeText(text);
      setToast(`已复制引用：${asset.id}`);
    } catch {
      window.prompt('复制资产引用', text);
    }
  };

  const handleDelete = async (asset: AssetItem) => {
    if (!window.confirm(`确定删除资产 ${asset.id}「${asset.name}」？`)) return;
    try {
      await deleteAsset(asset.id);
      setToast(`已删除 ${asset.id}`);
      await load(false);
    } catch (err: any) {
      setToast(err?.message || '删除失败');
    }
  };

  const openEdit = (asset: AssetItem) => {
    setEditing(asset);
    setEditName(asset.name);
    setEditDescription(asset.description || '');
  };

  const submitEdit = async () => {
    if (!editing) return;
    try {
      await updateAsset(editing.id, { name: editName.trim() || editing.name, description: editDescription });
      setEditing(null);
      setToast('资产已更新');
      await load(false);
    } catch (err: any) {
      setToast(err?.message || '更新失败');
    }
  };

  const changeCategory = async (asset: AssetItem, next: AssetCategory) => {
    try {
      await updateAsset(asset.id, { category: next });
      await load(false);
    } catch (err: any) {
      setToast(err?.message || '分类更新失败');
    }
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <BrandHeader />

      <div className="w-full max-w-5xl px-5 pb-14 pt-6 sm:px-8 sm:pt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索名称、编号或备注"
              className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] pl-9 pr-3 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setVoiceOpen(true)}
              className="primary-cta flex h-10 items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium"
            >
              <Mic className="h-4 w-4" />
              克隆 / 设计声音
            </button>
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="primary-cta flex h-10 items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium"
            >
              <Upload className="h-4 w-4" />
              上传资产
            </button>
          </div>
        </div>

        <div className="mt-3 flex h-9 flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORY_OPTIONS.map(option => {
              const active = category === option.key;
              const count = option.key === 'all' ? total : counts[option.key] || 0;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setCategory(option.key)}
                  className={clsx(
                    'flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-medium transition',
                    active
                      ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                      : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white',
                  )}
                >
                  {option.label}
                  <span
                    className={clsx(
                      'rounded-full px-1.5 text-[11px]',
                      active ? 'bg-[rgba(255,45,85,0.25)] text-[#ff9aa8]' : 'bg-white/[0.07] text-white/40',
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => load(true)}
              disabled={refreshing}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[12px] font-medium text-white/60 transition hover:bg-white/[0.09] hover:text-white disabled:opacity-60"
            >
              <RefreshCw className={clsx('h-3.5 w-3.5', refreshing && 'animate-spin')} />
              刷新
            </button>
            <button
              type="button"
              onClick={() => setSourcesOpen(true)}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[12px] font-medium text-white/60 transition hover:bg-white/[0.09] hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              从项目产出添加
            </button>
          </div>
        </div>

        <div className="mt-8">
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : assets.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {assets.map(asset => (
                <div
                  key={asset.id}
                  className="group overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.035] transition hover:border-[rgba(255,45,85,0.3)] hover:bg-white/[0.06]"
                >
                  <div className="relative h-44 bg-black/30">
                    <AssetPreview asset={asset} />
                    <span className="absolute left-2.5 top-2.5 rounded-lg bg-black/60 px-2 py-1 text-[11px] font-semibold tracking-wide text-white">
                      {asset.id}
                    </span>
                    <span className="absolute right-2.5 top-2.5 rounded-lg bg-black/60 px-2 py-1 text-[11px] font-medium text-white/80">
                      {asset.category_label}
                    </span>
                  </div>

                  <div className="p-3.5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-semibold text-white/85">{asset.name}</p>
                        <p className="mt-0.5 truncate text-[11px] text-white/35">
                          {asset.source === 'manual' ? '手动上传' : asset.source_label || '项目产出'}
                        </p>
                      </div>
                      <select
                        value={asset.category}
                        onChange={event => changeCategory(asset, event.target.value as AssetCategory)}
                        className="rounded-lg border border-white/10 bg-white/[0.06] px-1.5 py-1 text-[11px] text-white/55 outline-none"
                        title="调整分类"
                      >
                        {CATEGORY_OPTIONS.filter(option => option.key !== 'all').map(option => (
                          <option key={option.key} value={option.key}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {asset.description && (
                      <p className="mt-1.5 line-clamp-2 text-[12px] text-white/45">{asset.description}</p>
                    )}

                    {asset.voice && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded-md bg-[rgba(167,139,250,0.14)] px-1.5 py-0.5 font-medium text-[#c4b5fd]">
                          {asset.voice.label || asset.voice.provider || '声音'}
                        </span>
                        <span
                          className={clsx(
                            'rounded-md px-1.5 py-0.5 font-medium',
                            asset.voice.status === 'cloned' || asset.voice.status === 'designed'
                              ? 'bg-[rgba(74,222,128,0.14)] text-[#8df0b7]'
                              : asset.voice.status === 'failed'
                                ? 'bg-[rgba(248,81,73,0.14)] text-[#ff8080]'
                                : 'bg-[rgba(255,184,0,0.12)] text-[#ffcf70]',
                          )}
                        >
                          {VOICE_STATUS_LABELS[asset.voice.status || ''] || '样本'}
                        </span>
                      </div>
                    )}

                    <div className="mt-3 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyReference(asset)}
                        className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/10 px-2 py-1.5 text-[12px] font-medium text-white/55 transition hover:bg-white/[0.08] hover:text-white"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        复制引用
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(asset)}
                        title="编辑"
                        className="rounded-lg border border-white/10 p-1.5 text-white/40 transition hover:bg-white/[0.08] hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(asset)}
                        title="删除"
                        className="rounded-lg border border-white/10 p-1.5 text-white/40 transition hover:border-[rgba(248,81,73,0.4)] hover:text-[#ff8080]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[13px] text-white/35">
              <Wallet className="h-8 w-8 text-white/25" />
              {query || category !== 'all' ? '当前筛选条件下暂无资产' : '还没有资产，上传文件或从项目产出中添加吧'}
            </div>
          )}
        </div>
      </div>

      {uploadOpen && (
        <UploadDialog
          onClose={() => setUploadOpen(false)}
          onUploaded={asset => {
            setUploadOpen(false);
            setToast(`已添加 ${asset.id}`);
            load(false);
          }}
        />
      )}

      {sourcesOpen && (
        <SourcesDialog
          onClose={() => setSourcesOpen(false)}
          onImported={count => {
            setSourcesOpen(false);
            setToast(`已添加 ${count} 个资产`);
            load(false);
          }}
        />
      )}

      {voiceOpen && (
        <VoiceCloneDialog
          onClose={() => setVoiceOpen(false)}
          onCloned={(asset, message) => {
            setVoiceOpen(false);
            setToast(message || `已保存声音 ${asset.id}`);
            load(false);
          }}
        />
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm glass-panel rounded-[26px] p-5 shadow-2xl">
            <h3 className="text-[15px] font-semibold text-white/90">编辑资产 {editing.id}</h3>
            <div className="mt-4 grid gap-3">
              <div>
                <label className="text-[11px] font-medium text-white/45">名称</label>
                <input
                  value={editName}
                  onChange={event => setEditName(event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 outline-none focus:border-[rgba(255,45,85,0.5)]"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-white/45">备注</label>
                <textarea
                  value={editDescription}
                  onChange={event => setEditDescription(event.target.value)}
                  rows={3}
                  className="mt-1.5 w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[14px] text-white/80 outline-none focus:border-[rgba(255,45,85,0.5)]"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-[13px] text-white/60 transition hover:bg-white/[0.09] hover:text-white"
              >
                取消
              </button>
              <button
                type="button"
                onClick={submitEdit}
                className="primary-cta rounded-xl px-4 py-2 text-[14px] font-medium"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-white/10 bg-[#1a1522]/90 px-4 py-2 text-[13px] text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
