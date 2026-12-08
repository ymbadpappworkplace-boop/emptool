'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';

export async function api(path, body) {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
export function useApp(role) {
  const router = useRouter(); const [s, setS] = useState(null); const [toasts, setToasts] = useState([]); const seen = useRef(null);
  const push = (t) => { const id = Math.random(); setToasts((x) => [...x.slice(-3), { id, ...t }]); setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 5500); };
  const flash = (msg, bad) => push({ title: msg, kind: bad ? 'error' : 'ok' });
  const refresh = useCallback(async () => {
    try {
      const j = await api('state');
      if (j.me.role !== role) return router.replace(j.me.role === 'admin' ? '/admin' : '/dashboard');
      if (seen.current === null) seen.current = new Set(j.notifs.map((n) => n.id));
      j.notifs.filter((n) => !seen.current.has(n.id)).forEach((n) => {
        seen.current.add(n.id); push(n);
        try { if (document.hidden && Notification.permission === 'granted') new Notification(n.title, { body: n.body }); } catch {}
      });
      setS({ ...j, skew: j.now - Date.now() });
    } catch { router.replace('/'); }
  }, [role, router]);
  useEffect(() => { refresh(); const i = setInterval(refresh, 8000); return () => clearInterval(i); }, [refresh]);
  const act = async (path, body, ok) => {
    try { await api(path, body || {}); await refresh(); if (ok) flash(ok); return true; }
    catch (e) { flash(e.message, true); return false; }
  };
  const logout = async () => { await api('logout', {}); router.replace('/'); };
  return { s, act, toasts, logout, flash };
}
// Tracks mouse / keyboard / touch activity on this page; auto-pauses after 10 idle minutes with no break
export function useIdle(active, act, minutes = 10) {
  const last = useRef(Date.now()), fired = useRef(false);
  useEffect(() => {
    const bump = () => { last.current = Date.now(); fired.current = false; };
    const ev = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'];
    ev.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const i = setInterval(() => {
      if (active && !fired.current && Date.now() - last.current >= minutes * 60000) { fired.current = true; act('task/idle', { since: last.current }); }
    }, 10000);
    return () => { ev.forEach((e) => window.removeEventListener(e, bump)); clearInterval(i); };
  }, [active, act, minutes]);
}
export function useTick(ms = 1000) { const [, set] = useState(0); useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]); }

export const clock = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, '0')).join(':'); };
export const hm = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`; };
export const hrs = (ms) => (ms / 3600000).toFixed(1);
export const dayStart = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const dateStr = (ts) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
export const ymd = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const isOnline = (u, now) => u.lastSeen && now - u.lastSeen < 30000;
const ov = (s, e, a, b) => Math.max(0, Math.min(e, b) - Math.max(s, a));
export function workedMs(tasks, now, a = 0, b = Infinity) {
  return tasks.reduce((sum, t) => sum + t.sessions.reduce((x, s) => x + ov(s.s, s.e || now, a, b), 0), 0);
}
export const breakMs = (breaks, now, a = 0, b = Infinity) => breaks.reduce((x, k) => x + ov(k.s, k.e || now, a, b), 0);

export function Dot({ on }) { return <span className={'dot ' + (on ? 'on' : '')} title={on ? 'Online' : 'Offline'} />; }
export function Avatar({ name, avatar, on, size = 40 }) {
  const label = name || '?';
  const hue = [...label].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  if (avatar) {
    return <span className="avatar" title={label} style={{ width: size, height: size, backgroundImage: `url(${avatar})` }}>{on !== undefined && <i className={'bubble ' + (on ? 'on' : '')} />}</span>;
  }
  return <span className="avatar" title={label} style={{ width: size, height: size, background: `linear-gradient(135deg,hsl(${hue} 70% 55%),hsl(${(hue + 50) % 360} 70% 40%))`, fontSize: size / 2.6 }}>{label.slice(0, 2).toUpperCase()}{on !== undefined && <i className={'bubble ' + (on ? 'on' : '')} />}</span>;
}

// Read an image file, crop/scale it to a small square-ish avatar and return a data URL.
export function fileToAvatar(file, max = 256) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('Choose an image file'));
    if (file.type === 'image/svg+xml') return reject(new Error('SVG images are not supported'));
    if (file.size > 8 * 1024 * 1024) return reject(new Error('Image must be smaller than 8 MB'));
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(max / img.width, max / img.height, 1);
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#141a38'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/webp', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Could not read that image')); };
    img.src = objectUrl;
  });
}

export function ProfileEditor({ user, act, self = false, onDone }) {
  const [name, setName] = useState(user.name || '');
  const [email, setEmail] = useState(user.email || '');
  const [password, setPassword] = useState('');
  const [avatar, setAvatar] = useState(user.avatar || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const lockedName = self && user.role !== 'admin';
  useEffect(() => {
    setName(user.name || ''); setEmail(user.email || ''); setPassword('');
    setAvatar(user.avatar || ''); setErr('');
  }, [user.id, user.name, user.email, user.avatar]);
  const pick = async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    try { setAvatar(await fileToAvatar(file)); setErr(''); }
    catch (x) { setErr(x.message); }
  };
  const save = async () => {
    setErr(''); setBusy(true);
    const body = lockedName ? { avatar } : self ? { name, avatar } : { id: user.id, name, email, avatar, ...(password ? { password } : {}) };
    const ok = await act(self ? 'profile/update' : 'employee/update', body, lockedName ? 'Photo saved' : self ? 'Profile saved' : 'Employee updated');
    setBusy(false);
    if (ok) { setPassword(''); onDone && onDone(); }
  };
  return (
    <div>
      <div className="row" style={{ gap: 16, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
        <Avatar name={name || user.name} avatar={avatar} size={72} />
        <div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}><Icon n="dl" size={13} /> Upload photo</button>
            {avatar && <button type="button" className="btn ghost sm" onClick={() => setAvatar('')}>Remove photo</button>}
          </div>
          <p className="sub" style={{ margin: '7px 0 0', fontSize: 11.5 }}>PNG, JPG, WEBP or GIF · resized to 256px</p>
        </div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pick} />
      </div>
      {lockedName ? (
        <div style={{ marginBottom: 14 }}>
          <label>Full name</label>
          <div className="sub" style={{ margin: 0 }}>{user.name}</div>
          <p className="sub" style={{ margin: '6px 0 0', fontSize: 11.5 }}>Your admin manages your name.</p>
        </div>
      ) : (
        <div className={self ? '' : 'grid g2'} style={{ gap: 12 }}>
          <div><label>Full name</label><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></div>
          {!self && <div><label>Email</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>}
        </div>
      )}
      {!self && <><label>New password (optional)</label><input type="password" value={password} placeholder="Leave blank to keep the current password" onChange={(e) => setPassword(e.target.value)} /></>}
      {err && <div className="err">{err}</div>}
      <button className="btn" disabled={busy || (!lockedName && !name.trim())} onClick={save}>{busy ? 'Saving…' : lockedName ? 'Save photo' : self ? 'Save profile' : 'Save employee'}</button>
    </div>
  );
}

// Day strip 7:00-21:00 showing work/break/lunch segments
export function DayBar({ tasks, breaks, now, day }) {
  const a = dayStart(day) + 7 * 36e5, b = a + 14 * 36e5, pos = (t) => ((Math.min(Math.max(t, a), b) - a) / (b - a)) * 100;
  const seg = (s, e, cls, label) => ov(s, e, a, b) > 0 && <div key={cls + s} className={'seg ' + cls} title={label} style={{ left: pos(s) + '%', width: Math.max(0.6, pos(e) - pos(s)) + '%' }} />;
  return (
    <div>
      <div className="daybar">
        {tasks.flatMap((t) => t.sessions.map((s) => seg(s.s, s.e || now, 'work', `${t.title} ${time(s.s)}–${s.e ? time(s.e) : 'now'}`)))}
        {breaks.map((k) => seg(k.s, k.e || now, k.type, `${k.type} ${time(k.s)}–${k.e ? time(k.e) : 'now'}`))}
      </div>
      <div className="ticks">{[7, 9, 11, 13, 15, 17, 19, 21].map((h) => <span key={h}>{h > 12 ? h - 12 + 'pm' : h + 'am'}</span>)}</div>
      <div className="legend"><i className="work" />Working<i className="break" />Break<i className="lunch" />Lunch<i className="idle" />Idle (auto-paused)</div>
    </div>
  );
}
export function events(tasks, breaks, a, b) {
  const ev = [];
  tasks.forEach((t) => t.sessions.forEach((s) => ov(s.s, s.e || b, a, b) > 0 && ev.push({ at: s.s, e: s.e, kind: 'work', title: t.title })));
  breaks.forEach((k) => ov(k.s, k.e || b, a, b) > 0 && ev.push({ at: k.s, e: k.e, kind: k.type, title: k.type === 'lunch' ? 'Lunch' : k.type === 'idle' ? 'Idle — no activity' : 'Short break' }));
  return ev.sort((x, y) => x.at - y.at);
}

export const ago = (ts, now) => { const m = Math.floor((now - ts) / 60000); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.floor(m / 60) + 'h ago' : dateStr(ts); };
export const dt = (ts) => new Date(ts).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const localInput = (ts) => { const d = new Date(ts - new Date().getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 16); };

const P = { home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z', tasks: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11', clock: 'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z', file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8', calendar: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 2v4M8 2v4M3 10h18', users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8', bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0', mega: 'M3 11v2a1 1 0 0 0 1 1h3l8 5V5L7 10H4a1 1 0 0 0-1 1zM19 8a5 5 0 0 1 0 8', video: 'M23 7l-7 5 7 5zM1 5h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H1z', alarm: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2 2M5 3L2 6M22 6l-3-3', chart: 'M18 20V10M12 20V4M6 20v-6', logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', plus: 'M12 5v14M5 12h14', check: 'M20 6L9 17l-5-5', coffee: 'M18 8h1a4 4 0 0 1 0 8h-1M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4zM6 1v3M10 1v3M14 1v3', play: 'M5 3l14 9-14 9z', x: 'M18 6L6 18M6 6l12 12', moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z', dl: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3', trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', board: 'M3 3h7v18H3zM14 3h7v10h-7z', alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z' };
export const Icon = ({ n, size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={P[n] || P.bell} /></svg>;
const KIND = { idle: ['moon', '#FF6B81'], reminder: ['alarm', '#FFB547'], meeting: ['video', '#4CC9F0'], announce: ['mega', '#8B7BFF'], task: ['tasks', '#2EE59D'], leave: ['calendar', '#FF6FB5'], report: ['file', '#B4A8FF'], team: ['users', '#4CC9F0'], ok: ['check', '#2EE59D'], error: ['alert', '#FF6B81'] };
export const KindIcon = ({ k }) => { const [n, c] = KIND[k] || KIND.task; return <span className="kico" style={{ '--c': c }}><Icon n={n} size={16} /></span>; };

export function Toasts({ list }) {
  return <div className="toasts">{list.map((t) => <div key={t.id} className={'toast ' + (t.kind === 'error' ? 'bad' : '')}><KindIcon k={t.kind} /><div><strong>{t.title}</strong>{t.body && <p>{t.body}</p>}</div></div>)}</div>;
}
export function Shell({ brand, nav, tab, setTab, me, logout, notifs, act, now, title, sub, children, toasts }) {
  const [open, setOpen] = useState(false); const unread = notifs.filter((n) => !n.read).length;
  return (
    <div className="app">
      <aside className="side">
        <div className="brand"><b>F</b><span>{brand}</span></div>
        <nav>{nav.map(([k, l, ic, badge]) => <button key={k} className={'nav ' + (tab === k ? 'act' : '')} onClick={() => setTab(k)}><Icon n={ic} /><span>{l}</span>{badge > 0 && <em>{badge}</em>}</button>)}</nav>
        <div className="me"><Avatar name={me.name} avatar={me.avatar} on size={36} /><div><strong>{me.name}</strong><small>{me.role === 'admin' ? 'Administrator' : me.email}</small></div><button className="ico" title="Sign out" onClick={logout}><Icon n="logout" /></button></div>
      </aside>
      <main className="main">
        <header className="top">
          <div><h1>{title}</h1><p className="sub">{sub}</p></div>
          <div className="row">
            <div className="pop">
              <button className="ico big" aria-label="Notifications" onClick={() => setOpen(!open)}><Icon n="bell" />{unread > 0 && <i className="count">{unread > 9 ? '9+' : unread}</i>}</button>
              {open && <div className="panel">
                <div className="row sp" style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)' }}><strong>Notifications</strong>
                  <div className="row"><button className="link" onClick={() => { try { Notification.requestPermission(); } catch {} }}>Enable alerts</button>{unread > 0 && <button className="link" onClick={() => act('notif/read', {})}>Mark all read</button>}</div></div>
                <div className="plist">{notifs.length ? notifs.map((n) => <div key={n.id} className={'nitem ' + (n.read ? '' : 'unread')} onClick={() => !n.read && act('notif/read', { id: n.id })}><KindIcon k={n.kind} /><div><strong>{n.title}</strong><p>{n.body}</p><small>{ago(n.createdAt, now)}</small></div></div>) : <div className="empty" style={{ border: 0 }}>You’re all caught up.</div>}</div>
              </div>}
            </div>
          </div>
        </header>
        {children}
      </main>
      <Toasts list={toasts} />
    </div>
  );
}
