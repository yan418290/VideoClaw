'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  ArrowLeft,
  CheckCircle2,
  Clapperboard,
  FileText,
  Image as ImageIcon,
  Loader2,
  Save,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { fetchVibeSession, patchVibeStepArtifact, type VibeSession } from '@/lib/vibeApi';

function assetHref(path?: string) {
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

type Tab = 'storyboard' | 'script';

export default function VibeStoryboardEditor({ sessionId }: { sessionId?: string }) {
  const [session, setSession] = useState<VibeSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<Tab>('storyboard');

  const [shots, setShots] = useState<any[]>([]);
  const [beats, setBeats] = useState<any[]>([]);
  const [selected, setSelected] = useState(0);
  const [dirtyShots, setDirtyShots] = useState(false);
  const [dirtyBeats, setDirtyBeats] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setNotice('');
    try {
      const data = await fetchVibeSession(id);
      setSession(data);
      setShots((data.steps?.storyboard?.artifact?.shots || []).map((shot: any) => ({ ...shot })));
      setBeats((data.steps?.script?.artifact?.beats || []).map((beat: any) => ({ ...beat })));
      setSelected(0);
      setDirtyShots(false);
      setDirtyBeats(false);
    } catch (e: any) {
      setNotice(e?.message || '加载会话失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sessionId) void load(sessionId);
    else setLoading(false);
  }, [sessionId, load]);

  const imageMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of session?.steps?.visuals?.artifact?.images || []) {
      map[String(item.index)] = item.path;
    }
    return map;
  }, [session]);

  const styleImage = session?.params?.style_key ? `/vibe/styles/${session.params.style_key}.jpg` : '';
  const ratio = session?.params?.ratio === '9:16' ? '9:16' : '16:9';
  const currentShot = shots[selected];

  const updateShot = (index: number, patch: Record<string, any>) => {
    setShots(current => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setDirtyShots(true);
  };

  const updateBeat = (index: number, patch: Record<string, any>) => {
    setBeats(current => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setDirtyBeats(true);
  };

  const saveStoryboard = async () => {
    if (!sessionId || !session) return;
    setSaving(true);
    setNotice('');
    try {
      const base = { ...(session.steps?.storyboard?.artifact || {}) };
      delete base.preview;
      const updated = await patchVibeStepArtifact(sessionId, 'storyboard', { ...base, shots });
      setSession(updated);
      setShots((updated.steps?.storyboard?.artifact?.shots || []).map((shot: any) => ({ ...shot })));
      setDirtyShots(false);
      setNotice('分镜已保存');
    } catch (e: any) {
      setNotice(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const saveScript = async () => {
    if (!sessionId || !session) return;
    setSaving(true);
    setNotice('');
    try {
      const base = { ...(session.steps?.script?.artifact || {}) };
      delete base.preview;
      const updated = await patchVibeStepArtifact(sessionId, 'script', { ...base, beats });
      setSession(updated);
      setBeats((updated.steps?.script?.artifact?.beats || []).map((beat: any) => ({ ...beat })));
      setDirtyBeats(false);
      setNotice('口播稿已保存');
    } catch (e: any) {
      setNotice(e?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const totalDuration = shots.reduce((sum, shot) => sum + (Number(shot.duration) || 0), 0);
  const visualsDone = session?.steps?.visuals?.status === 'completed';

  if (loading) {
    return (
      <div className="mx-auto flex w-full max-w-6xl items-center gap-2 px-6 py-16 text-[13px] text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        正在加载分镜…
      </div>
    );
  }

  if (!sessionId || !session) {
    return (
      <div className="mx-auto w-full max-w-6xl px-6 pb-16 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/pipelines/vibe" className="inline-flex items-center gap-1 text-[12px] font-medium text-gray-500 hover:text-gray-700">
            <ArrowLeft className="h-3.5 w-3.5" />
            返回创作工作区
          </Link>
        </div>
        <div className="mt-3">
          <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">
            <Clapperboard className="h-5 w-5 text-blue-500" />
            分镜编辑器
          </h1>
        </div>
        <div className="mt-4 rounded-2xl border border-dashed border-gray-200 bg-white p-10 text-center">
          <Clapperboard className="mx-auto h-6 w-6 text-gray-300" />
          <p className="mt-2 text-[13px] text-gray-500">{notice || '没有找到对应的创作会话'}</p>
          <Link href="/pipelines/vibe" className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 hover:text-blue-700">
            <ArrowLeft className="h-3.5 w-3.5" />
            返回创作工作区
          </Link>
        </div>
      </div>
    );
  }

  const hasStoryboard = shots.length > 0;
  const workspaceHref = `/pipelines/vibe?session=${encodeURIComponent(session.session_id)}`;

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-16 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={workspaceHref} className="inline-flex items-center gap-1 text-[12px] font-medium text-gray-500 hover:text-gray-700">
          <ArrowLeft className="h-3.5 w-3.5" />
          返回创作工作区
        </Link>
        <div className="ml-auto flex items-center gap-2">
          {notice && (
            <span className={clsx('inline-flex items-center gap-1 text-[12px]', /失败|错误/.test(notice) ? 'text-red-500' : 'text-emerald-600')}>
              {/失败|错误/.test(notice) ? <TriangleAlert className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {notice}
            </span>
          )}
          {(dirtyShots || dirtyBeats) && <span className="rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-600">有未保存修改</span>}
        </div>
      </div>

      <div className="mt-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">
          <Clapperboard className="h-5 w-5 text-blue-500" />
          分镜编辑器
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          {session.steps?.topic?.artifact?.title || session.params?.idea}
          <span className="ml-2 text-[12px] text-gray-400">
            {shots.length} 拍 · 总时长 {totalDuration}s · {ratio}
          </span>
        </p>
      </div>

      <div className="mt-4 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setTab('storyboard')}
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium',
            tab === 'storyboard' ? 'border-blue-200 bg-blue-50 text-blue-600' : 'border-gray-200 text-gray-500 hover:border-gray-300',
          )}
        >
          <Clapperboard className="h-3.5 w-3.5" />
          分镜脚本
        </button>
        <button
          type="button"
          onClick={() => setTab('script')}
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium',
            tab === 'script' ? 'border-blue-200 bg-blue-50 text-blue-600' : 'border-gray-200 text-gray-500 hover:border-gray-300',
          )}
        >
          <FileText className="h-3.5 w-3.5" />
          口播稿
        </button>
      </div>

      {tab === 'script' ? (
        <section className="mt-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          {beats.length === 0 ? (
            <EmptySection
              text="还没有口播稿，请先在创作工作区生成「口播稿」步骤。"
              href={workspaceHref}
            />
          ) : (
            <div className="space-y-3">
              {beats.map((beat, index) => (
                <div key={index} className="rounded-xl border border-gray-200 p-3">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-600">第 {beat.index || index + 1} 段</span>
                    <input
                      value={beat.role || ''}
                      onChange={e => updateBeat(index, { role: e.target.value })}
                      placeholder="节拍名"
                      className="w-32 rounded-md border border-gray-200 px-2 py-0.5 text-[11px] text-gray-600 outline-none focus:border-blue-300"
                    />
                    <div className="ml-auto flex items-center gap-1 text-[11px] text-gray-400">
                      <input
                        type="number"
                        min={2}
                        value={beat.seconds || 5}
                        onChange={e => updateBeat(index, { seconds: Number(e.target.value) })}
                        className="w-14 rounded-md border border-gray-200 px-1.5 py-0.5 text-right text-[11px] text-gray-600 outline-none focus:border-blue-300"
                      />
                      秒
                    </div>
                  </div>
                  <textarea
                    value={beat.narration || ''}
                    onChange={e => updateBeat(index, { narration: e.target.value })}
                    rows={3}
                    placeholder="这一段的口播"
                    className="w-full resize-y rounded-lg border border-gray-200 px-2.5 py-2 text-[12px] leading-5 text-gray-700 outline-none focus:border-blue-300"
                  />
                  <input
                    value={beat.on_screen_text || ''}
                    onChange={e => updateBeat(index, { on_screen_text: e.target.value })}
                    placeholder="画面大字"
                    className="mt-1.5 w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-[12px] text-gray-700 outline-none focus:border-blue-300"
                  />
                </div>
              ))}
              <SaveBar
                saving={saving}
                dirty={dirtyBeats}
                onSave={saveScript}
                hint={`共 ${beats.reduce((sum, item) => sum + String(item.narration || '').replace(/\s/g, '').length, 0)} 字`}
              />
            </div>
          )}
        </section>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[1fr_360px]">
          <section className="space-y-2">
            {!hasStoryboard ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
                <EmptySection text="还没有分镜，请先在创作工作区生成「分镜脚本」步骤。" href={workspaceHref} />
              </div>
            ) : (
              shots.map((shot, index) => (
                <div
                  key={index}
                  onClick={() => setSelected(index)}
                  className={clsx(
                    'cursor-pointer rounded-xl border bg-white p-3 shadow-sm transition',
                    selected === index ? 'border-blue-300 ring-1 ring-blue-200' : 'border-gray-200 hover:border-blue-200',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600">#{shot.index || index + 1}</span>
                    <span className="text-[11px] text-gray-500">节拍 {shot.beat_index ?? '-'}</span>
                    <div className="ml-auto flex items-center gap-1 text-[11px] text-gray-400">
                      <input
                        type="number"
                        min={2}
                        value={shot.duration || 4}
                        onClick={e => e.stopPropagation()}
                        onChange={e => updateShot(index, { duration: Number(e.target.value) })}
                        className="w-14 rounded-md border border-gray-200 px-1.5 py-0.5 text-right text-[11px] text-gray-600 outline-none focus:border-blue-300"
                      />
                      秒
                    </div>
                  </div>

                  <div className="mt-2 flex gap-2">
                    <div className="h-16 w-24 flex-shrink-0 overflow-hidden rounded-lg bg-gray-100">
                      {(imageMap[String(shot.index || index + 1)] || styleImage) ? (
                        <img
                          src={assetHref(imageMap[String(shot.index || index + 1)] || styleImage)}
                          alt={`镜头 ${shot.index || index + 1}`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-gray-300">
                          <ImageIcon className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <textarea
                        value={shot.visual || ''}
                        onClick={e => e.stopPropagation()}
                        onChange={e => updateShot(index, { visual: e.target.value })}
                        rows={2}
                        placeholder="画面主体 + 构图 + 关键道具"
                        className="w-full resize-y rounded-lg border border-gray-200 px-2 py-1.5 text-[12px] leading-5 text-gray-700 outline-none focus:border-blue-300"
                      />
                      <div className="mt-1.5 flex gap-1.5">
                        <input
                          value={shot.camera || ''}
                          onClick={e => e.stopPropagation()}
                          onChange={e => updateShot(index, { camera: e.target.value })}
                          placeholder="运镜"
                          className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-[11px] text-gray-600 outline-none focus:border-blue-300"
                        />
                        <input
                          value={shot.text_overlay || ''}
                          onClick={e => e.stopPropagation()}
                          onChange={e => updateShot(index, { text_overlay: e.target.value })}
                          placeholder="画面文字"
                          className="flex-1 rounded-lg border border-gray-200 px-2 py-1 text-[11px] text-blue-500 outline-none focus:border-blue-300"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
            {hasStoryboard && (
              <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
                <SaveBar saving={saving} dirty={dirtyShots} onSave={saveStoryboard} hint={`${shots.length} 拍 · ${totalDuration}s`} />
              </div>
            )}
          </section>

          <aside className="lg:sticky lg:top-20 lg:self-start">
            <div className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-gray-700">
                <Sparkles className="h-3.5 w-3.5 text-blue-500" />
                实时预览
              </div>
              {currentShot ? (
                <>
                  <div
                    className={clsx(
                      'relative mt-2 overflow-hidden rounded-xl bg-gray-900',
                      ratio === '9:16' ? 'aspect-[9/16] max-h-[420px]' : 'aspect-video',
                    )}
                  >
                    {(imageMap[String(currentShot.index || selected + 1)] || styleImage) && (
                      <img
                        src={assetHref(imageMap[String(currentShot.index || selected + 1)] || styleImage)}
                        alt="镜头预览"
                        className="absolute inset-0 h-full w-full object-cover opacity-90"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/20" />
                    {currentShot.text_overlay && (
                      <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 text-center text-lg font-bold leading-tight text-white drop-shadow">
                        {currentShot.text_overlay}
                      </div>
                    )}
                    <div className="absolute inset-x-3 bottom-2 text-[11px] leading-4 text-white/85">
                      {currentShot.narration || ''}
                    </div>
                    <span className="absolute left-2 top-2 rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-white/80">
                      #{currentShot.index || selected + 1} · {currentShot.duration || 4}s
                    </span>
                  </div>
                  <div className="mt-2 space-y-1 text-[11px] text-gray-500">
                    {currentShot.camera && <div>运镜：{currentShot.camera}</div>}
                    {!imageMap[String(currentShot.index || selected + 1)] && <div className="text-gray-400">画面尚未生成，暂用风格示例图预览。</div>}
                  </div>
                  <label className="mt-2 block">
                    <span className="text-[10px] text-gray-400">生图提示词</span>
                    <textarea
                      value={currentShot.image_prompt || ''}
                      onChange={e => updateShot(selected, { image_prompt: e.target.value })}
                      rows={3}
                      className="mt-1 w-full resize-y rounded-lg border border-gray-200 px-2 py-1.5 font-mono text-[10px] leading-4 text-gray-600 outline-none focus:border-blue-300"
                    />
                  </label>
                  {visualsDone && (
                    <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] leading-4 text-amber-600">
                      修改分镜后，请在创作工作区重新生成「画面资产」与「成片合成」。
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-2 text-[12px] text-gray-400">选择左侧任意一拍查看预览。</p>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function SaveBar({
  saving,
  dirty,
  onSave,
  hint,
}: {
  saving: boolean;
  dirty: boolean;
  onSave: () => void | Promise<void>;
  hint?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onSave}
        disabled={saving || !dirty}
        className={clsx(
          'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium',
          saving || !dirty ? 'cursor-not-allowed bg-gray-100 text-gray-400' : 'bg-blue-500 text-white hover:bg-blue-600',
        )}
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
        保存修改
      </button>
      {hint && <span className="text-[11px] text-gray-400">{hint}</span>}
    </div>
  );
}

function EmptySection({ text, href }: { text: string; href: string }) {
  return (
    <div className="py-6 text-center">
      <p className="text-[12px] text-gray-400">{text}</p>
      <Link href={href} className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 hover:text-blue-700">
        <ArrowLeft className="h-3.5 w-3.5" />
        返回创作工作区
      </Link>
    </div>
  );
}