'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, PenLine, PlayCircle, RefreshCw, Save } from 'lucide-react';
import clsx from 'clsx';
import type { VibeSession } from '@/lib/vibeApi';
import { assetHref } from './vibeShared';

export function JsonEditor({
  artifact,
  disabled,
  onSave,
}: {
  artifact: any;
  disabled: boolean;
  onSave: (artifact: any) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const raw = useMemo(() => (artifact ? JSON.stringify(artifact, null, 2) : ''), [artifact]);

  useEffect(() => {
    if (!open) setDraft(raw);
  }, [raw, open]);

  if (!artifact) return null;

  const save = async () => {
    let parsed: any;
    try {
      parsed = JSON.parse(draft);
    } catch {
      setNotice('JSON 格式有误');
      return;
    }
    if (parsed && typeof parsed === 'object' && 'preview' in parsed) delete parsed.preview;
    setSaving(true);
    setNotice('');
    try {
      await onSave(parsed);
      setNotice('已保存');
    } catch (e: any) {
      setNotice(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-gray-200">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center gap-1 px-3 py-2 text-left text-[12px] font-medium text-gray-500 hover:text-gray-700"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        高级：直接编辑本步 JSON
      </button>
      {open && (
        <div className="border-t border-gray-100 p-3">
          <textarea
            value={draft}
            onChange={e => setDraft(e.target.value)}
            spellCheck={false}
            className="h-52 w-full resize-y rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-[11px] leading-5 text-gray-700 outline-none focus:border-blue-300"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={save}
              disabled={disabled || saving}
              className={clsx(
                'inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium',
                disabled || saving ? 'cursor-not-allowed bg-gray-100 text-gray-400' : 'bg-blue-500 text-white hover:bg-blue-600',
              )}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              保存
            </button>
            <button type="button" onClick={() => setDraft(raw)} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-500 hover:bg-gray-50">
              还原
            </button>
            {notice && <span className="text-[11px] text-gray-500">{notice}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function ScriptEditor({
  artifact,
  disabled,
  onSave,
}: {
  artifact: any;
  disabled: boolean;
  onSave: (artifact: any) => Promise<void>;
}) {
  const [beats, setBeats] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setBeats((artifact?.beats || []).map((item: any) => ({ ...item })));
  }, [artifact]);

  if (!artifact) return null;

  const update = (index: number, patch: Record<string, any>) => {
    setBeats(current => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const save = async () => {
    setSaving(true);
    setNotice('');
    try {
      await onSave({ ...artifact, beats });
      setNotice('口播稿已保存，可继续确认下一步');
    } catch (e: any) {
      setNotice(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const wordCount = beats.reduce((sum, item) => sum + String(item.narration || '').replace(/\s/g, '').length, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
        <span className="rounded-md bg-gray-100 px-2 py-1">{beats.length} 段</span>
        <span className="rounded-md bg-gray-100 px-2 py-1">{wordCount} 字</span>
        {artifact.delivery_note && <span className="text-gray-400">语气：{artifact.delivery_note}</span>}
      </div>
      {beats.map((beat, index) => (
        <div key={index} className="rounded-xl border border-gray-200 p-3">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-600">第 {beat.index || index + 1} 段</span>
            <span className="text-[12px] font-medium text-gray-700">{beat.role}</span>
            <div className="ml-auto flex items-center gap-1 text-[11px] text-gray-400">
              <input
                type="number"
                min={2}
                value={beat.seconds || 5}
                onChange={e => update(index, { seconds: Number(e.target.value) })}
                className="w-14 rounded-md border border-gray-200 px-1.5 py-0.5 text-right text-[11px] text-gray-600 outline-none focus:border-blue-300"
              />
              秒
            </div>
          </div>
          <textarea
            value={beat.narration || ''}
            onChange={e => update(index, { narration: e.target.value })}
            rows={3}
            className="w-full resize-y rounded-lg border border-gray-200 px-2.5 py-2 text-[12px] leading-5 text-gray-700 outline-none focus:border-blue-300"
          />
          <input
            value={beat.on_screen_text || ''}
            onChange={e => update(index, { on_screen_text: e.target.value })}
            placeholder="画面大字"
            className="mt-1.5 w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-[12px] text-gray-700 outline-none focus:border-blue-300"
          />
        </div>
      ))}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={disabled || saving}
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium',
            disabled || saving ? 'cursor-not-allowed bg-gray-100 text-gray-400' : 'bg-blue-500 text-white hover:bg-blue-600',
          )}
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          保存口播稿
        </button>
        {notice && <span className="text-[11px] text-gray-500">{notice}</span>}
      </div>
    </div>
  );
}

export function StepBody({
  step,
  session,
  disabled,
  onSave,
  onRegenerateShot,
}: {
  step: string;
  session: VibeSession;
  disabled: boolean;
  onSave: (artifact: any) => Promise<void>;
  onRegenerateShot: (index: string) => Promise<void>;
}) {
  const artifact = session.steps[step]?.artifact;
  const [shotIndex, setShotIndex] = useState('');
  if (!artifact) return <p className="text-[12px] text-gray-400">还没有生成产物。</p>;

  if (step === 'topic') {
    return (
      <div className="space-y-2 text-[13px] leading-6 text-gray-700">
        <div className="text-base font-semibold text-gray-900">{artifact.title}</div>
        {artifact.angle && <div><span className="text-gray-400">切入角度：</span>{artifact.angle}</div>}
        {artifact.hook && <div><span className="text-gray-400">开场钩子：</span>{artifact.hook}</div>}
        {artifact.audience && <div><span className="text-gray-400">目标观众：</span>{artifact.audience}</div>}
        {artifact.takeaway && <div><span className="text-gray-400">带走结论：</span>{artifact.takeaway}</div>}
        {artifact.search_intent && <div><span className="text-gray-400">搜索意图：</span>{artifact.search_intent}</div>}
        {Array.isArray(artifact.key_points) && artifact.key_points.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {artifact.key_points.map((point: string, index: number) => (
              <span key={index} className="rounded-md bg-blue-50 px-2 py-1 text-[11px] text-blue-600">{point}</span>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (step === 'plan') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2 text-[11px] text-gray-500">
          {[
            ['母版', artifact.template_name],
            ['时长', `${artifact.duration_name} · ${artifact.duration_seconds}s`],
            ['档位', artifact.tier_name],
            ['风格', artifact.style?.name],
            ['画幅', artifact.ratio],
            ['旁白', artifact.narration_mode === 'silent' ? '无旁白' : '有旁白'],
          ].map(([label, value]) => (
            <span key={String(label)} className="rounded-md bg-gray-100 px-2 py-1">
              {label}：{value || '-'}
            </span>
          ))}
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200">
          <table className="w-full text-left text-[12px]">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-3 py-2 font-medium">节拍</th>
                <th className="px-3 py-2 font-medium">作用</th>
                <th className="px-3 py-2 font-medium">时长</th>
              </tr>
            </thead>
            <tbody>
              {(artifact.beats || []).map((beat: any) => (
                <tr key={beat.index} className="border-t border-gray-100 text-gray-600">
                  <td className="px-3 py-1.5">{beat.index}</td>
                  <td className="px-3 py-1.5">{beat.role}</td>
                  <td className="px-3 py-1.5">{beat.seconds}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-xl bg-gray-50 p-3 text-[12px] text-gray-600">
          <div className="font-medium text-gray-700">调用量预估</div>
          <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-gray-500">
            <span>图片 {artifact.quote?.images} 张</span>
            <span>视频 {artifact.quote?.videos} 段</span>
            <span>配音约 {artifact.quote?.tts_chars} 字</span>
            <span>镜头 {artifact.total_shots} 个</span>
          </div>
          <p className="mt-1 text-[11px] text-gray-400">{artifact.quote?.note}</p>
        </div>
      </div>
    );
  }

  if (step === 'script') {
    return <ScriptEditor artifact={artifact} disabled={disabled} onSave={onSave} />;
  }

  if (step === 'storyboard') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500">
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.shots?.length || 0} 个镜头</span>
          <span className="rounded-md bg-gray-100 px-2 py-1">总时长 {artifact.total_duration}s</span>
          <Link
            href={`/pipelines/vibe/editor?session=${encodeURIComponent(session.session_id)}`}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-gray-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-gray-800"
          >
            <PenLine className="h-3.5 w-3.5" />
            打开分镜编辑器
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {(artifact.shots || []).map((shot: any) => (
            <div key={shot.index} className="rounded-xl border border-gray-200 p-2.5">
              <div className="flex items-center gap-2 text-[11px] text-gray-500">
                <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">#{shot.index}</span>
                <span>{shot.duration}s</span>
                <span className="ml-auto truncate text-gray-400">{shot.camera}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-gray-700">{shot.visual || '—'}</p>
              {shot.text_overlay && <p className="mt-1 truncate text-[11px] text-blue-500">字幕：{shot.text_overlay}</p>}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (step === 'voice') {
    if (artifact.skipped) return <p className="text-[12px] text-gray-400">无旁白版：已跳过配音。</p>;
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2 text-[11px] text-gray-500">
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.provider}</span>
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.voice}</span>
          <span className="rounded-md bg-gray-100 px-2 py-1">总时长 {artifact.total_seconds}s</span>
        </div>
        {(artifact.audios || []).map((audio: any) => (
          <div key={audio.index} className="rounded-xl border border-gray-200 p-2.5">
            <div className="flex items-center gap-2 text-[11px] text-gray-500">
              <span className="rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">第 {audio.index} 段</span>
              <span>{audio.seconds}s</span>
            </div>
            <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-gray-600">{audio.text}</p>
            <audio src={assetHref(audio.path)} controls className="mt-1.5 h-8 w-full" />
          </div>
        ))}
      </div>
    );
  }

  if (step === 'visuals') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-gray-100 px-2 py-1 text-[11px] text-gray-500">{artifact.count} 张图 · {artifact.tier_name}</span>
          <div className="ml-auto flex items-center gap-1.5">
            <input
              value={shotIndex}
              onChange={e => setShotIndex(e.target.value)}
              placeholder="镜头号"
              className="w-20 rounded-lg border border-gray-200 px-2 py-1.5 text-[12px] outline-none focus:border-blue-300"
            />
            <button
              type="button"
              disabled={disabled || !shotIndex.trim()}
              onClick={() => void onRegenerateShot(shotIndex.trim())}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-600 hover:border-blue-200 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重绘该拍
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {(artifact.images || []).map((item: any) => (
            <figure key={item.index} className="overflow-hidden rounded-xl border border-gray-200 bg-gray-50">
              <img src={assetHref(item.path)} alt={`镜头 ${item.index}`} className="h-32 w-full bg-white object-contain" />
              <figcaption className="truncate px-2 py-1 text-[11px] text-gray-500">#{item.index} · {item.visual || ''}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    );
  }

  if (step === 'video') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2 text-[11px] text-gray-500">
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.segment_count} 段</span>
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.duration}s</span>
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.has_audio ? '已混入旁白' : '无音轨'}</span>
          <span className="rounded-md bg-gray-100 px-2 py-1">{artifact.mode === 'i2v' ? '图生视频' : '静态推拉'}</span>
        </div>
        <video src={assetHref(artifact.final_video)} controls className="w-full rounded-xl bg-black" />
        <a
          href={assetHref(artifact.final_video)}
          download
          className="inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 hover:text-blue-700"
        >
          <PlayCircle className="h-4 w-4" />
          下载成片
        </a>
      </div>
    );
  }

  if (step === 'package') {
    return (
      <div className="space-y-2 text-[12px] leading-5 text-gray-600">
        <div>
          <span className="text-gray-400">标题：</span>
          <span className="font-medium text-gray-800">{artifact.title}</span>
        </div>
        {Array.isArray(artifact.titles) && artifact.titles.length > 1 && (
          <div className="rounded-lg bg-gray-50 p-2 text-[11px] text-gray-500">
            备选：{artifact.titles.slice(1).join(' / ')}
          </div>
        )}
        {artifact.cover_text && <div><span className="text-gray-400">封面大字：</span>{artifact.cover_text}</div>}
        {artifact.description && <div><span className="text-gray-400">简介：</span>{artifact.description}</div>}
        {Array.isArray(artifact.topics) && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {artifact.topics.map((topic: string) => (
              <span key={topic} className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] text-blue-600">#{topic}</span>
            ))}
          </div>
        )}
        {artifact.pinned_comment && <div><span className="text-gray-400">置顶评论：</span>{artifact.pinned_comment}</div>}
        {artifact.final_video && (
          <a
            href={assetHref(artifact.final_video)}
            download
            className="inline-flex items-center gap-1 pt-1 text-[12px] font-medium text-blue-600 hover:text-blue-700"
          >
            <PlayCircle className="h-4 w-4" />
            下载最终成片
          </a>
        )}
      </div>
    );
  }

  return null;
}
