'use client';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { isSafeUrl, homeFor } from '@/lib/validation';

export async function api(path, body) {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong'), { status: r.status });
  return j;
}
export function useApp(role) {
  const router = useRouter(); const [s, setS] = useState(null); const [toasts, setToasts] = useState([]); const seen = useRef(null);
  // push/flash/act keep one identity across renders: the pages re-render every second, and hooks such as useIdle depend on `act`.
  // Each toast gets its own key: never spread the source object over it (server notifications carry their own `id`).
  // The <Toast> itself owns its timer, so it can pause on hover and while the tab is hidden.
  const closeToast = useCallback((key) => setToasts((x) => x.filter((y) => y.key !== key)), []);
  const push = useCallback(({ title, body, kind }) => setToasts((x) => x.some((y) => y.title === title && y.body === body) ? x
    : [...x.slice(-(TOAST_MAX - 1)), { key: ++toastSeq, title, body, kind }]), []);
  const flash = useCallback((msg, bad) => push({ title: msg, kind: bad ? 'error' : 'ok' }), [push]);
  // Snapshots are ordered by their server time, so a slow poll never overwrites a newer action result.
  const last = useRef(0), inflight = useRef(new Set()), [busy, setBusy] = useState(0);
  // Optimistic updates: `base` is the last server snapshot, `pending` the guesses of actions not yet answered.
  // What is shown is always base + pending, so a poll landing mid-click keeps the click, and a failure rolls back.
  const base = useRef(null), pending = useRef([]), queue = useRef(Promise.resolve());
  const show = useCallback(() => {
    if (!base.current) return;
    setS(pending.current.reduce((x, p) => { try { return p.fn(x, p.body, p.at) || x; } catch { return x; } }, base.current));
  }, []);
  const apply = useCallback((j) => {
    if (j.now < last.current) return show(); last.current = j.now;
    if (j.me.role !== role) return router.replace(homeFor(j.me.role));
    if (seen.current === null) seen.current = new Set(j.notifs.map((n) => n.id));
    j.notifs.filter((n) => !seen.current.has(n.id)).forEach((n) => {
      seen.current.add(n.id);
      // In a background tab, a system notification replaces the toast when allowed; otherwise the toast waits, paused, for the user's return.
      let sys = false;
      try { if (document.hidden && Notification.permission === 'granted') { new Notification(n.title, { body: n.body }); sys = true; } } catch {}
      if (!sys) push(n);
    });
    base.current = { ...j, skew: j.now - Date.now() }; show();
  }, [role, router, push, show]);
  const refresh = useCallback(async () => {
    try { apply(await api('state')); }
    catch (e) {
      // Signed out, session expired, or never loaded: back to login.
      // Once loaded, a network blip just retries on the next poll.
      if (e.status === 401 || seen.current === null) router.replace('/');
    }
  }, [apply, router]);
  useEffect(() => { refresh(); const i = setInterval(refresh, 8000); return () => clearInterval(i); }, [refresh]);
  useEffect(() => { document.documentElement.classList.toggle('busy', busy > 0); }, [busy]);
  const act = useCallback((path, body, ok) => {
    // Ignore a repeat of an identical request that is still running or queued (double-clicks).
    const key = path + JSON.stringify(body || {}); if (inflight.current.has(key)) return Promise.resolve(false);
    inflight.current.add(key);
    // Actions with a known effect show it at once (and their toast); the rest show the busy cursor until answered.
    const fx = Object.hasOwn(OPTIMISTIC, path) && base.current ? { fn: OPTIMISTIC[path], body: body || {}, at: Date.now() + base.current.skew } : null;
    if (fx) { pending.current = [...pending.current, fx]; show(); if (ok) flash(ok); } else setBusy((n) => n + 1);
    const settle = () => { if (fx) pending.current = pending.current.filter((p) => p !== fx); };
    // One request at a time, in click order: "Lunch" then a quick "I'm back" must reach the server in that order.
    const run = async () => {
      try {
        const j = await api(path, body || {});
        if (j.state) { settle(); apply(j.state); } else { await refresh(); settle(); show(); }
        if (ok && !fx) flash(ok); return true;
      } catch (e) {
        settle(); show(); // roll the guess back
        if (e.status === 401) router.replace('/'); else { flash(e.message, true); if (fx) refresh(); }
        return false;
      } finally { inflight.current.delete(key); if (!fx) setBusy((n) => n - 1); }
    };
    return (queue.current = queue.current.then(run));
  }, [apply, refresh, flash, router, show]);
  // Signing out stops your timer and any break (the server pauses them), so say so first.
  const logout = async () => { const me = s?.me?.id, t = me && s.tasks?.find((x) => x.assignee === me && x.status === 'in_progress');
    if (t && !confirm(`Signing out pauses your timer on “${t.title}”. Sign out?`)) return;
    await api('logout', {}).catch(() => {}); router.replace('/'); };
  return { s, act, toasts: useMemo(() => ({ list: toasts, close: closeToast }), [toasts, closeToast]), logout, flash };
}
const TOAST_MAX = 4; let toastSeq = 0;
// The instant effect of an action on the snapshot, mirroring its handler in app/api/[...r]/route.js for the caller's own rows.
// `at` is the click time in server time. Each is a no-op once the change is already there, because a poll can bring it in first.
const closeAt = (sessions, at) => sessions.map((x) => (x.e ? x : { ...x, e: Math.max(x.s, at) }));
const endMyBreaks = (s, at) => s.breaks.map((b) => (b.userId === s.me.id && !b.e ? { ...b, e: at } : b));
const pauseMine = (s, at) => s.tasks.map((x) => (x.assignee === s.me.id && x.status === 'in_progress' ? { ...x, status: 'paused', sessions: closeAt(x.sessions, at) } : x));
const runAt = (x, at) => ({ ...x, status: 'in_progress', startedAt: x.startedAt || at, sessions: [...closeAt(x.sessions, at), { s: at, e: null }], pauseAt: x.pauseAt && x.pauseAt <= at ? null : x.pauseAt });
const myTaskIn = (s, id) => s.tasks.find((x) => x.id === id && x.assignee === s.me.id);
const OPTIMISTIC = {
  'task/start': (s, { id }, at) => {
    const t = myTaskIn(s, id);
    if (!t || t.status === 'done' || (t.status === 'in_progress' && t.sessions.some((x) => !x.e))) return s;
    return { ...s, breaks: endMyBreaks(s, at), tasks: pauseMine(s, at).map((x) => (x.id === id ? runAt(x, at) : x)) };
  },
  'task/break': (s, { type }, at) => {
    const t = s.tasks.find((x) => x.assignee === s.me.id && x.status === 'in_progress');
    if (!t) return s;
    return { ...s, tasks: pauseMine(s, at), breaks: [...s.breaks, { id: 'pending-' + at, userId: s.me.id, type: type === 'lunch' ? 'lunch' : 'break', taskId: t.id, s: at, e: null }] };
  },
  'task/resume': (s, _, at) => {
    const b = s.breaks.filter((x) => x.userId === s.me.id && !x.e).sort((x, y) => x.s - y.s)[0];
    if (!b) return s;
    return { ...s, breaks: s.breaks.map((x) => (x === b ? { ...x, e: at } : x)), tasks: s.tasks.map((x) => (x.id === b.taskId && x.assignee === s.me.id && x.status !== 'done' ? runAt(x, at) : x)) };
  },
  'task/done': (s, { id }, at) => {
    const t = myTaskIn(s, id);
    if (!t || t.status === 'done') return s;
    return { ...s, breaks: endMyBreaks(s, at), tasks: s.tasks.map((x) => (x.id === id ? { ...x, status: 'done', doneAt: at, sessions: closeAt(x.sessions, at) } : x)) };
  },
  'task/hold': (s, { id, at }) => ({ ...s, tasks: s.tasks.map((x) => (x.id === id && x.assignee === s.me.id ? { ...x, pauseAt: at ?? null } : x)) }),
  'idle/convert': (s, { type }) => {
    const b = s.breaks.filter((x) => x.userId === s.me.id && x.type === 'idle').sort((x, y) => y.s - x.s)[0];
    return b ? { ...s, breaks: s.breaks.map((x) => (x === b ? { ...x, type: type === 'lunch' ? 'lunch' : 'break' } : x)) } : s;
  },
  'notif/read': (s, { id }) => ({ ...s, notifs: s.notifs.map((n) => (id === undefined || n.id === id ? { ...n, read: true } : n)) }),
  'notif/remove': (s, { id }) => ({ ...s, notifs: s.notifs.filter((n) => n.id !== id) }),
  'notif/clear': (s) => ({ ...s, notifs: [] }),
  'reminder/delete': (s, { id }) => ({ ...s, reminders: s.reminders.filter((r) => r.id !== id) }),
};
// True while the page is on screen; timers that the user should see run out only then.
export function useVisible() {
  const [v, setV] = useState(true);
  useEffect(() => { const f = () => setV(!document.hidden); f(); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  return v;
}
// Activity check behind the idle auto-pause. Where the browser has the Idle Detection API (Chrome, Edge) and the person
// allows it, mouse and keyboard use anywhere on the computer counts, so coding in an editor or terminal keeps the timer
// running; otherwise only activity in this tab counts. After `minutes` with no activity a "Still working?" prompt (plus a
// desktop notification when the tab is in the background) gives IDLE_GRACE to answer. Then the timer pauses, and time is
// counted only up to the last activity. Returns { mode: 'system'|'ask'|'blocked'|'tab', warn: pause time or null, enable, stay }.
const IDLE_GRACE = 2 * 60000, SYS_MS = 60000; // SYS_MS: the detector's threshold, the smallest the API allows
export function useIdle(active, act, minutes = 10) {
  const last = useRef(Date.now()), fired = useRef(false), sys = useRef(null), ctl = useRef(null), note = useRef(null), warnAt = useRef(null);
  const [mode, setMode] = useState('tab'), [warn, setWarn] = useState(null);
  const ask = useCallback((at) => { warnAt.current = at; setWarn(at); if (at === null) { try { note.current?.close(); } catch {} note.current = null; } }, []);
  // Any sign of the person: restart the quiet clock and take down the prompt.
  const stay = useCallback(() => { last.current = Date.now(); fired.current = false; if (warnAt.current !== null) ask(null); }, [ask]);
  const unwatch = () => { ctl.current?.abort(); ctl.current = null; sys.current = null; };
  const watch = useCallback(async () => {
    if (ctl.current) return;
    const c = new AbortController(); ctl.current = c;
    try {
      const d = new IdleDetector();
      const read = () => {
        const away = d.userState === 'idle' || d.screenState === 'locked';
        // "idle" fires SYS_MS after the last input anywhere, so that is when activity stopped.
        if (away && sys.current !== 'idle') last.current = Math.min(last.current, Date.now() - (d.userState === 'idle' ? SYS_MS : 0));
        sys.current = away ? 'idle' : 'active';
        if (!away) stay();
      };
      d.addEventListener('change', read);
      await d.start({ threshold: SYS_MS, signal: c.signal });
      read(); setMode('system');
    } catch { if (ctl.current === c) unwatch(); c.abort(); setMode('blocked'); }
  }, [stay]);
  useEffect(() => {
    if (!('IdleDetector' in window)) return;
    let st = null, off = false;
    const sync = () => { if (off) return; if (st.state === 'granted') watch(); else { unwatch(); setMode(st.state === 'denied' ? 'blocked' : 'ask'); } };
    navigator.permissions.query({ name: 'idle-detection' }).then((p) => { st = p; p.addEventListener('change', sync); sync(); }).catch(() => !off && setMode('ask'));
    return () => { off = true; st?.removeEventListener('change', sync); unwatch(); };
  }, [watch]);
  // Asking needs a click (the browser requires one). Alerts are asked for in the same click so the prompt can reach a background tab.
  const enable = useCallback(async () => {
    try { if ((await IdleDetector.requestPermission()) === 'granted') watch(); else setMode('blocked'); } catch { setMode('blocked'); }
    try { if (Notification.permission === 'default') await Notification.requestPermission(); } catch {}
  }, [watch]);
  useEffect(() => {
    const ev = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'];
    ev.forEach((e) => window.addEventListener(e, stay, { passive: true }));
    let prev = Date.now();
    const i = setInterval(() => {
      // A long gap between ticks means the computer slept: nobody was working, whatever the detector last said.
      const n = Date.now(), slept = n - prev > 150000, limit = minutes * 60000; prev = n;
      if (!active) { if (warnAt.current !== null) ask(null); return; }
      if (sys.current === 'active' && !slept) last.current = n;
      const quiet = n - last.current;
      if (fired.current || quiet < limit) return;
      if (quiet >= limit + IDLE_GRACE) { fired.current = true; ask(null); act('task/idle', { since: last.current }); return; }
      if (warnAt.current !== null) return;
      ask(last.current + limit + IDLE_GRACE);
      try {
        if (Notification.permission === 'granted' && !document.hasFocus()) {
          const no = new Notification('Still working?', { body: `No activity for ${minutes} minutes. Your timer pauses in 2 minutes unless you’re back.`, tag: 'idle-check', requireInteraction: true, icon: '/logo.jpeg' });
          no.onclick = () => { window.focus(); stay(); }; note.current = no;
        }
      } catch {}
    }, 5000);
    return () => { ev.forEach((e) => window.removeEventListener(e, stay)); clearInterval(i); };
  }, [active, act, minutes, stay, ask]);
  return { mode, warn, enable, stay };
}
const IDLE_MODES = {
  system: ['var(--gr)', 'shield', 'Activity check: whole computer', 'Mouse and keyboard use in any app counts as working, so coding elsewhere keeps your timer running.'],
  ask: ['var(--am)', 'eye', 'Activity check: this tab only', 'Only activity in this tab counts right now. Include other apps so coding or work elsewhere keeps your timer running.'],
  blocked: ['var(--am)', 'eye', 'Activity check: this tab only', 'Work in other apps doesn’t count yet. In the browser’s site settings, allow “Know when you’re actively using this device” for this site.'],
  tab: ['var(--mu)', 'eye', 'Activity check: this tab only', 'This browser can only see activity in this tab. Use Chrome or Edge so work in other apps counts.'],
};
// Hero pill: what counts as activity, with the switch to turn on the whole-computer check.
export function IdlePill({ ic }) {
  const [c, n, l, tip] = IDLE_MODES[ic.mode];
  return <span className="pill" style={{ '--c': c }} title={tip}><Icon n={n} size={13} />{l}{ic.mode === 'ask' && <button type="button" onClick={ic.enable}>Include other apps</button>}</span>;
}
// The "Still working?" prompt, shown for the grace period before an idle pause.
export function IdleWarn({ ic, minutes = 10 }) {
  if (ic.warn === null) return null;
  const left = Math.max(0, ic.warn - Date.now()), mm = Math.floor(left / 60000), ss = String(Math.floor(left / 1000) % 60).padStart(2, '0');
  return (
    <div className="modal"><div className="box idlebox" role="alertdialog" aria-labelledby="idle-q" aria-describedby="idle-d">
      <span className="kico" style={{ '--c': 'var(--am)', width: 56, height: 56, margin: '0 auto 14px' }}><Icon n="clock" size={26} /></span>
      <h2 id="idle-q">Still working?</h2>
      <p className="sub" id="idle-d">No mouse or keyboard activity {ic.mode === 'system' ? 'on this computer' : 'in this tab'} for {minutes} minutes. Your timer pauses in <b className="cd">{mm}:{ss}</b>, and the time since your last activity won’t count.</p>
      <button className="btn gr" autoFocus onClick={ic.stay}><Icon n="check" size={14} /> I’m still working</button>
      {ic.mode === 'ask' && <p className="idle-tip">Working in another app? <button type="button" className="link" onClick={ic.enable}>Count activity in other apps too</button></p>}
    </div></div>
  );
}
export function useTick(ms = 1000) { const [, set] = useState(0); useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]); }

export const clock = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, '0')).join(':'); };
export const hm = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`; };
export const hrs = (ms) => (ms / 3600000).toFixed(1);
export const dayStart = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const dateStr = (ts) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
export const ymd = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Same window as ONLINE_MS in the API (logout sets last_seen just outside it).
export const isOnline = (u, now) => u.lastSeen && now - u.lastSeen < 30000;
const ov = (s, e, a, b) => Math.max(0, Math.min(e, b) - Math.max(s, a));
export function workedMs(tasks, now, a = 0, b = Infinity) {
  return tasks.reduce((sum, t) => sum + t.sessions.reduce((x, s) => x + ov(s.s, s.e || now, a, b), 0), 0);
}
export const breakMs = (breaks, now, a = 0, b = Infinity) => breaks.reduce((x, k) => x + ov(k.s, k.e || now, a, b), 0);

// Only http(s) links are rendered as clickable, so stored data can never run script.
export const safeUrl = (url) => (url && isSafeUrl(url) ? url : null);

// Builds a CSV that opens safely in Excel/Sheets: values are quoted, and cells
// starting with = + - @ are prefixed so they are not treated as formulas.
export function toCsv(rows) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\n');
}

export function Dot({ on }) { return <span className={'dot ' + (on ? 'on' : '')} title={on ? 'Online' : 'Offline'} />; }
export function Avatar({ name, avatar, on, size = 40 }) {
  const label = name || '?';
  const hue = [...label].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  // Only the image data URLs the server accepts; anything else falls back to initials.
  if (avatar && /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/]+={0,2}$/i.test(avatar)) {
    return <span className="avatar" title={label} style={{ width: size, height: size, backgroundImage: `url(${JSON.stringify(avatar)})` }}>{on !== undefined && <i className={'bubble ' + (on ? 'on' : '')} />}</span>;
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

const P = { edit: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z', folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', home: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z', tasks: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11', clock: 'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z', file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8', calendar: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 2v4M8 2v4M3 10h18', users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8', bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0', mega: 'M3 11v2a1 1 0 0 0 1 1h3l8 5V5L7 10H4a1 1 0 0 0-1 1zM19 8a5 5 0 0 1 0 8', video: 'M23 7l-7 5 7 5zM1 5h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H1z', alarm: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2 2M5 3L2 6M22 6l-3-3', chart: 'M18 20V10M12 20V4M6 20v-6', logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', plus: 'M12 5v14M5 12h14', check: 'M20 6L9 17l-5-5', coffee: 'M18 8h1a4 4 0 0 1 0 8h-1M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4zM6 1v3M10 1v3M14 1v3', play: 'M5 3l14 9-14 9z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z',x: 'M18 6L6 18M6 6l12 12', moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z', dl: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3', trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', board: 'M3 3h7v18H3zM14 3h7v10h-7z', alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6', lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4', eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35', grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',eyeoff: 'M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22', zap: 'M13 2L3 14h9l-1 8 10-12h-9z', shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', menu: 'M3 6h18M3 12h18M3 18h18', flame: 'M12 22c4 0 7-3 7-7 0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-3 3-5 5-5 8 0 4 3 7 7 7z', target: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4' };
export const Icon = ({ n, size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={P[n] || P.bell} /></svg>;
const KIND = { idle: ['moon', '#FF453A'], reminder: ['alarm', '#FF9F0A'], meeting: ['video', '#32ADE6'], announce: ['mega', '#5E5CE6'], task: ['tasks', '#30D158'], leave: ['calendar', '#FF375F'], report: ['file', '#BF5AF2'], team: ['users', '#32ADE6'], project: ['folder', '#FF9F0A'], ok: ['check', '#30D158'], error: ['alert', '#FF453A'], security: ['alert', '#FF453A'] };
export const KindIcon = ({ k }) => { const [n, c] = KIND[k] || KIND.task; return <span className="kico" style={{ '--c': c }}><Icon n={n} size={16} /></span>; };

// Stat tile with a coloured icon badge. `c` is any CSS colour or var(); `pct` (0-100) adds a thin meter.
export const Stat = ({ label, value, icon, c, hint, pct }) => (
  <div className="stat" style={c ? { '--c': c } : undefined}>
    {icon && <span className="sico"><Icon n={icon} size={18} /></span>}
    <span>{label}</span><b>{value}</b>{hint && <small>{hint}</small>}
    {pct != null && <div className="meter"><i style={{ width: Math.max(0, Math.min(100, pct)) + '%' }} /></div>}
  </div>
);
// Light/dark switch. app/layout.js renders <html data-theme> from the `theme` cookie, so a page loads in the
// right theme with no flash and no inline script (the CSP forbids one). Both icons render and CSS shows the right one.
export const THEME_COLOR = { dark: '#000000', light: '#EEEEEE' };
export function ThemeToggle({ className = 'ico big' }) {
  const [theme, setTheme] = useState(null);
  useEffect(() => setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'), []);
  const flip = (e) => {
    const root = document.documentElement, next = root.dataset.theme === 'light' ? 'dark' : 'light';
    document.cookie = `theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    const apply = () => { root.dataset.theme = next; document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[next]); setTheme(next); };
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
    // Circular reveal of the new theme, growing out of the button.
    const b = e.currentTarget.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(apply).ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  };
  const label = theme ? `Switch to ${theme === 'light' ? 'dark' : 'light'} theme` : 'Switch colour theme';
  return <button type="button" className={'theme ' + className} aria-label={label} title={label} onClick={flip}><span className="th-sun"><Icon n="sun" /></span><span className="th-moon"><Icon n="moon" /></span></button>;
}
export const Loader = ({ text = 'Loading your workspace…' }) => (
  <div className="loader"><div className="core"><div className="spin" /><img src="/logo.jpeg" alt="" /></div>{text}</div>
);

// A toast closes itself after `ms` of being seen: the countdown pauses while hovered or while the tab is hidden.
function Toast({ t, close }) {
  const bad = t.kind === 'error', ms = bad ? 8000 : 5500, left = useRef(ms), [hover, setHover] = useState(false), running = useVisible() && !hover;
  useEffect(() => {
    if (!running) return;
    const start = Date.now(), timer = setTimeout(() => close(t.key), left.current);
    return () => { clearTimeout(timer); left.current -= Date.now() - start; };
  }, [running, close, t.key]);
  return (
    <div className={'toast ' + (bad ? 'bad' : '') + (running ? '' : ' hold')} style={{ '--d': ms + 'ms' }} role={bad ? 'alert' : 'status'} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <KindIcon k={t.kind} /><div className="tbody"><strong>{t.title}</strong>{t.body && <p>{t.body}</p>}</div>
      <button className="ico tclose" aria-label="Dismiss" onClick={() => close(t.key)}><Icon n="x" size={14} /></button>
    </div>
  );
}
export function Toasts({ toasts }) {
  return <div className="toasts" aria-live="polite">{toasts.list.map((t) => <Toast key={t.key} t={t} close={toasts.close} />)}</div>;
}
function NotificationPanel({ notifs, unread, act, now }) {
  const enableAlerts = () => { try { Notification.requestPermission(); } catch {} };
  const clearAll = () => { if (window.confirm(`Clear all ${notifs.length} notifications? This can’t be undone.`)) act('notif/clear'); };
  const remove = (e, id) => { e.stopPropagation(); act('notif/remove', { id }); };
  return (
    <div className="panel">
      <div className="panel-head">
        <strong>Notifications</strong>
        <div className="row">
          <button className="link" onClick={enableAlerts}>Enable alerts</button>
          {unread > 0 && <button className="link" onClick={() => act('notif/read')}>Mark all read</button>}
          {notifs.length > 0 && <button className="link danger" onClick={clearAll}>Clear all</button>}
        </div>
      </div>
      <div className="plist">
        {notifs.length ? notifs.map((n) => (
          <div key={n.id} className={'nitem ' + (n.read ? '' : 'unread')} onClick={() => !n.read && act('notif/read', { id: n.id })}>
            <KindIcon k={n.kind} />
            <div className="nbody"><strong>{n.title}</strong><p>{n.body}</p><small>{ago(n.createdAt, now)}</small></div>
            <button className="ico nremove" title="Remove" aria-label={`Remove notification: ${n.title}`} onClick={(e) => remove(e, n.id)}><Icon n="x" size={14} /></button>
          </div>
        )) : <div className="empty" style={{ border: 0 }}>You’re all caught up.</div>}
      </div>
    </div>
  );
}
export function Shell({ brand, nav, tab, setTab, me, logout, notifs, act, now, title, sub, children, toasts }) {
  const [open, setOpen] = useState(false); const [menu, setMenu] = useState(false); const unread = notifs.filter((n) => !n.read).length;
  const badges = nav.reduce((n, x) => n + (x[3] > 0 ? x[3] : 0), 0);
  useEffect(() => { if (!menu) return; const k = (e) => e.key === 'Escape' && setMenu(false); document.addEventListener('keydown', k); document.body.classList.add('locked'); return () => { document.removeEventListener('keydown', k); document.body.classList.remove('locked'); }; }, [menu]);
  // The notification panel closes on a press outside it (including the bell's own toggle) or on Escape.
  const popRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => !popRef.current?.contains(e.target) && setOpen(false), esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const go = (k) => { setTab(k); setMenu(false); setOpen(false); window.scrollTo({ top: 0 }); };
  return (
    <div className="app">
      <div className="mbar">
        <button className="ico" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)}><Icon n="menu" size={22} />{badges > 0 && <i className="count">{badges > 9 ? '9+' : badges}</i>}</button>
        <div className="brand"><img className="logo" src="/logo.jpeg" alt="" /><span>{brand}</span></div>
        <Avatar name={me.name} avatar={me.avatar} on size={32} />
      </div>
      {menu && <div className="scrim side-scrim" onClick={() => setMenu(false)} />}
      <aside className={'side ' + (menu ? 'open' : '')}>
        <div className="brand"><img className="logo" src="/logo.jpeg" alt="" /><span>{brand}</span><button className="ico side-x" aria-label="Close menu" onClick={() => setMenu(false)}><Icon n="x" /></button></div>
        <nav>{nav.map(([k, l, ic, badge]) => <button key={k} className={'nav ' + (tab === k ? 'act' : '')} onClick={() => go(k)}><Icon n={ic} /><span>{l}</span>{badge > 0 && <em>{badge}</em>}</button>)}</nav>
        <div className="me"><Avatar name={me.name} avatar={me.avatar} on size={36} /><div><strong>{me.name}</strong><small>{me.role === 'admin' ? 'Administrator' : me.role === 'dgm' ? 'Deputy General Manager' : me.email}</small></div><button className="ico" title="Sign out" onClick={logout}><Icon n="logout" /></button></div>
      </aside>
      <main className="main">
        <header className="top">
          <div><p className="kicker">{new Date(now).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p><h1>{title}</h1><p className="sub">{sub}</p></div>
          <div className="row">
            <div className="datepill"><Icon n="clock" size={15} /><b>{time(now)}</b></div>
            <ThemeToggle />
            <div className="pop" ref={popRef}>
              <button className="ico big" aria-label="Notifications" onClick={() => setOpen(!open)}><Icon n="bell" />{unread > 0 && <i className="count">{unread > 9 ? '9+' : unread}</i>}</button>
              {open && <NotificationPanel notifs={notifs} unread={unread} act={act} now={now} />}
            </div>
          </div>
        </header>
        <div className="view" key={tab}>{children}</div>
      </main>
      <Toasts toasts={toasts} />
    </div>
  );
}
