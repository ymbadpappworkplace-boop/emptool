'use client';
import { useState } from 'react';
import { hm, ago, time, dayStart, ymd, workedMs, Icon } from '@/lib/client';

// Status views for a task list, shared by every page. To do, Ongoing, Paused and Completed each get a tile (count,
// share, a live hint; click to show only that status), and the list shows as lanes (a column per status), as card
// sections, or, when the page passes `table(list)`, as the page's own table per section. `card(t)` is the page's
// render function (never a component: pages re-render every second). Layout and sort are remembered per `id`.
export const TLANES = [['todo', 'To do', 'board'], ['in_progress', 'Ongoing', 'zap'], ['paused', 'Paused', 'pause'], ['done', 'Completed', 'check']];
const LAYOUTS = [['lanes', 'Lanes', 'board'], ['cards', 'Sections', 'grid'], ['table', 'Table', 'list']];
const SORTS = [['smart', 'Smart'], ['priority', 'Priority'], ['due', 'Due date'], ['recent', 'Last activity'], ['time', 'Time logged']];
const EMPTY = { todo: 'Nothing waiting to start.', in_progress: 'Nothing running right now.', paused: 'No paused tasks.', done: 'Nothing finished yet.' };
const PRI = { high: 0, medium: 1, low: 2 };
const last = (t) => t.sessions[t.sessions.length - 1];
const lastAt = (t) => { const x = last(t); return x && !x.e ? Infinity : t.doneAt || x?.e || t.createdAt || 0; };
const dueCmp = (a, b) => (a.due || '9').localeCompare(b.due || '9');
const byPri = (a, b) => PRI[a.priority] - PRI[b.priority] || dueCmp(a, b);
const load = (id) => { try { return JSON.parse(localStorage.getItem('tb:' + id)) || {}; } catch { return {}; } };

// One tag saying where a task stands: running since, paused how long ago, finished when, or not started.
export const statusTag = (t, now) => { const x = last(t);
  if (t.status === 'done') return <span className="tag" style={{ '--c': 'var(--s-done)' }}><Icon n="check" size={12} />Finished {t.doneAt ? ago(t.doneAt, now) : ''}</span>;
  if (x && !x.e) return <span className="tag" style={{ '--c': 'var(--s-in_progress)' }}><Icon n="zap" size={12} />Running since {time(x.s)}</span>;
  if (t.status === 'paused') return <span className="tag" style={{ '--c': 'var(--s-paused)' }}><Icon n="pause" size={12} />Paused {x?.e ? ago(x.e, now) : ''}</span>;
  return <span className="tag" style={{ '--c': `var(--s-${t.status === 'in_progress' ? 'in_progress' : 'todo'})` }}><Icon n="board" size={12} />{x ? 'Last worked ' + ago(x.e || x.s, now) : 'Not started'}</span>; };

export function TaskBoard({ id, tasks, now, card, table, text, layout = 'lanes', cap = 24, empty = 'No tasks yet.', placeholder = 'Search tasks' }) {
  const [pref, setPref] = useState(() => ({ layout, sort: 'smart', ...load(id) }));
  const [view, setView] = useState(''), [q, setQ] = useState(''), [late, setLate] = useState(false), [more, setMore] = useState({});
  const save = (p) => { const v = { ...pref, ...p }; setPref(v); try { localStorage.setItem('tb:' + id, JSON.stringify(v)); } catch {} };
  const lay = LAYOUTS.some(([k]) => k === pref.layout) && (pref.layout !== 'table' || table) ? pref.layout : table ? 'table' : 'lanes';
  const sort = SORTS.some(([k]) => k === pref.sort) ? pref.sort : 'smart';
  const today = ymd(now), d0 = dayStart(now), yday = dayStart(d0 - 432e5), wk0 = dayStart(d0 - 6 * 864e5 + 432e5);
  const overdue = (t) => t.status !== 'done' && t.due && t.due < today;
  const ql = q.trim().toLowerCase(), found = ql ? tasks.filter((t) => [t.title, t.description, text?.(t)].some((v) => v && v.toLowerCase().includes(ql))) : tasks;
  const base = late ? found.filter(overdue) : found;
  const by = Object.fromEntries(TLANES.map(([k]) => [k, base.filter((t) => t.status === k)]));
  const W = new Map(), w = (t) => { if (!W.has(t.id)) W.set(t.id, workedMs([t], now)); return W.get(t.id); };
  const cmp = (k) => ({ smart: k === 'done' ? (a, b) => (b.doneAt || 0) - (a.doneAt || 0) : k === 'paused' ? (a, b) => lastAt(b) - lastAt(a) || byPri(a, b) : byPri,
    priority: byPri, due: (a, b) => dueCmp(a, b) || PRI[a.priority] - PRI[b.priority], recent: (a, b) => lastAt(b) - lastAt(a), time: (a, b) => w(b) - w(a) })[sort];
  const sorted = (k) => { const c = cmp(k); return [...by[k]].sort((a, b) => c(a, b) || b.createdAt - a.createdAt); };
  // Tile and section hints.
  const runMs = by.in_progress.reduce((x, t) => { const o = last(t); return x + (o && !o.e ? now - o.s : 0); }, 0);
  const oldest = Math.min(...by.paused.map((t) => last(t)?.e || Infinity)), lateTodo = by.todo.filter(overdue).length, high = by.todo.filter((t) => t.priority === 'high').length;
  const HINT = {
    todo: lateTodo ? `${lateTodo} overdue` : high ? `${high} high priority` : by.todo.length ? 'Ready to start' : 'Nothing waiting',
    in_progress: by.in_progress.length ? `${hm(runMs)} on the clock now` : 'Nothing running',
    paused: by.paused.length ? (oldest < Infinity ? `Oldest paused ${ago(oldest, now)}` : 'Waiting to resume') : 'Nothing on hold',
    done: `${by.done.filter((t) => t.doneAt >= wk0).length} finished this week`,
  };
  const label = (k) => TLANES.find((x) => x[0] === k)[1];
  const capped = (k, arr, show) => { const n = more[k] ? arr.length : cap;
    return <>{show(arr.slice(0, n))}{arr.length > n && <button className="btn ghost sm tmore" onClick={() => setMore({ ...more, [k]: true })}>Show all {arr.length}</button>}</>; };
  const body = (k, arr) => capped(k, arr, (a) => (lay === 'table' ? table(a) : <div className="grid g2 even tgrid">{a.map((t) => card(t))}</div>));
  // Completed tasks, when sorted by time, are grouped by the day they were finished.
  const groups = (arr) => [['Today', d0, Infinity], ['Yesterday', yday, d0], ['Earlier this week', wk0, yday], ['Older', -Infinity, wk0]].map(([l, a, b]) => [l, arr.filter((t) => (t.doneAt || 0) >= a && (t.doneAt || 0) < b)]).filter(([, a]) => a.length);
  const section = ([k, l, ic]) => { const arr = sorted(k);
    return <section key={k} className="tsec" style={{ '--c': `var(--s-${k})` }}>
      <div className="tsec-h"><span className="kico"><Icon n={ic} size={15} /></span><h2>{l}</h2><span className="cnt">{arr.length}</span>{k === 'in_progress' && arr.length > 0 && <i className="pulse" />}<small>{HINT[k]}</small>{arr.length > 0 && <small className="tsum">{hm(arr.reduce((x, t) => x + w(t), 0))} logged</small>}</div>
      {!arr.length ? <div className="empty" style={{ padding: 18, fontSize: 12.5 }}>{EMPTY[k]}</div>
        : k === 'done' && (sort === 'smart' || sort === 'recent') ? groups(arr).map(([g, a]) => <div key={g}><h3 className="tgrp">{g}<span>{a.length}</span></h3>{body(k + g, a)}</div>) : body(k, arr)}
    </section>; };
  const lanes = () => <div className="kan k4">{TLANES.map(([k, l, ic]) => { const arr = sorted(k);
    return <div key={k} className="kcol" style={{ '--c': `var(--s-${k})` }}>
      <h3><span className="row" style={{ gap: 8 }}><Icon n={ic} size={15} />{l}{k === 'in_progress' && arr.length > 0 && <i className="pulse" />}</span><span>{arr.length}</span></h3><small className="khint">{HINT[k]}</small>
      {arr.length ? capped(k, arr, (a) => a.map((t) => card(t))) : <div className="empty" style={{ padding: 18, fontSize: 12.5 }}>{EMPTY[k]}</div>}</div>; })}</div>;

  return <div className="tboard">
    <div className="stiles" role="group" aria-label="Show tasks by status">{TLANES.map(([k, l, ic]) => { const n = by[k].length;
      return <button key={k} className={'stile' + (view === k ? ' on' : '')} style={{ '--c': `var(--s-${k})` }} aria-pressed={view === k} title={view === k ? 'Show every status' : `Show only ${l.toLowerCase()} tasks`} onClick={() => setView(view === k ? '' : k)}>
        <span className="sh"><Icon n={ic} size={14} />{l}{k === 'in_progress' && n > 0 && <i className="pulse" />}</span>
        <b>{n}<small>{base.length ? Math.round((n / base.length) * 100) : 0}%</small></b><small>{HINT[k]}</small></button>; })}</div>
    <div className="stack" style={{ marginBottom: 18 }} role="img" aria-label={TLANES.map(([k, l]) => `${l} ${by[k].length}`).join(', ')}>{base.length ? TLANES.map(([k, l]) => by[k].length > 0 && <i key={k} style={{ flexGrow: by[k].length, background: `var(--s-${k})` }} title={`${l}: ${by[k].length}`} />) : <i style={{ flexGrow: 1 }} className="none" />}</div>
    <div className="row wrap filters">
      <div className="search"><Icon n="search" size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="Search tasks" /></div>
      <button className={'fchip' + (late ? ' on' : '')} aria-pressed={late} onClick={() => setLate(!late)}><i className="dot" style={{ background: 'var(--rd)' }} />Overdue<b>{found.filter(overdue).length}</b></button>
      <select value={sort} onChange={(e) => save({ sort: e.target.value })} aria-label="Sort tasks">{SORTS.map(([k, l]) => <option key={k} value={k}>Sort: {l}</option>)}</select>
      <div className="vt" role="group" aria-label="Layout">{LAYOUTS.filter(([k]) => k !== 'table' || table).map(([k, l, ic]) => <button key={k} className={'ico' + (lay === k ? ' on' : '')} title={l} aria-label={l + ' layout'} aria-pressed={lay === k} onClick={() => save({ layout: k })}><Icon n={ic} size={15} /></button>)}</div>
      {view && <button className="btn ghost sm" onClick={() => setView('')}><Icon n="x" size={13} /> {label(view)} only</button>}
      <small style={{ color: 'var(--mu)', marginLeft: 'auto' }}>{view ? by[view].length : base.length} of {tasks.length}</small></div>
    {!tasks.length ? <div className="empty">{empty}</div> : !base.length ? <div className="empty">{late ? 'Nothing overdue.' : 'No task matches that search.'}</div>
      : lay === 'lanes' && !view ? lanes() : TLANES.filter(([k]) => !view || k === view).map(section)}
  </div>;
}
