'use client';

import { ArrowRight, CheckCircle2, Clapperboard, Loader2, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import Link from 'next/link';
import { formatCost } from '@/lib/cost';
import type { VibeSession } from '@/lib/vibeApi';
import { STEP_META, STEP_ORDER, StatusPill, stepSupportsJson } from './vibeShared';
import { JsonEditor, StepBody } from './StepArtifacts';
type VibeWorkspaceProps = {
  session: VibeSession;
  activeStep: string;
  setActiveStep: (step: string) => void;
  busy: boolean;
  rerun: () => void;
  confirmNext: () => void;
  regenerateShot: (index: string) => Promise<void>;
  saveArtifact: (step: string, artifact: any) => Promise<void>;
  instruction: string;
  setInstruction: (value: string) => void;
  stopSession: () => void;
  resetSession: () => void;
};
export default function VibeWorkspace({ session, activeStep, setActiveStep, busy, rerun, confirmNext, regenerateShot, saveArtifact, instruction, setInstruction, stopSession, resetSession }: VibeWorkspaceProps) {
  const activeState = session.steps?.[activeStep];
  const activeIndex = STEP_ORDER.indexOf(activeStep);
  const nextStep = activeIndex >= 0 ? STEP_ORDER[activeIndex + 1] : undefined;
  const running = session.running || Object.values(session.steps || {}).some(step => step.status === 'running');
  const completedCount = Object.values(session.steps || {}).filter(step => step.status === 'completed').length;
  return (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[250px_1fr]">
          <aside className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="px-1 pb-2">
              <div className="flex items-center gap-2">
                <button type="button" onClick={resetSession} className="text-[12px] text-gray-400 hover:text-gray-600">
                  ← 返回
                </button>
                <span className="ml-auto text-[11px] text-gray-400">{completedCount}/8 步</span>
              </div>
              <div className="mt-1.5 line-clamp-2 text-[12px] font-medium text-gray-800">
                {session.steps?.topic?.artifact?.title || session.params?.idea}
              </div>
              <Link
                href={`/pipelines/vibe/editor?session=${encodeURIComponent(session.session_id)}`}
                className="mt-2 flex items-center justify-center gap-1 rounded-lg border border-gray-200 px-2 py-1.5 text-[11px] font-medium text-gray-600 hover:border-blue-200 hover:text-blue-600"
              >
                <Clapperboard className="h-3.5 w-3.5" />
                分镜编辑器
              </Link>
              {running && (
                <button
                  type="button"
                  onClick={stopSession}
                  className="mt-1.5 w-full rounded-lg border border-red-200 px-2 py-1.5 text-[11px] font-medium text-red-500 hover:bg-red-50"
                >
                  停止当前步骤
                </button>
              )}
            </div>
            <ol className="space-y-1">
              {STEP_ORDER.map((step, index) => {
                const state = session.steps?.[step];
                const meta = STEP_META[step];
                const Icon = meta.icon;
                const active = step === activeStep;
                const locked = index > 0 && session.steps?.[STEP_ORDER[index - 1]]?.status !== 'completed';
                return (
                  <li key={step}>
                    <button
                      type="button"
                      onClick={() => setActiveStep(step)}
                      className={clsx(
                        'flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left transition',
                        active ? 'bg-blue-50/70' : 'hover:bg-gray-50',
                      )}
                    >
                      <Icon className={clsx('mt-0.5 h-4 w-4', active ? 'text-blue-500' : 'text-gray-400')} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className={clsx('text-[12px] font-medium', active ? 'text-blue-700' : 'text-gray-700')}>{meta.label}</span>
                          {locked && <span className="text-[10px] text-gray-300">未解锁</span>}
                        </div>
                        <div className="mt-0.5">
                          <StatusPill status={state?.status || 'pending'} />
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          </aside>

          <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
                  {STEP_META[activeStep].label}
                  <StatusPill status={activeState?.status || 'pending'} />
                </h2>
                <p className="mt-0.5 text-[12px] text-gray-500">{STEP_META[activeStep].desc}</p>
              </div>
              {activeState?.cost && formatCost(activeState.cost) && (
                <span className="ml-auto rounded-md bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-600">
                  花费 {formatCost(activeState.cost)}
                </span>
              )}
            </div>

            {activeState?.error && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-600">
                {activeState.error}
              </div>
            )}
            {!!activeState?.warnings?.length && (
              <div className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
                {activeState.warnings.map((warning, index) => (
                  <div key={index}>· {warning}</div>
                ))}
              </div>
            )}

            <div className="mt-4">
              {activeState?.status === 'running' ? (
                <div className="flex items-center gap-2 rounded-xl border border-blue-100 bg-blue-50/50 px-4 py-6 text-[12px] text-blue-600">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  正在生成「{STEP_META[activeStep].label}」，完成后需要你确认才会继续。
                </div>
              ) : (
                <StepBody
                  step={activeStep}
                  session={session}
                  disabled={busy || running}
                  onSave={artifact => saveArtifact(activeStep, artifact)}
                  onRegenerateShot={regenerateShot}
                />
              )}
            </div>

            {activeState?.status === 'completed' && stepSupportsJson(activeStep) && (
              <JsonEditor
                artifact={activeState.artifact}
                disabled={busy || running}
                onSave={artifact => saveArtifact(activeStep, artifact)}
              />
            )}

            <div className="mt-5 border-t border-gray-100 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={instruction}
                  onChange={e => setInstruction(e.target.value)}
                  placeholder="补充要求：例如更口语、加一个类比、缩短到 45 秒…"
                  className="min-w-[220px] flex-1 rounded-xl border border-gray-200 px-3 py-2 text-[12px] text-gray-700 outline-none focus:border-blue-300"
                />
                <button
                  type="button"
                  onClick={rerun}
                  disabled={busy || running}
                  className={clsx(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-medium',
                    busy || running
                      ? 'cursor-not-allowed border-gray-200 text-gray-300'
                      : 'border-gray-200 text-gray-600 hover:border-blue-200 hover:text-blue-600',
                  )}
                >
                  <RefreshCw className={clsx('h-3.5 w-3.5', busy && 'animate-spin')} />
                  {activeState?.status === 'pending' ? '生成此步' : '重新生成本步'}
                </button>
                {nextStep && activeState?.status === 'completed' && (
                  <button
                    type="button"
                    onClick={confirmNext}
                    disabled={busy || running}
                    className={clsx(
                      'primary-cta inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12px] font-semibold transition-colors',
                      busy || running ? 'cursor-not-allowed opacity-40' : '',
                    )}
                  >
                    确认，生成「{STEP_META[nextStep].label}」
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
                {!nextStep && activeState?.status === 'completed' && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-[12px] font-medium text-emerald-600">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    发布包已完成
                  </span>
                )}
              </div>
              <p className="mt-2 text-[11px] text-gray-400">
                每一步都需要你确认后才会继续；修改口播稿或分镜后，可重新生成后续步骤。
              </p>
            </div>
          </section>
        </div>
  );
}
