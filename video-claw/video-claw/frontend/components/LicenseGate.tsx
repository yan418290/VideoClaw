'use client';

import { useCallback, useEffect, useState } from 'react';

type LicenseState = {
  unlocked?: boolean;
  activated?: boolean;
  reason?: string;
  message?: string;
  hardware_fingerprint?: string;
  product_code?: string;
};

/**
 * 整体授权锁屏（与智剪/签单王一致的"前端锁屏"体验）：
 * - 定期查询 /api/license/status（该接口始终放行、只做本地校验，开销极小）；
 * - 未解锁时用全屏遮罩盖住整个应用，只能在遮罩里输入授权码激活；
 * - 激活成功或心跳恢复后遮罩自动消失，无需重启。
 */
export default function LicenseGate() {
  const [state, setState] = useState<LicenseState | null>(null);
  const [checked, setChecked] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean }>({ text: '', ok: false });

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/license/status', { cache: 'no-store' });
      const body = await res.json();
      setState((body && body.state) || null);
    } catch {
      // 后端暂不可达时不弹锁（未激活时业务接口本身也会 403 兜底）
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const activate = async () => {
    const value = code.trim();
    if (!value) {
      setMsg({ text: '请输入授权码', ok: false });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/license/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorization_code: value }),
      });
      const body = await res.json();
      setMsg({ text: body?.message || (body?.ok ? '激活成功' : '激活失败'), ok: !!body?.ok });
      if (body?.ok) {
        setState(body?.state || null);
        await refresh();
      }
    } catch (err) {
      setMsg({ text: `激活失败：${err}`, ok: false });
    } finally {
      setBusy(false);
    }
  };

  if (!checked || !state || state.unlocked !== false) return null;

  const fingerprint = state.hardware_fingerprint || '';

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md">
      <div className="w-[400px] rounded-3xl border border-white/10 bg-[#12141c]/95 p-8 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-256.png" alt="黑虎AI创作台" className="h-10 w-10 object-contain" />
          <div>
            <div className="text-[15px] font-semibold text-white">软件授权</div>
            <div className="text-[11px] text-white/40">整体授权 · 一码解锁全部功能</div>
          </div>
        </div>

        <p className="mt-4 text-[12px] leading-relaxed text-white/55">
          {state.message || '尚未激活，请输入授权码完成激活。'}
          <br />
          激活后自动绑定当前电脑（一机一码），运行期间需联网校验。
        </p>

        <label className="mt-5 block text-[11px] font-medium text-white/45">授权码</label>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') activate();
          }}
          spellCheck={false}
          autoComplete="off"
          placeholder="请输入授权码"
          className="mt-1.5 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2.5 text-[13px] tracking-wider text-white outline-none transition placeholder:text-white/25 focus:border-[#ff2d55]/60"
        />
        <button
          type="button"
          onClick={activate}
          disabled={busy}
          className="mt-3 w-full rounded-xl bg-[linear-gradient(120deg,#ff2d55,#ff8a3d)] py-2.5 text-[13px] font-semibold text-white shadow-[0_12px_30px_-14px_rgba(255,45,85,0.9)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? '正在激活…' : '激 活'}
        </button>

        <div className={`mt-3 min-h-[18px] text-[12px] leading-relaxed ${msg.ok ? 'text-emerald-400' : 'text-[#ff7d90]'}`}>
          {msg.text}
        </div>

        {fingerprint && (
          <div className="mt-4 border-t border-dashed border-white/10 pt-3 text-[10.5px] leading-relaxed text-white/30 [word-break:break-all]">
            本机指纹（换机/售后时提供给客服）：{fingerprint}
          </div>
        )}
      </div>
    </div>
  );
}
