'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, Icon, KindIcon, ThemeToggle } from '@/lib/client';
import { LIMITS } from '@/lib/validation';
export default function Login() {
  const r = useRouter(); const [f, setF] = useState({ email: '', password: '' }); const [e, setE] = useState(''); const [b, setB] = useState(false); const [show, setShow] = useState(false);
  const [t, setT] = useState({}); // fields the user has left, so errors don't show while first typing
  const EMAIL_MAX = LIMITS.email, PASS_MAX = LIMITS.passwordMax; // enforced, but not shown on screen
  const errs = {
    email: !f.email.trim() ? 'Email is required' : f.email.length > EMAIL_MAX ? `Email must be ${EMAIL_MAX} characters or less` : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim()) ? 'Enter a valid email address' : '',
    password: !f.password ? 'Password is required' : f.password.length > PASS_MAX ? `Password must be ${PASS_MAX} characters or less` : '',
  };
  const go = async (ev) => {
    ev.preventDefault(); setT({ email: true, password: true });
    if (errs.email || errs.password) return;
    setB(true); setE('');
    try { const j = await api('login', f); r.replace(j.user.role === 'admin' ? '/admin' : '/dashboard'); } catch (x) { setE(x.message); setB(false); }
  };
  return (
    <div className="login">
      <ThemeToggle className="ico big login-theme" />
      <div className="art"><div className="orb" />
        <div className="brand"><img className="logo" src="/logo.jpeg" alt="" /><span>FutureGen Flow</span></div>
        <h1>Know who is working, on what, <em>and for how long.</em></h1>
        <p>Start a task, the clock follows you. Step out for lunch, it pauses. Come back, it picks up where you left off.</p>
        <div className="feats">
          <span><Icon n="zap" size={14} />Live timers</span>
          <span><Icon n="moon" size={14} />Idle detection</span>
          <span><Icon n="board" size={14} />Kanban board</span>
          <span><Icon n="chart" size={14} />Team insights</span>
        </div>
        <div className="float f1" aria-hidden="true"><KindIcon k="task" /><div><small>Current session</small><b>02:14:36</b></div></div>
        <div className="float f2" aria-hidden="true"><KindIcon k="team" /><div><small>Team online</small><b>8 / 10</b></div></div>
        <div className="float f3" aria-hidden="true"><KindIcon k="meeting" /><div><small>Stand-up</small><b>in 5 min</b></div></div>
      </div>
      <div className="formwrap">
        <form onSubmit={go}>
          <h2>Welcome back</h2>
          <p className="sub" style={{ marginBottom: 24 }}>Sign in with the email and password your admin gave you.</p>
          <label htmlFor="email">Email</label>
          <div className="field">
            <div className="inwrap"><Icon n="mail" size={16} /><input id="email" type="text" inputMode="email" autoComplete="email" maxLength={EMAIL_MAX} className={t.email && errs.email ? 'invalid' : ''} aria-invalid={!!(t.email && errs.email)} value={f.email} onChange={(x) => setF({ ...f, email: x.target.value })} onBlur={() => setT({ ...t, email: true })} placeholder="you@company.com" /></div>
            <div className="field-foot">{t.email && errs.email && <span className="field-error">{errs.email}</span>}</div>
          </div>
          <label htmlFor="password">Password</label>
          <div className="field">
            <div className="inwrap"><Icon n="lock" size={16} /><input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" maxLength={PASS_MAX} className={t.password && errs.password ? 'invalid' : ''} aria-invalid={!!(t.password && errs.password)} value={f.password} onChange={(x) => setF({ ...f, password: x.target.value })} onBlur={() => setT({ ...t, password: true })} placeholder="••••••••" style={{ paddingRight: 44 }} />
              <button type="button" className="ico" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}><Icon n={show ? 'eyeoff' : 'eye'} size={16} /></button></div>
            <div className="field-foot">{t.password && errs.password && <span className="field-error">{errs.password}</span>}</div>
          </div>
          {e && <div className="err" key={e + b}>{e}</div>}
          <button className="btn" disabled={b}>{b ? 'Signing in…' : <>Sign in <Icon n="play" size={11} /></>}</button>
          <div className="secure"><Icon n="shield" size={13} />Encrypted session · auto sign-out after 7 days</div>
        </form>
      </div>
    </div>
  );
}
