'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/client';
export default function Login() {
  const r = useRouter(); const [f, setF] = useState({ email: '', password: '' }); const [e, setE] = useState(''); const [b, setB] = useState(false);
  const go = async (ev) => {
    ev.preventDefault(); setB(true); setE('');
    try { const j = await api('login', f); r.replace(j.user.role === 'admin' ? '/admin' : '/dashboard'); } catch (x) { setE(x.message); setB(false); }
  };
  return (
    <div className="login">
      <div className="art"><div className="orb" />
        <div className="brand" style={{ padding: 0, marginBottom: 40 }}><img className="logo" src="/logo.jpeg" alt="" />FutureGen Flow</div>
        <h1>Know who is working, on what, and for how long.</h1>
        <p>Start a task, the clock follows you. Step out for lunch, it pauses. Come back, it picks up where you left off.</p>
      </div>
      <div className="formwrap">
        <form onSubmit={go}>
          <h2 style={{ fontSize: 24, marginBottom: 6 }}>Sign in</h2>
          <p className="sub" style={{ marginBottom: 22 }}>Use the email and password your admin gave you.</p>
          <label>Email</label><input type="email" required value={f.email} onChange={(x) => setF({ ...f, email: x.target.value })} placeholder="kasun@futuregen.com" />
          <label>Password</label><input type="password" required value={f.password} onChange={(x) => setF({ ...f, password: x.target.value })} />
          {e && <div className="err">{e}</div>}
          <button className="btn" style={{ width: '100%' }} disabled={b}>{b ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    </div>
  );
}
