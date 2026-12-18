'use client';

import { useState, useEffect, useRef, DragEvent } from 'react';
import { Sparkles, Image, Video, MessageSquare, Zap, Loader2, Copy, Check, Trash2, X, FolderOpen, Upload, Globe, Hexagon } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { VIDEO_RATIOS, VIDEO_RESOLUTIONS } from '@/config/models';
import BrandHeader from '@/components/BrandHeader';
import PageHeader from '@/components/ui/PageHeader';
import AssetPicker from '@/components/assets/AssetPicker';
import AddToAssetButton from '@/components/assets/AddToAssetButton';
import { DIRECT_API_BASE, fetchSandboxTasks, fetchEffectiveModels, uploadMedia, type EffectiveModelsResponse } from '@/lib/workflowApi';
import { notifyError } from '@/lib/notify';
import {
  formatCost,
  type CostSummary,
} from '@/lib/cost';

// 辅助函数：将相对路径/本地绝对路径转换为完整 URL
const toMediaUrl = (path: string) => {
  if (!path) return '';
  // 如果已经是完整 URL，直接返回
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  const normalized = path.replace(/\\/g, '/');
  if (normalized.startsWith('/code/')) return normalized;
  // Windows 绝对路径：截取 /code/ 之后的部分
  const codeIndex = normalized.indexOf('/code/');
  if (codeIndex >= 0) return normalized.slice(codeIndex);
  const relative = normalized.startsWith('code/') ? normalized.slice('code/'.length) : normalized;
  // 相对路径添加 /code/ 前缀（result/xxx 格式）
  if (relative.startsWith('result/')) return `/code/${relative}`;
  return `/code/result/${relative}`;
};

async function readJsonResponse(resp: Response) {
  const text = await resp.text();
  if (!text.trim()) {
    if (!resp.ok) throw new Error(`请求失败：${resp.status}`);
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    const preview = text.replace(/\s+/g, ' ').slice(0, 160);
    throw new Error(resp.ok ? `接口返回了非 JSON 内容：${preview}` : `请求失败：${resp.status} ${preview}`);
  }
}

// 工具类型
type ToolType = 'llm' | 'vlm' | 't2i' | 'i2i' | 'video';

const DEFAULT_MODEL_BY_TOOL: Record<ToolType, string> = {
  llm: 'qwen3.5-plus',
  vlm: 'qwen3.5-plus',
  t2i: 'wan2.7-image',
  i2i: 'wan2.7-image',
  video: 'wan2.7-i2v',
};

// 临时工作台不再单独选模型：按工具类别取「设置 → 全局 API 配置」里对应的模型
const CATEGORY_BY_TOOL: Record<ToolType, 'text' | 'image' | 'video'> = {
  llm: 'text',
  vlm: 'text',
  t2i: 'image',
  i2i: 'image',
  video: 'video',
};

const VIDEO_DURATIONS = [
  { id: 5, label: '5s' },
  { id: 10, label: '10s' },
  { id: 15, label: '15s' },
];

interface Tool {
  id: ToolType;
  name: string;
  description: string;
  icon: React.ReactNode;
}

const tools: Tool[] = [
  { id: 'llm', name: 'LLM 对话', description: '文字生成', icon: <MessageSquare className="w-5 h-5" /> },
  { id: 'vlm', name: '图片理解', description: '分析图片内容', icon: <Image className="w-5 h-5" /> },
  { id: 't2i', name: '文生图', description: '文字生成图片', icon: <Sparkles className="w-5 h-5" /> },
  { id: 'i2i', name: '图生图', description: '图片风格转换', icon: <Zap className="w-5 h-5" /> },
  { id: 'video', name: '视频生成', description: '图生视频/文生视频', icon: <Video className="w-5 h-5" /> },
];

// 历史记录类型
interface HistoryRecord {
  id: string;
  tool: string;
  model: string;
  input: {
    prompt?: string;
    images?: string[];
    reference_image?: string;
    ratio?: string;
    resolution?: string;
    duration?: number;
  };
  output?: {
    response?: string;
    images?: string[];
    video?: string;
    video_path?: string;
  };
  cost?: CostSummary | null;
  created_at: string;
}

function SandboxOutput({ output }: { output?: HistoryRecord['output'] | null }) {
  if (!output) return null;
  return (
    <div className="space-y-4">
      {output.response && (
        <pre className="text-[13px] text-white/70 whitespace-pre-wrap break-words max-h-96 overflow-y-auto">
          {output.response}
        </pre>
      )}
      {output.images && output.images.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {output.images.map((img, i) => (
            <div key={i} className="group rounded-xl border border-white/[0.08] bg-white/[0.04] overflow-hidden">
              <a href={toMediaUrl(img)} target="_blank" rel="noopener noreferrer" className="block">
                <img src={toMediaUrl(img)} alt={`output-${i}`} className="w-full h-56 object-contain bg-black/30" />
              </a>
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-white/[0.08]">
                <a href={toMediaUrl(img)} target="_blank" rel="noopener noreferrer" className="text-[11px] text-white/45 group-hover:text-[#ff8b9c]">
                  查看图片
                </a>
                <AddToAssetButton sourcePath={img} defaultName={`工作台产物-${i + 1}`} defaultCategory="other" compact />
              </div>
            </div>
          ))}
        </div>
      )}
      {output.video_path && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.04] overflow-hidden">
          <video src={toMediaUrl(output.video_path)} controls className="w-full max-h-[28rem] bg-black object-contain" />
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-white/[0.08]">
            <a href={toMediaUrl(output.video_path)} target="_blank" rel="noopener noreferrer" className="text-[13px] text-[#ff8b9c] hover:text-white hover:underline">
              查看视频
            </a>
            <AddToAssetButton sourcePath={output.video_path} defaultName="工作台视频产物" defaultCategory="other" />
          </div>
        </div>
      )}
    </div>
  );
}

// 图片上传组件
function ImageUploader({
  value,
  onChange,
  required,
  label,
}: {
  value: string;
  onChange: (url: string) => void;
  required?: boolean;
  label: string;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [inputMode, setInputMode] = useState<'url' | 'file'>('file');
  const [previewUrl, setPreviewUrl] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      await uploadFile(files[0]);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await uploadFile(files[0]);
    }
  };

  const uploadFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      alert('请选择图片文件');
      return;
    }

    setUploading(true);
    try {
      const result = await uploadMedia(file);
      setPreviewUrl(current => {
        if (current) URL.revokeObjectURL(current);
        return URL.createObjectURL(file);
      });
      onChange(result.file_path);
    } catch (e) {
      alert(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  // 判断是否为 URL
  const isUrl = value.startsWith('http://') || value.startsWith('https://');

  return (
    <div className="mb-4">
      <label className="mb-2 block text-[11px] font-medium tracking-wide text-white/40">
        {label} {required && <span className="text-[#ff8080]">*</span>}
      </label>

      {/* 切换 URL / 文件上传 */}
      <div className="flex gap-2 mb-2">
        <button
          type="button"
          onClick={() => setInputMode('url')}
          className={`text-[11px] px-3 py-1.5 rounded-lg transition-colors ${
            inputMode === 'url' ? 'bg-[rgba(255,45,85,0.14)] text-[#ff9aa8]' : 'text-white/45 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          URL 地址
        </button>
        <button
          type="button"
          onClick={() => setInputMode('file')}
          className={`text-[11px] px-3 py-1.5 rounded-lg transition-colors ${
            inputMode === 'file' ? 'bg-[rgba(255,45,85,0.14)] text-[#ff9aa8]' : 'text-white/45 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          本地上传
        </button>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="flex items-center gap-1 text-[11px] px-3 py-1.5 rounded-lg text-white/45 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          从资产选择
        </button>
      </div>

      {/* URL 输入模式 */}
      {inputMode === 'url' && (
        <div className="space-y-2">
          <input
            type="text"
            value={isUrl ? value : ''}
            onChange={e => {
              setPreviewUrl(current => {
                if (current) URL.revokeObjectURL(current);
                return '';
              });
              onChange(e.target.value);
            }}
            placeholder="https://example.com/image.jpg"
            className="w-full px-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.04] text-[13px] text-white/80 placeholder:text-white/25 focus:border-[rgba(255,45,85,0.5)] outline-none"
          />
          {value && isUrl && (
            <div className="relative group">
              <img src={value} alt="预览" className="max-h-48 rounded-lg border border-white/10" />
              <button
                onClick={() => onChange('')}
                className="absolute top-2 right-2 p-1.5 bg-red-500 text-white rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 文件上传模式 */}
      {inputMode === 'file' && (
        <>
          {value && !isUrl ? (
            <div className="relative group">
              {previewUrl ? (
                <img src={previewUrl} alt="上传的图片" className="max-h-48 rounded-lg border border-white/10" />
              ) : (
                <div className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-[11px] text-white/50 break-all">
                  已上传：{value}
                </div>
              )}
              <button
                onClick={() => {
                  setPreviewUrl(current => {
                    if (current) URL.revokeObjectURL(current);
                    return '';
                  });
                  onChange('');
                }}
                className="absolute top-2 right-2 p-1.5 bg-red-500 text-white rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-lg border border-dashed p-8 text-center cursor-pointer transition-colors ${
                isDragging ? 'border-[rgba(255,45,85,0.6)] bg-[rgba(255,45,85,0.1)]' : 'border-white/15 bg-white/[0.03] hover:border-white/30'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileSelect}
                className="hidden"
              />
              {uploading ? (
                <Loader2 className="w-8 h-8 mx-auto mb-2 text-[#ff8b9c] animate-spin" />
              ) : (
                <Upload className="w-8 h-8 mx-auto mb-2 text-white/35" />
              )}
              <p className="text-[13px] text-white/50">
                拖拽图片到此处，或 <span className="text-[#ff8b9c]">点击选择文件</span>
              </p>
              <p className="text-[11px] text-white/35 mt-1">支持 PNG、JPG、WebP 等格式</p>
            </div>
          )}
        </>
      )}

      <AssetPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        accept="image"
        title="选择参考资产"
        onSelect={asset => {
          setInputMode('file');
          setPreviewUrl(current => {
            if (current) URL.revokeObjectURL(current);
            return asset.url;
          });
          onChange(asset.path);
          setPickerOpen(false);
        }}
      />
    </div>
  );
}

export default function SandboxPage() {
  const [activeTool, setActiveTool] = useState<ToolType>('llm');
  const [prompt, setPrompt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [currentOutput, setCurrentOutput] = useState<HistoryRecord['output'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // 历史记录状态
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [manageMode, setManageMode] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<HistoryRecord | null>(null);
  const searchParams = useSearchParams();

  const [effectiveModels, setEffectiveModels] = useState<EffectiveModelsResponse | null>(null);
  const modelCategory = CATEGORY_BY_TOOL[activeTool];
  const configuredModel = (effectiveModels?.models?.[modelCategory]?.model || '').trim();
  const usesGlobalModel = Boolean(effectiveModels?.global_enabled && configuredModel);
  const selectedModel = configuredModel || DEFAULT_MODEL_BY_TOOL[activeTool];
  const [webSearch, setWebSearch] = useState(false);
  const [videoRatio, setVideoRatio] = useState('16:9');
  const [videoResolution, setVideoResolution] = useState('720P');
  const [videoDuration, setVideoDuration] = useState(5);
  const [lastCost, setLastCost] = useState<CostSummary | null>(null);

  // 读取「设置 → 全局 API 配置」实际生效的模型；回到页面时刷新，避免设置改完后仍显示旧模型
  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchEffectiveModels('free_create').then(value => {
        if (alive) setEffectiveModels(value);
      });
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
    };
  }, []);

  // 获取历史记录
  const fetchHistory = async () => {
    try {
      const resp = await fetch('/api/sandbox/history');
      const data = await readJsonResponse(resp);
      if (data.success) {
        setHistory(data.records);
      }
    } catch (e) {
      console.error('Failed to fetch history:', e);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, []);

  const applyRecord = (record: HistoryRecord) => {
    setSelectedRecord(record);
    setActiveTool(record.tool as ToolType);
    setPrompt(record.input.prompt || '');
    setImageUrl(record.input.reference_image || record.input.images?.[0] || '');
    setVideoRatio(record.input.ratio || '16:9');
    setVideoResolution(record.input.resolution || '720P');
    setVideoDuration(Number(record.input.duration) || 5);
    if (record.output?.response) {
      setResult(record.output.response);
    } else {
      setResult(null);
    }
    setCurrentOutput(record.output || null);
    setLoading(false);
    setError(null);
  };

  // 检查 URL 参数，自动加载历史记录
  useEffect(() => {
    const recordId = searchParams.get('record');
    if (recordId && history.length > 0) {
      const record = history.find(r => r.id === recordId);
      if (record) {
        applyRecord(record);
      }
    }
  }, [searchParams, history]);

  useEffect(() => {
    const taskId = searchParams.get('task');
    if (!taskId) return;
    let cancelled = false;

    const loadTask = async () => {
      const historyRecord = history.find(r => r.id === taskId);
      if (historyRecord) {
        applyRecord(historyRecord);
        return;
      }

      const activeTasks = await fetchSandboxTasks();
      const activeTask = activeTasks.find(item => item.id === taskId);
      if (!activeTask || cancelled) return;
      setActiveTool(activeTask.tool as ToolType);
      setPrompt(activeTask.input?.prompt || '');
      setImageUrl(activeTask.input?.reference_image || activeTask.input?.images?.[0] || '');
      setVideoRatio(String(activeTask.input?.ratio || '16:9'));
      setVideoResolution(String(activeTask.input?.resolution || '720P'));
      setVideoDuration(Number(activeTask.input?.duration) || 5);
      setCurrentOutput(null);
      setResult(null);
      setError(null);
      setLoading(true);
    };

    loadTask().catch((error) => notifyError(error, '加载任务失败'));
    const timer = window.setInterval(() => {
      // 轮询每 3 秒触发一次，失败保持静默，避免 Toast 刷屏
      fetchHistory().then(() => loadTask()).catch(() => {});
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [searchParams, history]);

  // 删除历史记录
  const deleteRecord = async (id: string) => {
    setDeleting(id);
    try {
      const resp = await fetch(`/api/sandbox/history/${id}`, { method: 'DELETE' });
      const data = await readJsonResponse(resp);
      if (data.success) {
        setHistory(history.filter(r => r.id !== id));
        if (selectedRecord?.id === id) {
          setSelectedRecord(null);
          setResult(null);
          setCurrentOutput(null);
        }
      }
    } catch (e) {
      console.error('Failed to delete:', e);
    } finally {
      setDeleting(null);
    }
  };

  // 工具切换时重置输入状态（模型跟随工具类别自动切换，无需手动选择）
  const handleToolChange = (tool: ToolType) => {
    setActiveTool(tool);
    setResult(null);
    setCurrentOutput(null);
    setError(null);
    setImageUrl('');
  };

  // 检查是否可以提交
  const canSubmit = () => {
    if (!selectedModel) return false;
    if (!prompt.trim()) return false;
    if ((activeTool === 'i2i') && !imageUrl) return false;
    return true;
  };

  const handleSubmit = async () => {
    if (!canSubmit()) return;

    setLoading(true);
    setResult(null);
    setCurrentOutput(null);
    setError(null);
    setLastCost(null);

    try {
      let apiUrl = '';
      let body: Record<string, unknown> = {
        model: selectedModel,
        prompt: prompt,
      };

      switch (activeTool) {
        case 'llm':
          apiUrl = '/api/sandbox/llm';
          // web_search 只对 LLM 有效
          if (webSearch) {
            body.web_search = true;
          }
          break;
        case 'vlm':
          apiUrl = '/api/sandbox/vlm';
          body.images = [imageUrl];
          break;
        case 't2i':
          apiUrl = '/api/sandbox/t2i';
          break;
        case 'i2i':
          apiUrl = '/api/sandbox/i2i';
          body.image = imageUrl;
          break;
        case 'video':
          // Video generation can run long enough for the Next.js rewrite proxy to abort
          // while the FastAPI job still finishes. Call the API server directly.
          apiUrl = `${DIRECT_API_BASE}/api/sandbox/video`;
          body.image = imageUrl;
          body.ratio = videoRatio;
          body.resolution = videoResolution;
          body.duration = videoDuration;
          break;
      }

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await readJsonResponse(response);

      if (data.success) {
        if (activeTool === 't2i' || activeTool === 'i2i' || activeTool === 'video') {
          const output = activeTool === 'video'
            ? { video_path: data.video_path }
            : { images: Array.isArray(data.result) ? data.result : [] };
          setCurrentOutput(output);
          setResult(null);
        } else {
          const output = { response: data.result };
          setCurrentOutput(output);
          setResult(data.result);
        }
        setLastCost(data.cost || null);
        fetchHistory();
      } else {
        setError(data.error || '未知错误');
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : '请求失败');
    } finally {
      setLoading(false);
    }
  };

  const copyResult = () => {
    const copyText = result || JSON.stringify(currentOutput, null, 2);
    if (copyText) {
      navigator.clipboard.writeText(copyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  // 获取工具名称
  const getToolName = (tool: string) => {
    const t = tools.find(x => x.id === tool);
    return t?.name || tool;
  };

  // 格式化日期
  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // 获取图片输入的标签
  const getImageLabel = () => {
    switch (activeTool) {
      case 'vlm': return '上传图片';
      case 'i2i': return '参考图片';
      case 'video': return '首帧图片';
      default: return '图片';
    }
  };

  return (
    <div className="relative flex h-full flex-col items-center overflow-y-auto">
      <BrandHeader />

      <main className="w-full max-w-5xl px-5 pb-10 pt-10 sm:px-8 sm:pt-12">
        <>
            <PageHeader
              className="mb-8"
              icon={Hexagon}
              eyebrow="SANDBOX"
              title="临时工作台"
              description="独立调用各种 AI 工具"
            />

            {/* 工具选择 */}
            <div className="grid grid-cols-5 gap-3 mb-8">
              {tools.map(tool => (
                <button
                  key={tool.id}
                  onClick={() => handleToolChange(tool.id)}
                  className={`p-4 rounded-xl border transition-all text-center ${
                    activeTool === tool.id
                      ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                      : 'border-white/10 bg-white/[0.04] text-white/60 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <div className="flex justify-center mb-2">{tool.icon}</div>
                  <div className="font-medium text-[13px]">{tool.name}</div>
                  <div className="text-[11px] text-white/35">{tool.description}</div>
                </button>
              ))}
            </div>

            {/* 输入区域 */}
            <div className="glass-panel relative rounded-[26px] p-4 sm:p-5 mb-6">
              <div className="pointer-events-none absolute inset-x-10 -top-px h-px bg-[linear-gradient(90deg,transparent,rgba(255,45,85,0.7),transparent)]" />
              {/* 模型选择 */}
              <div className="mb-4">
                <div className="flex items-end justify-between">
                  <div className="flex-1">
                    <label className="mb-2 block text-[11px] font-medium tracking-wide text-white/40">模型</label>
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5">
                      <span className="text-[13px] text-white/70">{selectedModel}</span>
                      <span className="rounded-full bg-[rgba(255,45,85,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#ff9aa8]">
                        {usesGlobalModel ? '全局 API 配置' : '默认配置'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-white/40">
                      {usesGlobalModel
                        ? '如需更换，请到「设置 → 全局 API 配置」调整。'
                        : '未启用全局 API 配置，当前使用后端默认模型；可在「设置 → 单独配置API」中指定。'}
                    </p>
                  </div>
                  {/* 联网搜索开关 */}
                  {activeTool === 'llm' && (
                    <button
                      onClick={() => setWebSearch(!webSearch)}
                      className={`ml-4 px-4 py-2.5 rounded-xl border flex items-center gap-2 transition-colors ${
                        webSearch
                          ? 'border-[rgba(255,45,85,0.4)] bg-[rgba(255,45,85,0.14)] text-white'
                          : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                      }`}
                    >
                      <Globe className="w-4 h-4" />
                      <span className="text-[13px] font-medium">联网搜索</span>
                    </button>
                  )}
                </div>
              </div>

              {activeTool === 'video' && (
                <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-medium text-white/40">分辨率</span>
                    <select
                      value={videoResolution}
                      onChange={e => setVideoResolution(e.target.value)}
                      className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/75 outline-none focus:border-[rgba(255,45,85,0.5)]"
                    >
                      {VIDEO_RESOLUTIONS.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-medium text-white/40">长宽比</span>
                    <select
                      value={videoRatio}
                      onChange={e => setVideoRatio(e.target.value)}
                      className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/75 outline-none focus:border-[rgba(255,45,85,0.5)]"
                    >
                      {VIDEO_RATIOS.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-medium text-white/40">时长</span>
                    <select
                      value={videoDuration}
                      onChange={e => setVideoDuration(Number(e.target.value))}
                      className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[13px] text-white/75 outline-none focus:border-[rgba(255,45,85,0.5)]"
                    >
                      {VIDEO_DURATIONS.map(item => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {/* 图片上传（部分工具需要） */}
              {(activeTool === 'vlm' || activeTool === 'i2i' || activeTool === 'video') && (
                <ImageUploader
                  value={imageUrl}
                  onChange={setImageUrl}
                  required={activeTool === 'i2i'}
                  label={getImageLabel()}
                />
              )}

              {/* 提示词输入 */}
              <div className="mb-4">
                <label className="mb-2 block text-[11px] font-medium tracking-wide text-white/40">
                  {activeTool === 'llm' ? '对话内容' :
                   activeTool === 'vlm' ? '想了解图片的什么问题？' :
                   activeTool === 't2i' ? '图片描述（英文效果更好）' :
                   activeTool === 'i2i' ? '希望生成什么样的图片？' :
                   '视频描述（希望生成什么样的视频？）'}
                </label>
                <textarea
                  value={prompt}
                  onChange={e => setPrompt(e.target.value)}
                  placeholder={
                    activeTool === 'llm' ? '输入你想问的问题...' :
                    activeTool === 'vlm' ? '描述这张图片的内容...' :
                    'A cute cat sitting on a couch, realistic style'
                  }
                  rows={4}
                  className="w-full px-4 py-3 rounded-xl border border-white/10 bg-white/[0.04] text-[13px] text-white/80 placeholder:text-white/25 focus:border-[rgba(255,45,85,0.5)] outline-none resize-none"
                />
              </div>

              {/* 提交按钮 */}
              <button
                onClick={handleSubmit}
                disabled={loading || !canSubmit()}
                className={`w-full py-3 px-6 font-medium rounded-xl transition-colors flex items-center justify-center gap-2 ${
                  loading || !canSubmit()
                    ? 'cursor-not-allowed bg-white/[0.06] text-white/30'
                    : 'primary-cta'
                }`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>处理中...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-5 h-5" />
                    <span>生成</span>
                  </>
                )}
              </button>
            </div>

            {/* 结果展示 */}
            {(currentOutput || error) && (
              <div className="glass-soft rounded-[26px] border border-white/[0.08] p-4 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className={`text-[13px] font-medium ${error ? 'text-[#ff8080]' : 'text-[#8df0b7]'}`}>
                    {error ? '错误' : '结果'}
                  </h3>
                  <div className="flex items-center gap-3">
                    {!error && formatCost(lastCost) ? (
                      <span className="text-[11px] font-medium text-[#ffcf70]">
                        本次花费 {formatCost(lastCost)}
                      </span>
                    ) : null}
                    {!error && currentOutput && (
                      <button onClick={copyResult} className="p-2 rounded-lg hover:bg-white/[0.08] transition-colors" title="复制结果" aria-label="复制结果">
                        {copied ? <Check className="w-4 h-4 text-[#8df0b7]" /> : <Copy className="w-4 h-4 text-white/45" />}
                      </button>
                    )}
                  </div>
                </div>
                {error ? (
                  <p className="text-[13px] text-[#ff8080]">{error}</p>
                ) : (
                  <SandboxOutput output={currentOutput} />
                )}
              </div>
            )}
          <section className="mt-10">
            <div className="flex items-center gap-2 mb-4">
              <FolderOpen className="w-4 h-4 text-white/35" />
              <h2 className="text-[13px] font-medium text-white/60">{getToolName(activeTool)}历史记录</h2>
              <button
                onClick={() => setManageMode(value => !value)}
                className={`ml-auto text-[11px] px-2.5 h-8 rounded-lg border transition-colors ${
                  manageMode
                    ? 'border-[rgba(248,81,73,0.4)] bg-[rgba(248,81,73,0.14)] text-[#ff8080] hover:bg-[rgba(248,81,73,0.2)]'
                    : 'border-white/10 bg-white/[0.05] text-white/55 hover:bg-white/[0.09] hover:text-white'
                }`}
              >
                {manageMode ? '完成' : '管理'}
              </button>
            </div>
            {history.filter(record => record.tool === activeTool).length === 0 ? (
              <div className="h-32 rounded-xl border border-dashed border-white/[0.12] bg-white/[0.03] flex items-center justify-center text-[13px] text-white/35">
                暂无历史记录
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {history.filter(record => record.tool === activeTool).map(record => (
                  <div
                    key={record.id}
                    onClick={() => {
                      if (manageMode) return;
                      setSelectedRecord(record);
                      setPrompt(record.input.prompt || '');
                      setImageUrl(record.input.reference_image || record.input.images?.[0] || '');
                      setCurrentOutput(record.output || null);
                      setResult(record.output?.response || null);
                      setLastCost(record.cost || null);
                      setError(null);
                    }}
                    className={`rounded-xl border border-white/[0.08] bg-white/[0.035] p-4 transition-all hover:border-[rgba(255,45,85,0.3)] hover:bg-white/[0.06] ${manageMode ? '' : 'cursor-pointer'}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-white/75 truncate">
                          {record.input.prompt || record.input.reference_image || '(无提示词)'}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className="text-[10px] bg-white/[0.07] text-white/50 px-1.5 py-0.5 rounded">{record.model}</span>
                          <span className="text-[10px] text-white/35">{formatDate(record.created_at)}</span>
                          {formatCost(record.cost) ? (
                            <span className="text-[10px] bg-[rgba(255,184,0,0.12)] text-[#ffcf70] px-1.5 py-0.5 rounded">
                              花费 {formatCost(record.cost)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {manageMode && (
                        <button
                          onClick={event => {
                            event.stopPropagation();
                            deleteRecord(record.id);
                          }}
                          disabled={deleting === record.id}
                          className="w-8 h-8 rounded-lg text-[#ff8080] bg-[rgba(248,81,73,0.14)] hover:bg-[rgba(248,81,73,0.24)] flex items-center justify-center flex-shrink-0"
                        >
                          {deleting === record.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      </main>
    </div>
  );
}
