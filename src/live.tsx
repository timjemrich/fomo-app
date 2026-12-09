// Sign-in and first-time profile screens. Shown only when the app is connected to the live backend.
import { useState } from 'react';
import * as api from './backend';

const msg = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Try again.';

export function SignIn() {
  const [email, setEmail] = useState(''); const [code, setCode] = useState(''); const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (fn: () => Promise<unknown>, after?: () => void) => { setBusy(true); setErr(''); try { await fn(); after?.(); } catch (e) { setErr(msg(e)); } setBusy(false); };
  return (
    <div className="welcome">
      <h1 className="serif" style={{ fontSize: 64, fontWeight: 600, letterSpacing: -2, lineHeight: 1 }}>fomo</h1>
      <p style={{ fontSize: 20, lineHeight: 1.4 }}>See where the night is.</p>
      {!sent ? (
        <form className="col" style={{ gap: 12, marginTop: 'auto' }} onSubmit={e => { e.preventDefault(); go(() => api.sendCode(email.trim()), () => setSent(true)); }}>
          <label htmlFor="email" className="h2">Your email</label>
          <input id="email" className="field" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
          <button className="btn" type="submit" disabled={busy || !/.+@.+\..+/.test(email.trim())}>{busy ? 'Sending…' : 'Send me a code'}</button>
          {err && <p role="alert" style={{ fontSize: 13, color: 'var(--danger)' }}>{err}</p>}
          <p className="muted" style={{ fontSize: 12, textAlign: 'center' }}>For ages 18 and over.</p>
        </form>
      ) : (
        <form className="col" style={{ gap: 12, marginTop: 'auto' }} onSubmit={e => { e.preventDefault(); go(() => api.verifyCode(email.trim(), code.trim())); }}>
          <label htmlFor="code" className="h2">Enter the code sent to {email.trim()}</label>
          <input id="code" className="field" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="123456" style={{ letterSpacing: 4, fontSize: 20 }} />
          <button className="btn" type="submit" disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Continue'}</button>
          <button className="btn ghost" type="button" onClick={() => { setSent(false); setCode(''); setErr(''); }}>Use a different email</button>
          {err && <p role="alert" style={{ fontSize: 13, color: 'var(--danger)' }}>{err}</p>}
        </form>
      )}
    </div>
  );
}

export function Onboard({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(''); const [handle, setHandle] = useState(''); const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const clean = handle.trim().toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 20);
  const submit = async () => {
    setBusy(true); setErr('');
    try { await api.createMe({ display_name: name.trim().slice(0, 40), handle: clean, confirmed_adult: true }); onDone(); }
    catch (e) { setErr(/duplicate|unique/i.test(msg(e)) ? 'That username is taken. Try another.' : msg(e)); }
    setBusy(false);
  };
  return (
    <div className="welcome" style={{ paddingTop: 'calc(90px + env(safe-area-inset-top))' }}>
      <h1 className="serif" style={{ fontSize: 34, fontWeight: 600, letterSpacing: -0.5 }}>Set up your profile</h1>
      <p className="muted" style={{ fontSize: 15, lineHeight: 1.5 }}>Only your friends see this unless you choose otherwise.</p>
      <form className="col" style={{ gap: 12, marginTop: 24 }} onSubmit={e => { e.preventDefault(); submit(); }}>
        <label htmlFor="oname" className="h2">Name</label>
        <input id="oname" className="field" value={name} onChange={e => setName(e.target.value)} autoComplete="given-name" />
        <label htmlFor="ohandle" className="h2">Username</label>
        <input id="ohandle" className="field" value={handle} onChange={e => setHandle(e.target.value)} autoCapitalize="none" autoComplete="off" />
        <span className="muted" style={{ fontSize: 12 }}>{clean.length >= 3 ? `Friends add you as @${clean}` : 'At least 3 letters or numbers'}</span>
        <label className="row" style={{ gap: 12, minHeight: 44, fontSize: 15 }}><input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} style={{ width: 22, height: 22 }} />I am 18 or older</label>
        <button className="btn" type="submit" disabled={busy || !name.trim() || clean.length < 3 || !adult}>{busy ? 'Saving…' : 'Continue'}</button>
        {err && <p role="alert" style={{ fontSize: 13, color: 'var(--danger)' }}>{err}</p>}
      </form>
    </div>
  );
}
