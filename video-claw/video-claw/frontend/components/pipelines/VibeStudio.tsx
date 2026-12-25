'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Lightbulb,
  Loader2,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import PageHeader from '@/components/ui/PageHeader';
import VoiceField from '@/components/ui/VoiceField';
import { resolveMimoTtsModel } from '@/app/settings/constants';
import { notifyError } from '@/lib/notify';
import { usePersistedState } from '@/lib/persistedForm';
import {
  fetchApiModels,
  fetchAssets,
  fetchEffectiveModels,
  fetchTtsProviders,
  type ApiModelOption,
  type AssetItem,
  type TtsProviderResponse,
} from '@/lib/workflowApi';
import {
  cancelVibeSession,
  createVibeSession,
  deleteVibeSession,
  fetchVibeOptions,
  fetchVibeSession,
  fetchVibeSessions,
  fetchVibeStyles,
  patchVibeStepArtifact,
  runVibeStep,
  type VibeOptions,
  type VibeSession,
  type VibeStyle,
  type VibeStyleCatalog,
} from '@/lib/vibeApi';
import { EDGE_VOICES, FieldLabel, OptionCards, STEP_ORDER } from './vibe/vibeShared';
import { JsonEditor, StepBody } from './vibe/StepArtifacts';
import VibeWorkspace from './vibe/VibeWorkspace';
export default function VibeStudio({ initialSessionId }: { initialSessionId?: string }) {
  const [styles, setStyles] = useState<VibeStyleCatalog | null>(null);
  const [options, setOptions] = useState<VibeOptions | null>(null);
  const [ttsInfo, setTtsInfo] = useState<TtsProviderResponse | null>(null);
  const [voiceAssets, setVoiceAssets] = useState<AssetItem[]>([]);
  const [imageModels, setImageModels] = useState<ApiModelOption[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);

  const [session, setSession] = useState<VibeSession | null>(null);
  const [activeStep, setActiveStep] = useState('topic');
  const [history, setHistory] = useState<VibeSession[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [instruction, setInstruction] = usePersistedState('vibe:instruction', '');

  // 创建表单
  const [idea, setIdea] = usePersistedState('vibe:idea', '');
  const [requirements, setRequirements] = usePersistedState('vibe:requirements', '');
  const [template, setTemplate] = usePersistedState('vibe:template.v2', 'auto');
  const [duration, setDuration] = usePersistedState('vibe:duration', 'quick');
  const [tier, setTier] = usePersistedState('vibe:tier.v2', 'basic');
  const [styleMode, setStyleMode] = usePersistedState('vibe:styleMode', 'library');
  const [styleKey, setStyleKey] = usePersistedState('vibe:styleKey.v2', 'auto');
  const [customStyle, setCustomStyle] = usePersistedState<Record<string, string>>('vibe:customStyle', {});
  const [techniques, setTechniques] = usePersistedState<string[]>('vibe:techniques', []);
  const [ratio, setRatio] = usePersistedState('vibe:ratio', '16:9');
  const [ratioTip, setRatioTip] = useState('');
  const [narrationMode, setNarrationMode] = usePersistedState('vibe:narrationMode', 'voice');
  const [ttsProvider, setTtsProvider] = usePersistedState('vibe:ttsProvider', 'mimo');
  const [ttsVoice, setTtsVoice] = usePersistedState('vibe:ttsVoice', 'mimo_default');
  const [ttsSpeed, setTtsSpeed] = usePersistedState('vibe:ttsSpeed', 1);
  const [imageModel, setImageModel] = useState('');
  const [videoModel, setVideoModel] = useState('');
  const [imageResolution, setImageResolution] = usePersistedState('vibe:imageResolution', '1080P');
  const [videoResolution, setVideoResolution] = usePersistedState('vibe:videoResolution', '');
  const [quickMode, setQuickMode] = usePersistedState('vibe:quickMode', true);
  const [family, setFamily] = usePersistedState('vibe:family', 'all');
  const [styleQuery, setStyleQuery] = usePersistedState('vibe:styleQuery', '');

  const [textModel, setTextModel] = useState('');

  const pollTimer = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [styleData, optionData, ttsData, images, voiceData] = await Promise.all([
          fetchVibeStyles(),
          fetchVibeOptions(),
          fetchTtsProviders().catch((error) => { notifyError(error, '获取语音厂商列表失败'); return null; }),
          fetchApiModels({ mediaType: 'image' }).catch(() => [] as ApiModelOption[]),
          fetchAssets('voice').catch(() => ({ items: [] as AssetItem[] })),
        ]);
        if (!alive) return;
        setStyles(styleData);
        setOptions(optionData);
        setTtsInfo(ttsData);
        setImageModels(images);
        setVoiceAssets(voiceData.items || []);
        if (images.length) setImageModel(current => current || images[0].id);
      } catch (e: any) {
        setNotice(e?.message || '加载配置失败');
      } finally {
        if (alive) setLoadingMeta(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    fetch('/api/config')
      .then(resp => resp.json())
      .then(data => {
        if (!alive) return;
        const model = data?.config?.agents?.vibe?.text?.model;
        // 生效模型可能已由全局 API 配置覆盖，这里只在该项尚未取到时兜底。
        if (typeof model === 'string' && model.trim()) setTextModel(current => current || model.trim());
      })
      .catch((error) => notifyError(error, '获取文本模型配置失败'));
    return () => {
      alive = false;
    };
  }, []);

  // 页面不再提供模型下拉，改为读取后端生效模型，保证提交用的是真实模型。
  useEffect(() => {
    let alive = true;
    fetchEffectiveModels('vibe').then(data => {
      if (!alive || !data?.models) return;
      const text = data.models.text?.model?.trim();
      const image = data.models.image?.model?.trim();
      const video = data.models.video?.model?.trim();
      if (text) setTextModel(text);
      if (image) setImageModel(image);
      if (video) setVideoModel(video);
    });
    return () => {
      alive = false;
    };
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await fetchVibeSessions(12));
    } catch {
      // 忽略历史加载失败
    }
  }, []);

  useEffect(() => {
    if (!session) void loadHistory();
  }, [session, loadHistory]);

  const loadSession = useCallback(async (id: string, silent = false) => {
    try {
      const data = await fetchVibeSession(id);
      setSession(data);
      setActiveStep(current => {
        if (data.steps?.[current]?.status !== 'pending') return current;
        const firstPending = STEP_ORDER.find(step => data.steps?.[step]?.status !== 'completed');
        return firstPending || current;
      });
      if (!silent) setNotice('');
    } catch (e: any) {
      setNotice(e?.message || '加载会话失败');
    }
  }, []);

  useEffect(() => {
    if (initialSessionId) void loadSession(initialSessionId);
  }, [initialSessionId, loadSession]);

  // 轮询运行中的会话
  useEffect(() => {
    if (!session) return;
    const running = session.running || Object.values(session.steps || {}).some(step => step.status === 'running');
    if (!running) {
      if (pollTimer.current) window.clearTimeout(pollTimer.current);
      return;
    }
    pollTimer.current = window.setTimeout(() => {
      void loadSession(session.session_id, true);
    }, 2500);
    return () => {
      if (pollTimer.current) window.clearTimeout(pollTimer.current);
    };
  }, [session, loadSession]);

  const families = styles?.families || [];
  const allStyles = styles?.styles || [];
  const ttsProviderInfo = ttsInfo?.providers?.find(item => item.id === ttsProvider);
  const ttsVoiceOptions = ttsProvider === 'edge'
    ? EDGE_VOICES.map(id => ({ value: id, label: id }))
    : [
        ...(ttsProviderInfo?.voices || [])
          .filter(item => item.id)
          .map(item => ({ value: item.id, label: item.label || item.id })),
        ...voiceAssets
          .filter(item => item.voice?.provider === ttsProvider && !!item.voice?.voice_id)
          .map(item => ({
            value: item.voice?.voice_id || '',
            label: `${item.name}${item.voice?.status === 'designed' || item.voice?.model === 'mimo-v2.5-tts-voicedesign' ? '（设计）' : '（克隆）'}`,
          })),
      ];
  const filteredStyles = useMemo(() => {
    const query = styleQuery.trim().toLowerCase();
    return allStyles.filter(item => {
      if (family !== 'all' && item.fam !== family) return false;
      if (query) {
        const text = `${item.name} ${item.en || ''} ${item.one || ''} ${(item.keywords || []).join(' ')}`.toLowerCase();
        if (!text.includes(query)) return false;
      }
      return true;
    });
  }, [allStyles, family, styleQuery]);

  const selectedStyle = allStyles.find(item => item.key === styleKey);

  const running = !!session && (session.running || Object.values(session.steps || {}).some(step => step.status === 'running'));
  const completedCount = session ? Object.values(session.steps || {}).filter(step => step.status === 'completed').length : 0;

  const startSession = async () => {
    if (!idea.trim()) {
      setNotice('请先写一句话选题');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const created = await createVibeSession({
        idea: idea.trim(),
        requirements: requirements.trim(),
        template: quickMode ? 'auto' : template,
        duration: quickMode ? 'quick' : duration,
        tier: quickMode ? 'basic' : tier,
        style_key: quickMode ? 'auto' : styleKey,
        style_mode: quickMode ? 'library' : styleMode,
        custom_style: customStyle,
        techniques,
        ratio,
        narration_mode: narrationMode,
        tts_provider: ttsProvider,
        tts_model: ttsProvider === 'mimo' ? resolveMimoTtsModel(ttsVoice, voiceAssets) : undefined,
        tts_voice: ttsVoice,
        tts_speed: ttsSpeed,
        image_model: imageModel,
        image_resolution: imageResolution,
        video_model: videoModel,
        video_resolution: videoResolution,
      });
      setSession(created);
      setActiveStep('topic');
      window.history.replaceState(null, '', `/pipelines/vibe?session=${encodeURIComponent(created.session_id)}`);
    } catch (e: any) {
      setNotice(e?.message || '创建失败');
    } finally {
      setBusy(false);
    }
  };

  const confirmNext = async () => {
    if (!session) return;
    const index = STEP_ORDER.indexOf(activeStep);
    const next = STEP_ORDER[index + 1];
    if (!next) return;
    setBusy(true);
    setNotice('');
    try {
      const updated = await runVibeStep(session.session_id, next);
      setSession(updated);
      setActiveStep(next);
    } catch (e: any) {
      setNotice(e?.message || '运行失败');
    } finally {
      setBusy(false);
    }
  };

  const rerun = async () => {
    if (!session) return;
    if (activeStep === 'topic' && activeState?.status === 'completed' && !instruction.trim()) {
      setNotice('重跑选题可填写补充要求');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const updated = await runVibeStep(session.session_id, activeStep, instruction.trim() ? { instruction: instruction.trim() } : {});
      setSession(updated);
      setInstruction('');
    } catch (e: any) {
      setNotice(e?.message || '运行失败');
    } finally {
      setBusy(false);
    }
  };

  const regenerateShot = async (index: string) => {
    if (!session) return;
    setBusy(true);
    setNotice('');
    try {
      const updated = await runVibeStep(session.session_id, 'visuals', { item: index });
      setSession(updated);
    } catch (e: any) {
      setNotice(e?.message || '重绘失败');
    } finally {
      setBusy(false);
    }
  };

  const saveArtifact = async (step: string, artifact: any) => {
    if (!session) return;
    const updated = await patchVibeStepArtifact(session.session_id, step, artifact);
    setSession(updated);
  };

  const stopSession = async () => {
    if (!session) return;
    try {
      const updated = await cancelVibeSession(session.session_id);
      setSession(updated);
    } catch (e: any) {
      setNotice(e?.message || '取消失败');
    }
  };

  const resetSession = () => {
    setSession(null);
    setNotice('');
    window.history.replaceState(null, '', '/pipelines/vibe');
  };

  const removeSession = async (id: string) => {
    if (!window.confirm('确定删除这条创作记录？')) return;
    try {
      await deleteVibeSession(id);
      await loadHistory();
      if (session?.session_id === id) resetSession();
    } catch (e: any) {
      setNotice(e?.message || '删除失败');
    }
  };

  const activeState = session?.steps?.[activeStep];
  const activeIndex = STEP_ORDER.indexOf(activeStep);
  const nextStep = activeIndex >= 0 ? STEP_ORDER[activeIndex + 1] : undefined;

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <div className="flex w-full max-w-5xl flex-col px-5 pb-14 pt-10 sm:px-8 sm:pt-12">
      {notice && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-[rgba(255,184,0,0.35)] bg-[rgba(255,184,0,0.08)] px-3 py-2 text-[11px] text-[#ffcf70]">
          <XCircle className="h-4 w-4" />
          <span className="flex-1">{notice}</span>
          {/API Key|密钥/.test(notice) && (
            <Link href="/settings" className="inline-flex items-center gap-1 font-medium text-[#ffcf70] hover:underline">
              <Settings className="h-3.5 w-3.5" />
              去设置
            </Link>
          )}
        </div>
      )}

      {!session ? (
        <>
          <PageHeader
            className="mb-8"
            icon={Lightbulb}
            eyebrow="VIBE STUDIO"
            title="Vibe知识大赏"
            description="输入一句话，逐段确认选题、方案、口播稿、分镜与成片，产出可发布的知识短片"
          />

          <div className="glass-panel rounded-[26px] p-4 sm:p-5">
            <div className="mt-4">
              <FieldLabel>一句话选题 / 创作要求</FieldLabel>
              <textarea
                value={idea}
                onChange={e => setIdea(e.target.value)}
                rows={3}
                placeholder="例如：为什么古人说“读万卷书不如行万里路”？用一条主线讲清楚"
                className="mt-1.5 w-full resize-y rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-[13px] leading-6 text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
              />
              <input
                value={requirements}
                onChange={e => setRequirements(e.target.value)}
                placeholder="补充要求（可选）：时长偏好、必须提到的点、避免的话题、发布平台…"
                className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
              />
            </div>

            {!quickMode && (
              <div className="mt-5 space-y-5">
                <div>
                  <FieldLabel>母版结构</FieldLabel>
                  <div className="mt-1.5">
                    <OptionCards
                      items={[
                        { id: 'auto', name: '不限', desc: '根据用户需求选择最佳选项' },
                        ...(options?.templates || []).map(item => ({ id: item.id, name: `${item.id} · ${item.name}`, desc: item.fit })),
                      ]}
                      value={template}
                      onChange={setTemplate}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <FieldLabel>成片时长</FieldLabel>
                    <div className="mt-1.5">
                      <OptionCards
                        columns={2}
                        items={(options?.durations || []).map(item => ({ id: item.id, name: item.name, desc: `${item.range} · ${item.panels} 镜` }))}
                        value={duration}
                        onChange={setDuration}
                      />
                    </div>
                  </div>
                  <div>
                    <FieldLabel>制作档位</FieldLabel>
                    <div className="mt-1.5">
                      <OptionCards
                        columns={2}
                        items={(options?.tiers || []).map(item => ({ id: item.id, name: item.name, desc: item.desc }))}
                        value={tier}
                        onChange={setTier}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <FieldLabel>视觉风格（每种风格均有示例图）</FieldLabel>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFamily('all')}
                      className={clsx(
                        'rounded-lg border px-2.5 py-1 text-[11px] font-medium',
                        family === 'all' ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                      )}
                    >
                      全部 · {allStyles.length}
                    </button>
                    {families.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setFamily(item.id)}
                        className={clsx(
                          'rounded-lg border px-2.5 py-1 text-[11px] font-medium',
                          family === item.id ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                    <input
                      value={styleQuery}
                      onChange={e => setStyleQuery(e.target.value)}
                      placeholder="搜索风格"
                      className="ml-auto w-36 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setStyleKey('auto')}
                    className={clsx(
                      'mt-2 w-full rounded-xl border px-3 py-2 text-left text-[11px] transition',
                      styleKey === 'auto'
                        ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                        : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                    )}
                  >
                    <span className="font-medium">不限</span>
                    <span className="ml-2 opacity-70">根据用户需求选择最佳选项</span>
                  </button>
                  <div className="mt-2 grid max-h-[330px] grid-cols-2 gap-2 overflow-y-auto pr-1 md:grid-cols-4">
                    {filteredStyles.map(item => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setStyleKey(item.key)}
                        className={clsx(
                          'overflow-hidden rounded-xl border text-left transition',
                          styleKey === item.key ? 'border-[rgba(255,45,85,0.4)] ring-1 ring-[rgba(255,45,85,0.3)]' : 'border-white/10 hover:border-white/25',
                        )}
                      >
                        <img src={item.image || `/vibe/styles/${item.key}.jpg`} alt={item.name} className="h-20 w-full bg-white/[0.04] object-cover" loading="lazy" />
                        <div className="px-2 py-1.5">
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] font-medium text-white/85">{item.name}</span>
                            <span className="ml-auto text-[10px] text-white/30">{item.tier}</span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-white/45">{item.one}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                  {selectedStyle && (
                    <p className="mt-1.5 text-[11px] text-white/35">当前风格：{selectedStyle.name} · {selectedStyle.one}</p>
                  )}
                </div>

                <div>
                  <FieldLabel>风格工作室</FieldLabel>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(options?.style_modes || []).map(item => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setStyleMode(item.id)}
                        className={clsx(
                          'rounded-lg border px-2.5 py-1 text-[11px] font-medium',
                          styleMode === item.id ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                        )}
                      >
                        {item.name}
                      </button>
                    ))}
                  </div>
                  {styleMode !== 'library' && (
                    <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
                      {(options?.custom_fields || []).map(item => (
                        <label key={item.id} className="flex flex-col gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5">
                          <span className="text-[10px] text-white/30">{item.name}</span>
                          <input
                            value={customStyle[item.id] || ''}
                            onChange={e => setCustomStyle(current => ({ ...current, [item.id]: e.target.value }))}
                            placeholder={item.placeholder || '填写'}
                            className="w-full bg-transparent text-[11px] text-white/80 outline-none"
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <FieldLabel>表现手法</FieldLabel>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(options?.techniques || []).map(item => {
                      const checked = techniques.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.desc}
                          onClick={() =>
                            setTechniques(current =>
                              current.includes(item.id) ? current.filter(key => key !== item.id) : [...current, item.id],
                            )
                          }
                          className={clsx(
                            'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition',
                            checked ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                          )}
                        >
                          {item.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <FieldLabel>画幅</FieldLabel>
                    <div className="mt-1.5 flex gap-1.5">
                      {(options?.ratios || []).map(item => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            if (item.id === '16:9') {
                              setRatio('16:9');
                              setRatioTip('');
                              return;
                            }
                            setRatio(item.id);
                            setRatioTip(item.id);
                          }}
                          className={clsx(
                            'flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium',
                            ratio === item.id ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                          )}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <FieldLabel>旁白模式</FieldLabel>
                    <div className="mt-1.5 flex gap-1.5">
                      {(options?.narration_modes || []).map(item => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setNarrationMode(item.id)}
                          className={clsx(
                            'flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium',
                            narrationMode === item.id ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                          )}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <FieldLabel>生成模型</FieldLabel>
                    <p className="mt-1.5 text-[11px] leading-5 text-white/35">图片 / 视频模型由「设置 → 全局 API 配置」统一指定</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <FieldLabel>配音厂商</FieldLabel>
                    <select
                      value={ttsProvider}
                      onChange={e => {
                        const next = e.target.value;
                        setTtsProvider(next);
                        const info = ttsInfo?.providers?.find(item => item.id === next);
                        setTtsVoice(info?.default_voice || (next === 'mimo' ? 'mimo_default' : next === 'edge' ? 'zh-CN-YunjianNeural' : ''));
                      }}
                      className="mt-1.5 h-9 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                    >
                      {(ttsInfo?.providers || [{ id: 'mimo', label: '小米 MiMo（限时免费）', supports_clone: true, implemented: true, default_model: 'mimo-v2.5-tts', default_voice: 'mimo_default' }]).map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </div>
                  <VoiceField
                    label="配音音色"
                    value={ttsVoice}
                    onChange={setTtsVoice}
                    options={ttsVoiceOptions}
                    placeholder="选择预置音色 / 克隆 / 设计音色，或手动输入"
                    selectPlaceholder="从下拉列表选择音色…"
                    hint={
                      ttsProvider === 'mimo'
                        ? `MiMo 自动模型：${resolveMimoTtsModel(ttsVoice, voiceAssets)}`
                        : undefined
                    }
                    labelClassName="text-[11px] font-medium text-white/50"
                    theme="dark"
                    compact
                  />
                  <div>
                    <FieldLabel>语速</FieldLabel>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input
                        type="range"
                        min={0.7}
                        max={1.4}
                        step={0.05}
                        value={ttsSpeed}
                        onChange={e => setTtsSpeed(Number(e.target.value))}
                        className="h-9 flex-1 accent-[#ff2d55]"
                      />
                      <span className="w-10 text-right text-[11px] text-white/45">{ttsSpeed.toFixed(2)}</span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <FieldLabel>图片分辨率</FieldLabel>
                    <input
                      value={imageResolution}
                      onChange={e => setImageResolution(e.target.value)}
                      placeholder="1080P"
                      className="mt-1.5 h-9 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                    />
                  </div>
                  <div>
                    <FieldLabel>视频分辨率</FieldLabel>
                    <input
                      value={videoResolution}
                      onChange={e => setVideoResolution(e.target.value)}
                      placeholder="默认"
                      className="mt-1.5 h-9 w-full rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                    />
                  </div>
                </div>
              </div>
            )}

            {quickMode && (
              <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-white/45">
                <span className="rounded-md bg-white/[0.06] px-2 py-1">母版 不限（自动匹配）</span>
                <span className="rounded-md bg-white/[0.06] px-2 py-1">速览 45–60s</span>
                <span className="rounded-md bg-white/[0.06] px-2 py-1">基础档</span>
                <span className="rounded-md bg-white/[0.06] px-2 py-1">风格 不限（自动匹配）</span>
                <span className="rounded-md bg-white/[0.06] px-2 py-1">{ratio} · {narrationMode === 'voice' ? '有旁白' : '无旁白'}</span>
              </div>
            )}

            <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
              <span className="text-[11px] text-white/35">先确认选题，再逐步生成口播稿、分镜、画面与成片</span>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuickMode(true)}
                  className={clsx(
                    'flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-medium transition',
                    quickMode ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                  )}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  快速开始
                </button>
                <button
                  type="button"
                  onClick={() => setQuickMode(false)}
                  className={clsx(
                    'flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-medium transition',
                    !quickMode ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white' : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
                  )}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  精细配置
                </button>
                <button
                  type="button"
                  onClick={startSession}
                  disabled={busy || loadingMeta}
                  className={clsx(
                    'primary-cta inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] font-semibold transition-colors',
                    busy || loadingMeta ? 'cursor-not-allowed opacity-40' : '',
                  )}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                  开始创作
                </button>
              </div>
            </div>
          </div>

          <div className="mt-6">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-white/85">最近的创作</h2>
              <Link href="/history" className="ml-auto text-[11px] font-medium text-[#ff8b9c] hover:text-white">
                全部历史
              </Link>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
              {history.map(item => {
                const topic = item.steps?.topic?.artifact || {};
                const steps = Object.values(item.steps || {});
                const done = steps.filter(step => step.status === 'completed').length;
                return (
                  <div key={item.session_id} className="rounded-xl border border-white/[0.08] bg-white/[0.035] p-3 transition hover:border-[rgba(255,45,85,0.3)] hover:bg-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-600">Vibe知识大赏</span>
                      <span className="text-[11px] text-white/35">{done}/{steps.length} 步</span>
                      <button
                        type="button"
                        onClick={() => void removeSession(item.session_id)}
                        className="ml-auto rounded-md p-1 text-white/30 hover:bg-[rgba(248,81,73,0.12)] hover:text-[#ff8080]"
                        title="删除"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-1.5 line-clamp-1 text-[13px] font-medium text-white/85">{topic.title || item.params?.idea}</div>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void loadSession(item.session_id)}
                        className="text-[11px] font-medium text-[#ff8b9c] hover:text-white"
                      >
                        继续编辑
                      </button>
                      <Link
                        href={`/pipelines/vibe/editor?session=${encodeURIComponent(item.session_id)}`}
                        className="text-[11px] text-white/50 hover:text-white"
                      >
                        分镜编辑器
                      </Link>
                    </div>
                  </div>
                );
              })}
              {!history.length && (
                <div className="rounded-xl border border-dashed border-white/[0.12] bg-white/[0.03] p-6 text-center text-[11px] text-white/35 md:col-span-2">
                  还没有创作记录
                </div>
              )}
            </div>
          </div>
        </>
      ) : (        <VibeWorkspace
          session={session}
          activeStep={activeStep}
          setActiveStep={setActiveStep}
          busy={busy}
          rerun={rerun}
          confirmNext={confirmNext}
          regenerateShot={regenerateShot}
          saveArtifact={saveArtifact}
          instruction={instruction}
          setInstruction={setInstruction}
          stopSession={stopSession}
          resetSession={resetSession}
        />
      )}

      {ratioTip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm glass-panel rounded-[26px] p-5 shadow-2xl">
            <div className="flex items-center gap-2 text-[15px] font-semibold text-white/90">
              <Lightbulb className="h-4 w-4 text-[#ffcf70]" />
              画幅建议
            </div>
            <p className="mt-2 text-[13px] leading-6 text-white/55">
              为了更好的视频效果，建议选择 16:9。你当前选择的是 {ratioTip}。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRatio('16:9');
                  setRatioTip('');
                }}
                className="primary-cta rounded-lg px-3 py-1.5 text-[11px] font-medium"
              >
                使用 16:9（推荐）
              </button>
              <button
                type="button"
                onClick={() => setRatioTip('')}
                className="rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] text-white/55 hover:bg-white/[0.09] hover:text-white"
              >
                仍要使用 {ratioTip}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
