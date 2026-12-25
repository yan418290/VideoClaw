'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Clock,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Play,
  Settings2,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import clsx from 'clsx';
import PageHeader from '@/components/ui/PageHeader';
import VoiceField from '@/components/ui/VoiceField';
import { MIMO_TTS_MODELS, resolveMimoTtsModel } from '@/app/settings/constants';
import { notifyError } from '@/lib/notify';
import { usePersistedState } from '@/lib/persistedForm';
import {
  createShortDramaSession,
  fetchApiModels,
  fetchAssets,
  fetchEffectiveModels,
  cancelPipelineTask,
  fetchPipelineTask,
  fetchStandardTemplates,
  fetchTtsProviders,
  startActionTransferPipeline,
  startDigitalHumanPipeline,
  startShortDramaPipeline,
  startStandardPipeline,
  subscribePipelineTask,
  type ApiModelOption,
  type AssetItem,
  type PipelineTask,
  type PipelineTaskEvent,
  type ShortDramaSession,
  type StandardTemplateOption,
  type TtsProviderInfo,
} from '@/lib/workflowApi';
import { VIDEO_RATIOS, VIDEO_RESOLUTIONS } from '@/config/models';
import BrandHeader from '@/components/BrandHeader';
import ShortDramaWorkflow from '@/components/pipelines/ShortDramaWorkflow';
import { MediaUploadField, NumberField, TextInput } from './PipelineFormFields';
import { TaskResult } from './TaskResult';
import { TemplatePreviewCard } from './TemplatePreviewCard';
import { PipelineHistory } from './PipelineHistory';
import {
  DRAMA_TYPE_OPTIONS,
  PIPELINE_BADGES,
  PIPELINE_TITLE_ICONS,
  STANDARD_STYLE_PRESETS,
  TEMPLATE_FIELD_LABELS,
  TEMPLATE_TEXT_DEFAULTS,
  TTS_VOICE_GROUPS,
  type DurationCapability,
  type DurationGuard,
  type PipelineId,
} from './pipelineConstants';

interface PipelinePageProps {
  pipeline: PipelineId;
  title: string;
  subtitle: string;
}
export default function PipelinePage({ pipeline, title, subtitle }: PipelinePageProps) {
  const searchParams = useSearchParams();
  const TitleIcon = PIPELINE_TITLE_ICONS[pipeline];
  // 草稿按流水线隔离，避免四个项目共用一套草稿
  const draftKey = (name: string) => `std:${pipeline}:${name}`;
  const [showSettings, setShowSettings] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [task, setTask] = useState<PipelineTask | null>(null);
  const [videoModels, setVideoModels] = useState<ApiModelOption[]>([]);

  const [text, setText] = usePersistedState(draftKey('text'), '');
  const [standardMode, setStandardMode] = usePersistedState<'inspiration' | 'copy'>(draftKey('standardMode'), 'inspiration');
  const [standardVideoMode, setStandardVideoMode] = usePersistedState<'image_concat' | 'dynamic_video'>(draftKey('standardVideoMode'), 'image_concat');
  const [templateMode, setTemplateMode] = useState(pipeline === 'standard');
  const [templateMediaKind, setTemplateMediaKind] = usePersistedState<'image' | 'video'>(draftKey('templateMediaKind'), 'image');
  const [templates, setTemplates] = useState<StandardTemplateOption[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = usePersistedState(draftKey('selectedTemplateId'), '');
  const [templateFieldValues, setTemplateFieldValues] = usePersistedState<Record<string, string>>(draftKey('templateFieldValues'), {});
  const [titleValue, setTitleValue] = usePersistedState(draftKey('titleValue'), '');
  const [standardSegmentCount, setStandardSegmentCount] = usePersistedState(draftKey('standardSegmentCount'), 6);
  const [enableSubtitles, setEnableSubtitles] = usePersistedState(draftKey('enableSubtitles'), false);
  const [subtitleRenderMode, setSubtitleRenderMode] = usePersistedState<'postprocess' | 'image_model'>(draftKey('subtitleRenderMode'), 'postprocess');
  const [promptText, setPromptText] = usePersistedState(draftKey('promptText'), '');
  const [imagePath, setImagePath] = usePersistedState(draftKey('imagePath'), '');
  const [videoPath, setVideoPath] = usePersistedState(draftKey('videoPath'), '');
  const [characterImage, setCharacterImage] = usePersistedState(draftKey('characterImage'), '');
  const [goodsImage, setGoodsImage] = usePersistedState(draftKey('goodsImage'), '');
  const [goodsTitle, setGoodsTitle] = usePersistedState(draftKey('goodsTitle'), '');
  const [goodsText, setGoodsText] = usePersistedState(draftKey('goodsText'), '');
  const [productName, setProductName] = usePersistedState(draftKey('productName'), '');
  const [productImage, setProductImage] = usePersistedState(draftKey('productImage'), '');
  const [extraRequirements, setExtraRequirements] = usePersistedState(draftKey('extraRequirements'), '');
  const [dramaType, setDramaType] = usePersistedState(draftKey('dramaType'), 'AI选择');
  const [shortDramaMode, setShortDramaMode] = useState<'step' | 'oneclick'>('step');
  const [sdSession, setSdSession] = useState<ShortDramaSession | null>(null);

  // 模型已改由「设置 → 全局 API 配置」决定，这里保留 state 作为兜底默认值和提交字段。
  const [llmModel, setLlmModel] = useState('qwen3.5-plus');
  const [imageModel, setImageModel] = useState('wan2.7-image');
  const [videoModel, setVideoModel] = useState('wan2.7-i2v');
  const [ratio, setRatio] = usePersistedState(draftKey('ratio'), '9:16');
  const [videoResolution, setVideoResolution] = usePersistedState(draftKey('videoResolution'), '720P');
  const [duration, setDuration] = usePersistedState(draftKey('duration'), 5);
  const [ttsVoice, setTtsVoice] = useState('mimo_default');
  const [ttsSpeed, setTtsSpeed] = useState(1);
  const [ttsProvider, setTtsProvider] = useState('mimo');
  const [ttsModel, setTtsModel] = useState('mimo-v2.5-tts');
  const [ttsProviders, setTtsProviders] = useState<TtsProviderInfo[]>([]);
  const [voiceAssets, setVoiceAssets] = useState<AssetItem[]>([]);
  const [negativePrompt, setNegativePrompt] = usePersistedState(draftKey('negativePrompt'), '');
  const [durationGuard, setDurationGuard] = useState<DurationGuard | null>(null);

  const videoDurationCapability = useMemo<DurationCapability | null>(() => {
    const model = videoModels.find(item => item.id === videoModel);
    return (model?.capabilities?.duration as DurationCapability | undefined) || null;
  }, [videoModels, videoModel]);

  const durationHint = useMemo(() => {
    const cap = videoDurationCapability;
    if (!cap) return '可自定义，超过单段上限会自动分段接力生成';
    const values = cap.values && cap.values.length ? cap.values : null;
    const range = values ? `仅支持 ${values.join(' / ')} 秒档位` : `${cap.min ?? 1}-${cap.max ?? 15} 秒/段`;
    return `当前模型 ${range}，总时长可不限，超出会自动分段接力生成`;
  }, [videoDurationCapability]);

  const ttsVoiceSuggestions = useMemo<Array<{ id: string; label: string }>>(() => {
    if (ttsProvider === 'edge') {
      return TTS_VOICE_GROUPS.flatMap(group =>
        group.models.map(model => ({ id: model.id, label: `${model.label} · ${group.label}` })),
      );
    }
    const providerInfo = ttsProviders.find(item => item.id === ttsProvider);
    const cloned = voiceAssets
      .filter(
        asset =>
          !!asset.voice?.voice_id &&
          asset.voice?.provider === ttsProvider &&
          (asset.voice?.status === 'cloned' ||
            asset.voice?.model === MIMO_TTS_MODELS.clone ||
            asset.voice?.source === 'clone') &&
          asset.voice?.model !== MIMO_TTS_MODELS.design,
      )
      .map(asset => ({ id: asset.voice!.voice_id as string, label: asset.name }));
    const designed = voiceAssets
      .filter(
        asset =>
          !!asset.voice?.voice_id &&
          asset.voice?.provider === ttsProvider &&
          (asset.voice?.status === 'designed' ||
            asset.voice?.model === MIMO_TTS_MODELS.design ||
            asset.voice?.source === 'design'),
      )
      .map(asset => ({ id: asset.voice!.voice_id as string, label: `${asset.name}（设计）` }));
    if (ttsProvider === 'mimo') {
      return [
        ...(providerInfo?.voices || [])
          .filter(item => item.id)
          .map(item => ({ id: item.id, label: item.label || item.id })),
        ...cloned,
        ...designed,
      ];
    }
    return [
      ...(providerInfo?.voices || []).filter(item => item.id).map(item => ({ id: item.id, label: item.label || item.id })),
      ...cloned,
    ];
  }, [ttsProvider, ttsModel, ttsProviders, voiceAssets]);

  const ttsProviderOptions = ttsProviders.length
    ? ttsProviders
    : [
        { id: 'mimo', label: '小米 MiMo（限时免费）', supports_clone: true, implemented: true, default_model: 'mimo-v2.5-tts', default_voice: 'mimo_default' },
        { id: 'edge', label: '微软 Edge TTS（免费）', supports_clone: false, implemented: true, default_voice: 'zh-CN-YunjianNeural' },
        { id: 'custom', label: '自定义（OpenAI 兼容 TTS）', supports_clone: false, implemented: true, default_model: 'tts-1', default_voice: 'alloy' },
      ] as TtsProviderInfo[];

  const currentTtsProvider = ttsProviders.find(item => item.id === ttsProvider);
  const mimoAutoModel = ttsProvider === 'mimo' ? resolveMimoTtsModel(ttsVoice, voiceAssets) : '';
  const effectiveTtsModel = ttsProvider === 'mimo' ? mimoAutoModel : ttsModel;
  const currentTtsModelInfo = currentTtsProvider?.models?.find(item => item.id === effectiveTtsModel);

  const handleTtsProviderChange = (next: string) => {
    setTtsProvider(next);
    const providerInfo = ttsProviders.find(item => item.id === next);
    setTtsModel(providerInfo?.default_model || (next === 'mimo' ? 'mimo-v2.5-tts' : ''));
    if (next === 'edge') {
      setTtsVoice('zh-CN-YunjianNeural');
      return;
    }
    if (next === 'custom') {
      setTtsVoice('');
      return;
    }
    if (next === 'mimo') {
      setTtsVoice(providerInfo?.default_voice || 'mimo_default');
      return;
    }
    const firstCloned = voiceAssets.find(
      asset => asset.voice?.status === 'cloned' && asset.voice?.provider === next && asset.voice?.voice_id,
    );
    setTtsVoice(firstCloned?.voice?.voice_id || providerInfo?.default_voice || '');
  };

  const handleTtsModelChange = (nextModel: string) => {
    setTtsModel(nextModel);
    if (ttsProvider !== 'mimo') return;
    const presetIds = (ttsProviders.find(item => item.id === 'mimo')?.voices || []).map(item => item.id);
    const isCloned = ttsVoice.startsWith('mimo_vc_') || ttsVoice.startsWith('data:audio/');
    if (nextModel === MIMO_TTS_MODELS.design) {
      if (!ttsVoice || presetIds.includes(ttsVoice) || isCloned) {
        setTtsVoice('自然、清晰、标准的普通话旁白音色');
      }
    } else if (nextModel === MIMO_TTS_MODELS.clone) {
      if (!isCloned) {
        const firstCloned = voiceAssets.find(
          asset =>
            asset.voice?.provider === 'mimo' &&
            asset.voice?.voice_id &&
            (asset.voice?.status === 'cloned' ||
              asset.voice?.model === MIMO_TTS_MODELS.clone ||
              asset.voice?.source === 'clone') &&
            asset.voice?.model !== MIMO_TTS_MODELS.design,
        );
        setTtsVoice(firstCloned?.voice?.voice_id || '');
      }
    } else if (!presetIds.includes(ttsVoice)) {
      setTtsVoice('mimo_default');
    }
  };

  const handleTtsVoiceChange = (value: string) => {
    setTtsVoice(value);
    if (ttsProvider === 'mimo') {
      setTtsModel(resolveMimoTtsModel(value, voiceAssets));
      return;
    }
    const matched = voiceAssets.find(asset => asset.voice?.voice_id === value);
    if (matched?.voice?.model) setTtsModel(matched.voice.model);
  };

  useEffect(() => {
    let active = true;
    Promise.all([fetchTtsProviders(), fetchAssets('voice')])
      .then(([providerResp, assetResp]) => {
        if (!active) return;
        setTtsProviders(providerResp.providers || []);
        setVoiceAssets(assetResp.items || []);
        const def = providerResp.default;
        if (def?.provider) setTtsProvider(def.provider);
        if (def?.model) setTtsModel(def.model);
        if (def?.voice) setTtsVoice(def.voice);
        if (typeof def?.speed === 'number') setTtsSpeed(def.speed);
      })
      .catch((error) => notifyError(error, '加载语音与声音资产失败'));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const videoAbility = pipeline === 'standard' || pipeline === 'short_drama'
      ? 'first_frame_i2v'
      : pipeline === 'action_transfer'
        ? 'action_transfer'
        : 'digital_human';

    if (pipeline === 'short_drama') {
      setRatio('4:3');
      setDuration(10);
    }

    if (pipeline !== 'standard' || standardVideoMode === 'dynamic_video' || (templateMode && templateMediaKind === 'video')) {
      fetchApiModels({ mediaType: 'video', ability: videoAbility, verifiedOnly: true })
        .then(models => {
          setVideoModels(models);
        })
        .catch((error) => notifyError(error, '加载视频模型列表失败'));
    }
  }, [pipeline, standardVideoMode, templateMode, templateMediaKind]);

  // 拉取后端实际生效的模型（页面不提供模型选择入口，提交时使用真实模型 id）
  useEffect(() => {
    let alive = true;
    fetchEffectiveModels(pipeline).then(data => {
      if (!alive || !data?.models) return;
      const text = data.models.text?.model?.trim();
      const image = data.models.image?.model?.trim();
      const video = data.models.video?.model?.trim();
      if (text) setLlmModel(text);
      if (image) setImageModel(image);
      if (video) setVideoModel(video);
    });
    return () => {
      alive = false;
    };
  }, [pipeline]);

  useEffect(() => {
    if (pipeline !== 'standard') return;
    fetchStandardTemplates()
      .then(items => {
        setTemplates(items);
        setSelectedTemplateId(current => current || items.find(item => item.ratio === ratio)?.id || items[0]?.id || '');
      })
      .catch((error) => notifyError(error, '加载标准模板失败'));
  }, [pipeline, ratio]);

  useEffect(() => {
    if (!templateMode) return;
    setEnableSubtitles(true);
    setStandardVideoMode('image_concat');
    setText(current => current || TEMPLATE_TEXT_DEFAULTS.text);
    setSelectedTemplateId(current => {
      if (current && templates.some(item => item.id === current && item.ratio === ratio)) return current;
      return templates.find(item => item.ratio === ratio)?.id || current;
    });
  }, [templateMode, ratio, templates]);

  const ratioTemplates = useMemo(
    () => templates.filter(item => item.ratio === ratio),
    [templates, ratio]
  );
  const selectedTemplate = useMemo(
    () => templates.find(item => item.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );
  const templateVideoEnabled = templateMode && templateMediaKind === 'video';
  const selectedTemplateFields = useMemo(
    () => selectedTemplate?.fields || [],
    [selectedTemplate]
  );

  useEffect(() => {
    if (!templateMode || templateMediaKind !== 'video') return;
    if (selectedTemplate && !selectedTemplate.supports_video) {
      setTemplateMediaKind('image');
    }
  }, [templateMode, templateMediaKind, selectedTemplate]);

  useEffect(() => {
    if (!templateMode) return;
    if (!selectedTemplateFields.length) {
      setTemplateFieldValues({});
      return;
    }
    setTemplateFieldValues(current => {
      const next: Record<string, string> = {};
      for (const field of selectedTemplateFields) {
        next[field.key] = current[field.key] ?? field.default ?? '';
      }
      return next;
    });
  }, [templateMode, selectedTemplateFields]);

  const enterTemplateMode = () => {
    setTemplateMode(true);
    setEnableSubtitles(true);
    setStandardVideoMode('image_concat');
    setText(current => current || TEMPLATE_TEXT_DEFAULTS.text);
  };

  const canSubmit = useMemo(() => {
    if (pipeline === 'standard') {
      return text.trim().length > 0
        && (!templateMode || Boolean(selectedTemplate))
        && (!templateVideoEnabled || Boolean(selectedTemplate?.supports_video));
    }
    if (pipeline === 'action_transfer') return promptText.trim() && imagePath.trim() && videoPath.trim();
    if (pipeline === 'short_drama') return productName.trim().length > 0;
    return characterImage.trim() && goodsText.trim();
  }, [pipeline, text, templateMode, selectedTemplate, templateVideoEnabled, promptText, imagePath, videoPath, characterImage, goodsText, productName]);

  // 短剧逐步创作由下方分步面板展示进度，隐藏一次性任务状态卡片
  const showTaskCard = !(pipeline === 'short_drama' && shortDramaMode === 'step');

  useEffect(() => {
    if (!task || !['pending', 'running'].includes(task.status)) return;

    const refreshTask = async () => {
      const fresh = await fetchPipelineTask(task.task_id);
      setTask(fresh);
      if (!['pending', 'running'].includes(fresh.status)) {
        setRunning(false);
      }
    };

    const handleEvent = (event: PipelineTaskEvent) => {
      if (event.type === 'snapshot' || event.type === 'progress') {
        setTask(prev => prev && prev.task_id === event.task_id
          ? {
              ...prev,
              status: event.status || prev.status,
              progress: event.progress ?? prev.progress,
            }
          : prev
        );
        return;
      }

      if (event.type === 'artifact' || event.type === 'completed' || event.type === 'failed' || event.type === 'cancelled') {
        refreshTask().catch(() => setRunning(false));
      }
    };

    return subscribePipelineTask(
      task.task_id,
      handleEvent,
      () => {
        if (task.status === 'pending' || task.status === 'running') {
          setRunning(false);
        }
      },
    );
  }, [task?.task_id, task?.status]);

  useEffect(() => {
    const taskId = searchParams.get('task');
    if (!taskId || task?.task_id === taskId) return;
    fetchPipelineTask(taskId)
      .then(fresh => {
        if (fresh.pipeline === pipeline) {
          setTask(fresh);
          setRunning(['pending', 'running'].includes(fresh.status));
        }
      })
      .catch((error) => notifyError(error, '加载任务失败'));
  }, [pipeline, searchParams, task?.task_id]);

  const buildDurationGuard = (): DurationGuard | null => {
    if (pipeline !== 'short_drama') return null;
    const cap = videoDurationCapability;
    const requested = Math.max(1, Math.round(Number(duration) || 0));
    if (!cap) return null;
    const min = cap.min ?? 1;
    const max = cap.max ?? 15;
    const values = cap.values && cap.values.length ? cap.values : null;

    if (requested > max) {
      const segments = Math.ceil(requested / max);
      return {
        kind: 'segment',
        title: '时长超过单段上限',
        message: `当前视频模型单段时长上限 ${max} 秒，${requested} 秒将自动拆成 ${segments} 段接力生成（末帧续接 + 自动拼接）；每段按模型支持档位生成，最终成片时长以分段规划为准。`,
        requested,
        effective: requested,
        segments,
      };
    }
    if (requested < min) {
      return {
        kind: 'below_min',
        title: '时长低于模型下限',
        message: `当前视频模型最短 ${min} 秒，将调整为 ${min} 秒生成。`,
        requested,
        effective: min,
        segments: 1,
      };
    }
    if (values && !values.includes(requested)) {
      const nearest = values.reduce(
        (best, value) => (Math.abs(value - requested) < Math.abs(best - requested) ? value : best),
        values[0],
      );
      return {
        kind: 'nearest',
        title: '时长按模型档位调整',
        message: `当前视频模型仅支持 ${values.join(' / ')} 秒单段时长，最接近 ${requested} 秒的方案是 ${nearest} 秒。如需更长时长，请到「设置 → 全局 API 配置」更换支持的视频模型。`,
        requested,
        effective: nearest,
        segments: 1,
      };
    }
    return null;
  };

  const submit = async (mode: 'step' | 'oneclick' = 'oneclick') => {
    if (!canSubmit || running) return;
    if (pipeline === 'short_drama') {
      const guard = buildDurationGuard();
      if (guard) {
        setDurationGuard({ ...guard, mode });
        return;
      }
    }
    await runSubmit(duration, false, mode);
  };

  const confirmDurationGuard = async () => {
    if (!durationGuard || running) return;
    const guard = durationGuard;
    setDurationGuard(null);
    if (guard.effective !== duration) setDuration(guard.effective);
    await runSubmit(guard.effective, guard.kind === 'segment', guard.mode);
  };

  const runSubmit = async (
    effectiveDuration: number,
    segmentOnOverflow: boolean,
    mode: 'step' | 'oneclick' = 'oneclick',
  ) => {
    if (!canSubmit || running) return;
    setRunning(true);
    setError('');
    if (pipeline === 'short_drama') setShortDramaMode(mode);
    try {
      const submittedTitle = titleValue.trim();
      const common = {
        video_model: videoModel,
        video_ratio: ratio,
        video_resolution: videoResolution,
        duration: effectiveDuration,
        negative_prompt: negativePrompt || undefined,
      };
      const shortDramaParams = pipeline === 'short_drama'
        ? {
            product_name: productName,
            product_image_path: productImage || undefined,
            extra_requirements: extraRequirements.trim() || undefined,
            drama_type: dramaType,
            llm_model: llmModel,
            image_model: imageModel,
            video_model: videoModel,
            duration: effectiveDuration,
            segment_on_overflow: segmentOnOverflow,
            video_ratio: ratio,
            video_resolution: videoResolution,
            negative_prompt: negativePrompt || undefined,
          }
        : null;
      if (pipeline === 'short_drama' && mode === 'step' && shortDramaParams) {
        const session = await createShortDramaSession(shortDramaParams);
        setSdSession(session);
        setTask(null);
        setRunning(false);
        setTimeout(() => {
          document.getElementById('short-drama-workflow')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
        return;
      }
      const started = pipeline === 'standard'
        ? await startStandardPipeline({
            text,
            mode: standardMode,
            title: submittedTitle || undefined,
            llm_model: llmModel,
            image_model: imageModel,
            video_ratio: ratio,
            video_resolution: videoResolution,
            enable_subtitles: templateMode ? true : enableSubtitles,
            subtitle_render_mode: !templateMode && enableSubtitles ? subtitleRenderMode : undefined,
            subtitle_template: templateMode ? selectedTemplate?.id : undefined,
            subtitle_template_fields: templateMode ? templateFieldValues : undefined,
            template_media_kind: templateMode ? templateMediaKind : undefined,
            tts_provider: ttsProvider,
            tts_model: effectiveTtsModel,
            tts_voice: ttsVoice,
            tts_speed: ttsSpeed,
            style_control: negativePrompt || undefined,
            segment_count: standardMode === 'inspiration' ? standardSegmentCount : undefined,
            video_mode: templateMode ? 'image_concat' : standardVideoMode,
            video_model: templateVideoEnabled || (!templateMode && standardVideoMode === 'dynamic_video') ? videoModel : undefined,
            video_duration: templateVideoEnabled || (!templateMode && standardVideoMode === 'dynamic_video') ? effectiveDuration : undefined,
          })
        : pipeline === 'action_transfer'
          ? await startActionTransferPipeline({
              prompt_text: promptText,
              image_path: imagePath,
              video_path: videoPath,
              ...common,
            })
          : pipeline === 'short_drama'
          ? await startShortDramaPipeline(shortDramaParams!)
          : await startDigitalHumanPipeline({
              mode: 'customize',
              character_image_path: characterImage,
              goods_image_path: goodsImage || undefined,
              goods_title: goodsTitle || undefined,
              goods_text: goodsText || undefined,
              llm_model: llmModel,
              image_model: imageModel,
              video_model: videoModel,
              video_ratio: ratio,
              video_resolution: videoResolution,
              tts_provider: ttsProvider,
              tts_model: effectiveTtsModel,
              tts_voice: ttsVoice,
              tts_speed: ttsSpeed,
              negative_prompt: negativePrompt || undefined,
            });
      const fresh = await fetchPipelineTask(started.task_id);
      setTask(fresh);
    } catch (e: any) {
      setError(e.message || '启动失败');
      setRunning(false);
    }
  };

  const cancel = async () => {
    if (!task || cancelling || !['pending', 'running'].includes(task.status)) return;
    setCancelling(true);
    setError('');
    try {
      const fresh = await cancelPipelineTask(task.task_id);
      setTask(fresh);
      setRunning(false);
    } catch (e: any) {
      setError(e.message || '取消失败');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <BrandHeader />

      <div className="flex w-full max-w-5xl flex-col px-5 pb-14 pt-10 sm:px-8 sm:pt-12">
        <PageHeader
          className="mb-8"
          icon={TitleIcon}
          eyebrow={PIPELINE_BADGES[pipeline]}
          title={title}
          description={subtitle}
        />

        {pipeline === 'standard' && (
          <section className="mb-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                if (!templateMode) enterTemplateMode();
              }}
              className={clsx(
                'flex items-center gap-3 rounded-2xl border p-4 text-left transition-all',
                templateMode
                  ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)]'
                  : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]'
              )}
            >
              <span className={clsx('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl', templateMode ? 'bg-[#ff2d55] text-white' : 'bg-white/[0.07] text-white/50')}>
                <ImageIcon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className={clsx('block text-[13px] font-semibold', templateMode ? 'text-white' : 'text-white/80')}>使用模板</span>
                <span className="mt-0.5 block truncate text-[11px] text-white/35">从精品模板一键排版</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTemplateMode(false)}
              className={clsx(
                'flex items-center gap-3 rounded-2xl border p-4 text-left transition-all',
                !templateMode
                  ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)]'
                  : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]'
              )}
            >
              <span className={clsx('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl', !templateMode ? 'bg-[#ff2d55] text-white' : 'bg-white/[0.07] text-white/50')}>
                <SlidersHorizontal className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className={clsx('block text-[13px] font-semibold', !templateMode ? 'text-white' : 'text-white/80')}>自定义</span>
                <span className="mt-0.5 block truncate text-[11px] text-white/35">自由输入文案与风格</span>
              </span>
            </button>
          </section>
        )}

        <div
          className={clsx(
            'grid grid-cols-1 gap-5 items-start',
            showTaskCard && 'lg:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]'
          )}
        >
          <section className="glass-panel rounded-[26px] p-4 sm:p-5">
            {pipeline === 'standard' && (
              <div className="space-y-4">
                {templateMode ? (
                  <div className="space-y-3">
                    <div className="grid h-10 max-w-sm grid-cols-3 rounded-lg bg-white/[0.06] p-1 text-[13px]">
                      {['9:16', '1:1', '16:9'].map(item => (
                        <button
                          key={item}
                          onClick={() => setRatio(item)}
                          className={clsx('rounded-md transition-colors', ratio === item ? 'bg-[rgba(255,45,85,0.2)] text-white' : 'text-white/50')}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
                      <div className="mb-2 text-[11px] font-medium text-white/50">选择模版</div>
                      <div className="overflow-x-auto">
                        <div className="flex gap-3 pb-1">
                          {ratioTemplates.length ? (
                            ratioTemplates.map(item => (
                              <TemplatePreviewCard
                                key={item.id}
                                template={item}
                                selected={selectedTemplateId === item.id}
                                onClick={() => setSelectedTemplateId(item.id)}
                              />
                            ))
                          ) : (
                            <div className="flex h-28 min-w-0 flex-1 items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-white/[0.03] text-[11px] text-white/35">
                              当前比例暂无模版
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="grid h-10 max-w-sm grid-cols-2 rounded-lg bg-white/[0.06] p-1 text-[13px]">
                      {[
                        { id: 'image', label: '图片拼接', disabled: false },
                        { id: 'video', label: '动态视频', disabled: Boolean(selectedTemplate && !selectedTemplate.supports_video) },
                      ].map(item => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={item.disabled}
                          title={item.disabled ? '当前模版不支持动态视频' : undefined}
                          onClick={() => setTemplateMediaKind(item.id as 'image' | 'video')}
                          className={clsx(
                            'rounded-md transition-colors',
                            templateMediaKind === item.id ? 'bg-[rgba(255,45,85,0.2)] text-white' : 'text-white/50',
                            item.disabled && 'cursor-not-allowed opacity-40'
                          )}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 h-10 rounded-lg bg-white/[0.06] p-1 text-[13px] max-w-sm">
                    {[
                      { id: 'image_concat', label: '图片拼接' },
                      { id: 'dynamic_video', label: '动态视频' },
                    ].map(item => (
                      <button
                        key={item.id}
                        onClick={() => setStandardVideoMode(item.id as 'image_concat' | 'dynamic_video')}
                        className={clsx('rounded-md transition-colors', standardVideoMode === item.id ? 'bg-[rgba(255,45,85,0.2)] text-white' : 'text-white/50')}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="rounded-xl border border-[rgba(255,184,0,0.35)] bg-[rgba(255,184,0,0.08)] px-4 py-3">
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#ffcf70]">
                    <Lightbulb className="w-3.5 h-3.5" />
                    <span>说明</span>
                  </div>
                  <p className="text-[13px] leading-6 text-white/70">
                    {templateMode
                      ? templateMediaKind === 'video'
                        ? '精品模版会先按模版媒体位生成图片，再调用视频模型生成动态媒体，最后逐帧渲染 HTML 模版并合成 TTS 音频。'
                        : '精品模版会按模版媒体位生成图片，再用 HTML 模版精确排版标题、字幕和自定义字段。'
                      : standardVideoMode === 'image_concat'
                      ? '图片拼接会为每个旁白片段生成一张图片，并配合 TTS 音频合成为静态图文短视频。等待时间主要取决于图片生成速度，通常生成每张图片需 10-20 秒。'
                      : '动态视频会先为每个旁白片段生成图片，再调用视频模型把图片扩展为动态片段，最后合成为完整短片。等待时间更长，通常生成每个视频片段需 1-2 分钟。'}
                  </p>
                </div>
                <div className="grid grid-cols-2 h-10 rounded-lg bg-white/[0.06] p-1 text-[13px] max-w-sm">
                  {[
                    { id: 'inspiration', label: '创作灵感' },
                    { id: 'copy', label: '完整文案' },
                  ].map(item => (
                    <button
                      key={item.id}
                      onClick={() => setStandardMode(item.id as 'inspiration' | 'copy')}
                      className={clsx('rounded-md transition-colors', standardMode === item.id ? 'bg-[rgba(255,45,85,0.2)] text-white' : 'text-white/50')}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <textarea
                  value={text}
                  onChange={e => setText(e.target.value)}
                  placeholder={standardMode === 'inspiration' ? '输入主题、观点或故事灵感，系统会先构思成完整旁白...' : '输入完整旁白文案，系统会按句号切分片段并直接进入 TTS...'}
                  className="w-full min-h-[150px] resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <TextInput label="标题" value={titleValue} onChange={setTitleValue} placeholder="可选，留空时由llm生成" />
                  {standardMode === 'inspiration' && (
                    <NumberField label="片段数量" value={standardSegmentCount} onChange={setStandardSegmentCount} min={1} max={20} />
                  )}
                </div>
                {templateMode && selectedTemplateFields.length > 0 && (
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
                    <div className="mb-3 text-[11px] font-medium text-white/50">自定义字段</div>
                    <div className="space-y-2">
                      {selectedTemplateFields.map(field => (
                        <label key={field.key} className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
                          <span className="text-[11px] font-medium text-white/50">{TEMPLATE_FIELD_LABELS[field.key] || field.key}</span>
                          <input
                            value={templateFieldValues[field.key] ?? field.default ?? ''}
                            onChange={event => {
                              const value = event.target.value;
                              setTemplateFieldValues(current => ({ ...current, [field.key]: value }));
                            }}
                            className="h-9 min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {pipeline === 'action_transfer' && (
              <div className="space-y-4">
                <textarea
                  value={promptText}
                  onChange={e => setPromptText(e.target.value)}
                  placeholder="描述希望迁移到人物或角色上的动作效果..."
                  className="w-full min-h-[130px] resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <MediaUploadField label="参考图片" value={imagePath} onChange={setImagePath} accept="image/*" placeholder="/path/to/image.png" required />
                  <MediaUploadField label="动作视频" value={videoPath} onChange={setVideoPath} accept="video/*" placeholder="/path/to/video.mp4" required />
                </div>
              </div>
            )}

            {pipeline === 'digital_human' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <MediaUploadField label="人物图片" value={characterImage} onChange={setCharacterImage} accept="image/*" placeholder="/path/to/person.png" required />
                  <MediaUploadField label="商品图片" value={goodsImage} onChange={setGoodsImage} accept="image/*" placeholder="/path/to/product.png" />
                </div>
                <TextInput label="商品标题" value={goodsTitle} onChange={setGoodsTitle} placeholder="可选，留空时由llm生成" />
                <textarea
                  value={goodsText}
                  onChange={e => setGoodsText(e.target.value)}
                  placeholder="输入口播文案..."
                  className="w-full min-h-[130px] resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                />
              </div>
            )}

            {pipeline === 'short_drama' && (
              <div className="space-y-4">
                <TextInput label="产品/店铺名称" value={productName} onChange={setProductName} placeholder="输入品牌名、店铺名或产品名，如「忆捷EAGET无线蓝牙鼠标」" required />
                <MediaUploadField label="产品素材图（可选）" value={productImage} onChange={setProductImage} accept="image/*" placeholder="可不上传，留空则按产品名设计外观" />
                <label className="flex flex-col gap-1.5 min-w-0">
                  <span className="text-[11px] font-medium text-white/50">产品卖点 / 目标用户群 / 其他要求（可选）</span>
                  <textarea
                    value={extraRequirements}
                    onChange={e => setExtraRequirements(e.target.value)}
                    placeholder="例如：卖点是超静音和长续航；目标用户是办公室白领；结尾要有促销感..."
                    className="w-full min-h-[100px] resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                  />
                </label>
                <label className="flex flex-col gap-1.5 min-w-0">
                  <span className="text-[11px] font-medium text-white/50">短剧类型</span>
                  <select
                    value={dramaType}
                    onChange={e => setDramaType(e.target.value)}
                    className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                  >
                    {DRAMA_TYPE_OPTIONS.map(item => (
                      <option key={item.id} value={item.id}>{item.label}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="mt-4 pt-4 border-t border-white/[0.08] flex flex-wrap items-center gap-2">
              <button
                onClick={() => setShowSettings(!showSettings)}
                className={clsx(
                  'flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-medium transition-colors',
                  showSettings ? 'bg-[rgba(255,45,85,0.14)] text-[#ff8b9c]' : 'text-white/40 hover:text-white hover:bg-white/[0.08]'
                )}
              >
                <Settings2 className="w-3.5 h-3.5" />
                生成配置
              </button>
              {pipeline === 'standard' && (
                <>
                  <label className="flex items-center gap-2 h-9 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[11px] font-medium text-white/60">
                    <input
                      type="checkbox"
                      checked={templateMode || enableSubtitles}
                      onChange={e => setEnableSubtitles(e.target.checked)}
                      disabled={templateMode}
                      className="w-4 h-4 rounded border-white/20"
                    />
                    添加标题和字幕
                  </label>
                  {!templateMode && enableSubtitles && (
                    <div className="grid h-9 grid-cols-2 rounded-lg bg-white/[0.06] p-1 text-[11px]">
                      {[
                        { id: 'postprocess', label: 'PIL 后期叠字' },
                        { id: 'image_model', label: '模型直接生成字幕' },
                      ].map(item => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSubtitleRenderMode(item.id as 'postprocess' | 'image_model')}
                          className={clsx(
                            'rounded-md px-3 font-medium transition-colors',
                            subtitleRenderMode === item.id
                              ? 'bg-[rgba(255,45,85,0.2)] text-white'
                              : 'text-white/50 hover:text-white'
                          )}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              {error && <span className="text-[11px] text-[#ff8080] truncate">{error}</span>}
              <div className="ml-auto flex items-center gap-3">
                {pipeline === 'short_drama' ? (
                  <>
                    <button
                      onClick={() => submit('oneclick')}
                      disabled={!canSubmit || running}
                      title="自动跑完全部流程，直接出片"
                      className={clsx(
                        'flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-medium transition-colors border',
                        canSubmit && !running
                          ? 'border-white/10 bg-white/[0.05] text-white/70 hover:bg-white/[0.09] hover:text-white'
                          : 'border-white/[0.06] bg-white/[0.03] text-white/25 cursor-not-allowed'
                      )}
                    >
                      <Zap className="w-4 h-4" />
                      一键生成
                    </button>
                    <button
                      onClick={() => submit('step')}
                      disabled={!canSubmit || running}
                      title="逐步执行，每一步都可修改产物或单独重新生成"
                      className={clsx(
                        'flex items-center gap-2 px-5 py-2 rounded-xl text-[13px] font-medium transition-colors',
                        canSubmit && !running ? 'primary-cta' : 'bg-white/[0.06] text-white/30 cursor-not-allowed'
                      )}
                    >
                      {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                      逐步创作
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => submit()}
                    disabled={!canSubmit || running}
                    className={clsx(
                      'flex items-center gap-2 px-5 py-2 rounded-xl text-[13px] font-medium transition-colors',
                      canSubmit && !running ? 'primary-cta' : 'bg-white/[0.06] text-white/30 cursor-not-allowed'
                    )}
                  >
                    {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                    启动任务
                  </button>
                )}
              </div>
            </div>

            {showSettings && (
              <div className="mt-4 p-4 rounded-xl border border-white/[0.08] bg-white/[0.03] space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium text-white/50">视频比例</span>
                    <select value={ratio} onChange={e => setRatio(e.target.value)} className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]">
                      {VIDEO_RATIOS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium text-white/50">视频分辨率</span>
                    <select value={videoResolution} onChange={e => setVideoResolution(e.target.value)} className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]">
                      {VIDEO_RESOLUTIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </label>
                  {pipeline === 'short_drama' && (
                    <NumberField label="视频总时长（秒）" value={duration} onChange={setDuration} min={1} hint={durationHint} />
                  )}
                  {(pipeline === 'action_transfer' || (pipeline === 'standard' && (standardVideoMode === 'dynamic_video' || templateVideoEnabled))) && (
                    <NumberField label="视频时长" value={duration} onChange={setDuration} min={1} max={10} />
                  )}
                  {pipeline !== 'action_transfer' && pipeline !== 'short_drama' && (
                    <>
                      <label className="flex flex-col gap-1.5 min-w-0">
                        <span className="text-[11px] font-medium text-white/50">TTS 厂商</span>
                        <select
                          value={ttsProvider}
                          onChange={e => handleTtsProviderChange(e.target.value)}
                          className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                        >
                          {ttsProviderOptions.map(item => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                              {item.implemented ? '' : '（待接入）'}
                            </option>
                          ))}
                        </select>
                      </label>
                      {ttsProvider !== 'edge' && (
                        ttsProvider === 'mimo' ? (
                          <label className="flex flex-col gap-1.5 min-w-0">
                            <span className="text-[11px] font-medium text-white/50">TTS 模型（自动）</span>
                            <div className="flex h-10 items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80">
                              <span className="truncate">{currentTtsModelInfo?.label || mimoAutoModel || 'MiMo-V2.5-TTS'}</span>
                              <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/40">按音色自动</span>
                            </div>
                          </label>
                        ) : currentTtsProvider?.models && currentTtsProvider.models.length > 0 ? (
                          <label className="flex flex-col gap-1.5 min-w-0">
                            <span className="text-[11px] font-medium text-white/50">TTS 模型</span>
                            <select
                              value={ttsModel}
                              onChange={e => handleTtsModelChange(e.target.value)}
                              className="h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/80 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                            >
                              {currentTtsProvider.models.map(item => (
                                <option key={item.id} value={item.id}>{item.label}</option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <TextInput label="TTS 模型" value={ttsModel} onChange={handleTtsModelChange} placeholder="例如 tts-1" />
                        )
                      )}
                      <VoiceField
                        label="TTS 声音"
                        value={ttsVoice}
                        onChange={handleTtsVoiceChange}
                        options={ttsVoiceSuggestions.map(item => ({ value: item.id, label: item.label }))}
                        placeholder={
                          ttsProvider === 'custom'
                            ? '音色 ID，例如 alloy'
                            : ttsProvider === 'mimo' && effectiveTtsModel === MIMO_TTS_MODELS.design
                              ? '例如：温柔知性的年轻女声'
                              : ttsProvider === 'mimo' && effectiveTtsModel === MIMO_TTS_MODELS.clone
                                ? '克隆音色 ID 或 data URI'
                                : '选择下拉项或手动输入音色 ID'
                        }
                        selectPlaceholder={ttsProvider === 'edge' ? '从下拉列表选择 Edge 音色…' : '从下拉列表选择音色…'}
                        labelClassName="text-[11px] font-medium text-white/50"
                        theme="dark"
                      />
                      {currentTtsModelInfo?.description && (
                        <p className="text-[11px] leading-4 text-white/35 md:col-span-2">
                          {currentTtsModelInfo.label}：{currentTtsModelInfo.description}
                        </p>
                      )}
                      <NumberField label="TTS 速度" value={ttsSpeed} onChange={setTtsSpeed} min={0.5} max={2} />
                    </>
                  )}
                </div>
                <p className="text-[11px] text-white/35">文本 / 图片 / 视频模型由「设置 → 全局 API 配置」统一指定</p>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium text-white/50">{pipeline === 'standard' ? '风格控制' : '负向提示词'}</span>
                  <textarea
                    value={negativePrompt}
                    onChange={e => setNegativePrompt(e.target.value)}
                    placeholder={pipeline === 'standard' ? '会作为所有图像提示词的前缀...' : '负向提示词...'}
                    className="w-full min-h-[70px] resize-none rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-[13px] text-white/80 placeholder:text-white/25 outline-none transition focus:border-[rgba(255,45,85,0.5)]"
                  />
                </label>
                {pipeline === 'standard' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setNegativePrompt('')}
                      className={clsx(
                        'h-8 rounded-lg border px-3 text-[11px] font-medium transition-colors',
                        !STANDARD_STYLE_PRESETS.some(preset => preset.prompt === negativePrompt)
                          ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                          : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white'
                      )}
                    >
                      自定义
                    </button>
                    {STANDARD_STYLE_PRESETS.map(preset => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setNegativePrompt(preset.prompt)}
                        className={clsx(
                          'h-8 rounded-lg border px-3 text-[11px] font-medium transition-colors',
                          negativePrompt === preset.prompt
                            ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                            : 'border-white/10 bg-white/[0.04] text-white/55 hover:border-white/25 hover:bg-white/[0.08] hover:text-white'
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {showTaskCard && <TaskResult task={task} onCancel={cancel} cancelling={cancelling} />}
        </div>
      </div>

      {pipeline === 'short_drama' && shortDramaMode === 'step' && sdSession && (
        <div id="short-drama-workflow" className="mt-5 scroll-mt-24">
          <ShortDramaWorkflow
            session={sdSession}
            onChange={setSdSession}
            onDeleted={() => setSdSession(null)}
          />
        </div>
      )}

      <PipelineHistory
        pipeline={pipeline}
        activeTaskId={task?.task_id}
        onSelect={selected => setTask(selected)}
        onDeleted={taskId => {
          if (task?.task_id === taskId) setTask(null);
        }}
      />

      {durationGuard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
          <div className="w-full max-w-md glass-panel rounded-[26px] p-6 shadow-2xl">
            <div className="mb-2 flex items-center gap-2">
              <Clock className="h-5 w-5 text-[#ffcf70]" />
              <h3 className="text-base font-semibold text-white/85">{durationGuard.title}</h3>
            </div>
            <p className="text-[13px] leading-6 text-white/55">{durationGuard.message}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDurationGuard(null)}
                className="h-9 rounded-lg border border-white/10 bg-white/[0.05] px-4 text-[13px] font-medium text-white/60 hover:bg-white/[0.09] hover:text-white"
              >
                取消
              </button>
              <button
                type="button"
                onClick={confirmDurationGuard}
                className="primary-cta h-9 rounded-lg px-4 text-[13px] font-medium"
              >
                {durationGuard.kind === 'segment' ? '确认分段生成' : '按建议调整'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

