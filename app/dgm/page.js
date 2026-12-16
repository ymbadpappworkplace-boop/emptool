'use client';
import { useState, useRef } from 'react';
import { api, useApp, useTick, useIdle, clock, hm, hrs, dayStart, time, dateStr, dt, ymd, ago, safeUrl, workedMs, breakMs, isOnline, toCsv, Avatar, DayBar, Icon, Shell, Stat, Loader } from '@/lib/client';
import { FormCard, TextArea, TextInput, useForm } from '@/components/form';
import { ProfileEditor } from '@/components/profile-editor';
import { ReportForm, LeaveForm, ReminderForm, HoldControl } from '@/components/employee-forms';
import { TaskForm, TaskEditForm, LeaveEditForm, MeetingForm, AnnouncementForm } from '@/components/admin-forms';
import { SCHEMAS, LIMITS } from '@/lib/validation';

// The DGM (Deputy General Manager) dashboard: everyone's progress; assigning and managing tasks,
// deciding leave, and running meetings and announcements (the DGM's own tasks and leave stay with
// the admin); plus the DGM's own work, impact, notes and files. Task status is a fixed categorical order.
const STATUS = [['todo', 'To do'], ['in_progress', 'In progress'], ['paused', 'Paused'], ['done', 'Done']];
const NOTE_COLORS = ['#8B7BFF', '#2BA9D6', '#D98A1F', '#E2559B', '#2EE59D', '#FF6B81'];
const GOAL = 8 * 36e5, DAY = 864e5;
// People filters (by live state, in this order) and task-list filters.
const PSTATE = [['', 'Everyone'], ['working', 'Working'], ['break', 'On break'], ['online', 'Online'], ['leave', 'On leave'], ['offline', 'Offline']];
const PRANK = { working: 0, break: 1, online: 2, leave: 3, offline: 4 };
const TSTATE = [['open', 'Open'], ['overdue', 'Overdue'], ['done', 'Done'], ['all', 'All']];
const PREVIEW_RE = /^image\/(png|jpeg|gif|webp|avif|bmp)$/; // never svg: it can carry script
const bytes = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const extOf = (name) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1, i + 5).toUpperCase() : 'FILE'; };
// Calendar day arithmetic that stays right across DST changes.
const shift = (ts, days) => { const d = new Date(ts); d.setDate(d.getDate() + days); return d.getTime(); };
const toBase64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('That file could not be read')); r.readAsDataURL(file); });

function NoteForm({ act, note, onDone }) {
  const form = useForm(SCHEMAS.note, note ? { title: note.title, body: note.body, color: note.color, pinned: note.pinned } : { title: '', body: '', color: NOTE_COLORS[0], pinned: false });
  const save = () => form.submit(async (v) => {
    const b = { title: v.title, body: v.body, color: v.color, pinned: v.pinned };
    const ok = await (note ? act('note/update', { id: note.id, ...b }, 'Note saved') : act('note/create', b, 'Note added'));
    if (ok) onDone?.(); return ok;
  }, { resetOnSuccess: !note });
  return (
    <FormCard title={note ? 'Edit note' : 'New note'} onSubmit={save} busy={form.busy} submitLabel={note ? 'Save note' : 'Add note'} onCancel={note && onDone}>
      <TextInput {...form.field('title')} placeholder="Q3 hiring plan" />
      <TextArea {...form.field('body')} placeholder="Ideas, follow-ups, decisions, anything worth keeping…" minRows={5} maxRows={16} />
      <div className="row sp wrap" style={{ marginBottom: 14 }}>
        <div className="swatches" style={{ margin: 0 }}>{NOTE_COLORS.map((c) => <button key={c} type="button" className={'swatch' + (form.values.color === c ? ' on' : '')} style={{ background: c }} aria-label={`Note color ${c}`} aria-pressed={form.values.color === c} onClick={() => form.set('color', c)} />)}</div>
        <label className="check"><input type="checkbox" checked={form.values.pinned} onChange={(e) => form.set('pinned', e.target.checked)} /> Pin to top</label>
      </div>
    </FormCard>
  );
}

function FileDrop({ act, flash, used, count }) {
  const [busy, setBusy] = useState(false), [over, setOver] = useState(false), input = useRef(null);
  const full = count >= LIMITS.files;
  const send = async (list) => {
    setBusy(true);
    try {
      for (const f of [...list]) {
        if (f.size > LIMITS.fileBytes) { flash(`${f.name} is over ${bytes(LIMITS.fileBytes)}`, true); continue; }
        if (!f.size) { flash(`${f.name} is empty`, true); continue; }
        const data = await toBase64(f).catch((e) => { flash(e.message, true); return null; });
        if (data && !(await act('file/upload', { name: f.name.slice(-LIMITS.fileName), type: f.type || 'application/octet-stream', data }, 'Uploaded ' + f.name))) break;
      }
    } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return (
    <div className="card">
      <h2>Upload</h2>
      <label className={'drop' + (over ? ' over' : '') + (busy || full ? ' off' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy && !full) send(e.dataTransfer.files); }}>
        <input ref={input} type="file" multiple disabled={busy || full} onChange={(e) => send(e.target.files)} />
        <span className="kico" style={{ '--c': 'var(--vi)', width: 48, height: 48 }}><Icon n={busy ? 'clock' : 'plus'} size={22} /></span>
        <strong>{busy ? 'Uploading…' : full ? 'File limit reached' : 'Drop files here or click to browse'}</strong>
        <small>Up to {bytes(LIMITS.fileBytes)} each · only you can see them</small>
      </label>
      <div className="row sp" style={{ marginTop: 16, fontSize: 12, color: 'var(--mu)' }}><span>{bytes(used)} of {bytes(LIMITS.fileStorage)} used</span><span>{count}/{LIMITS.files} files</span></div>
      <div className="bar" style={{ marginTop: 6 }}><i style={{ width: Math.min(100, (used / LIMITS.fileStorage) * 100) + '%' }} /></div>
    </div>
  );
}

export default function Dgm() {
  const { s, act, toasts, logout, flash } = useApp('dgm'); const [tab, setTab] = useState('overview');
  const [sel, setSel] = useState(null), [q, setQ] = useState(''), [tf, setTf] = useState(''), [en, setEn] = useState(null), [nq, setNq] = useState(''), [pv, setPv] = useState(null);
  const [ed, setEd] = useState(null), [tq, setTq] = useState(''), [ts, setTs] = useState('open'), [pre, setPre] = useState(null), [pf, setPf] = useState(''), [ps, setPs] = useState('activity'), [pview, setPview] = useState('grid'); // ed: { k, id } open in the edit drawer; pre: person to assign to
  useTick();
  const running = s?.tasks.find((t) => t.assignee === s.me.id && t.sessions.some((x) => !x.e));
  useIdle(!!running, act);
  if (!s) return <Loader />;
  const now = Date.now() + s.skew, d0 = dayStart(now), today = ymd(now), { me, users, reports, teams, announcements, meetings, reminders } = s;
  const all = s.tasks, projects = s.projects || [], notes = s.notes || [], files = s.files || [], missing = s.schemaMissing || [];
  const noNotes = missing.includes('notes.id'), noFiles = missing.includes('files.id'), noSup = missing.includes('tasks.supervisors'), noDesc = missing.includes('meetings.description');
  const tasks = all.filter((t) => t.assignee === me.id), breaks = s.breaks.filter((b) => b.userId === me.id);
  const staff = users.filter((u) => u.id !== me.id);
  const U = (id) => users.find((u) => u.id === id), T = (id) => teams.find((t) => t.id === id), PJ = (id) => projects.find((p) => p.id === id);
  const tk = (id) => all.filter((t) => t.assignee === id), bk = (id) => s.breaks.filter((b) => b.userId === id);
  const live = (t) => t.sessions.some((x) => !x.e), open = (t) => t.status !== 'done';
  const pri = { high: 0, medium: 1, low: 2 };
  const byPri = (a, b) => (a.status === 'done') - (b.status === 'done') || pri[a.priority] - pri[b.priority];
  const dueOf = (due) => { if (!due) return null; const [y, m, d] = due.split('-').map(Number), n = Math.round((new Date(y, m - 1, d) - d0) / DAY); return { n, label: n < 0 ? `Overdue ${-n}d` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : n < 7 ? `Due in ${n} days` : 'Due ' + dateStr(new Date(y, m - 1, d)), c: n < 0 ? 'var(--rd)' : n <= 1 ? 'var(--am)' : n < 7 ? 'var(--cy)' : undefined }; };
  const dueTag = (t) => { const du = open(t) && dueOf(t.due); return du ? <span className="tag" style={du.c ? { '--c': du.c } : undefined}><Icon n={du.n < 0 ? 'alert' : 'calendar'} size={12} />{du.label}</span> : <span className="tag">{t.due ? 'Due ' + dateStr(new Date(t.due)) : 'No deadline'}</span>; };
  // Calendar dates (YYYY-MM-DD) read as "15 Dec", with the year only when it is not this year.
  const fd = (v) => { const d = new Date(v + 'T12:00'); return d.toLocaleDateString([], d.getFullYear() === new Date(now).getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }); };
  const span = (a, b) => (a === b ? fd(a) : fd(a) + ' → ' + fd(b));
  const focusOf = (id, a = 0) => { const w = workedMs(tk(id), now, a), b = breakMs(bk(id), now, a); return w + b ? Math.round((w / (w + b)) * 100) : null; };

  // ---- Org pulse ----
  const wk0 = shift(d0, -6), prev0 = shift(d0, -13);
  const week = [...Array(7)].map((_, i) => { const a = shift(d0, i - 6); return { a, l: i === 6 ? 'Today' : new Date(a).toLocaleDateString([], { weekday: 'short' }), h: workedMs(all, now, a, shift(a, 1)) }; });
  const orgWeek = week.reduce((x, w) => x + w.h, 0), orgPrev = workedMs(all, now, prev0, wk0), trend = orgPrev ? Math.round(((orgWeek - orgPrev) / orgPrev) * 100) : null, maxW = Math.max(1, ...week.map((w) => w.h));
  const workingNow = all.filter(live), onlineN = staff.filter((u) => isOnline(u, now)).length;
  const openAll = all.filter(open), overdue = openAll.filter((t) => t.due && t.due < today), doneWeek = all.filter((t) => t.doneAt && t.doneAt >= wk0);
  const away = s.leaves.filter((l) => l.status === 'approved' && l.userId !== me.id && l.to >= today).sort((a, b) => a.from.localeCompare(b.from)), awayToday = away.filter((l) => l.from <= today);
  const atRisk = openAll.filter((t) => t.due && dueOf(t.due).n <= 2).sort((a, b) => a.due.localeCompare(b.due) || pri[a.priority] - pri[b.priority]);
  const onLeave = new Map(awayToday.map((l) => [l.userId, l]));
  const stateOf = (u) => (tk(u.id).some(live) ? 'working' : bk(u.id).some((x) => !x.e) ? 'break' : onLeave.has(u.id) ? 'leave' : isOnline(u, now) ? 'online' : 'offline');
  const status = (u) => { const k = stateOf(u), b = k === 'break' && bk(u.id).find((x) => !x.e);
    return k === 'working' ? <span className="chip in_progress">Working</span> : b ? <span className={'chip ' + (b.type === 'idle' ? 'rejected' : 'paused')}>{b.type === 'lunch' ? 'At lunch' : b.type === 'idle' ? 'Idle' : 'On break'}</span>
      : k === 'leave' ? <span className="chip done">On leave</span> : k === 'online' ? <span className="chip on">Online</span> : <span className="chip low" title={u.lastSeen ? 'Seen ' + ago(u.lastSeen, now) : 'Never signed in'}>Offline</span>; };
  const board = staff.map((u) => { const t = tk(u.id); return { u, week: workedMs(t, now, wk0), done: t.filter((x) => x.doneAt && x.doneAt >= wk0).length }; }).filter((r) => r.week || r.done).sort((a, b) => b.week - a.week || b.done - a.done).slice(0, 6), maxB = Math.max(1, ...board.map((r) => r.week));
  const feed = [
    ...all.filter((t) => t.doneAt && t.doneAt > now - 2 * DAY).map((t) => ({ at: t.doneAt, u: t.assignee, k: 'done', text: <>finished <b>{t.title}</b></> })),
    ...all.filter((t) => t.startedAt && t.startedAt > now - 2 * DAY).map((t) => ({ at: t.startedAt, u: t.assignee, k: 'start', text: <>started <b>{t.title}</b></> })),
    ...reports.filter((r) => r.createdAt > now - 2 * DAY).map((r) => ({ at: r.createdAt, u: r.userId, k: 'report', text: <>posted a report{r.title ? <>: <b>{r.title}</b></> : ''}</> })),
  ].sort((a, b) => b.at - a.at).slice(0, 9);
  const FEED_ICON = { done: ['check', 'var(--gr)'], start: ['play', 'var(--cy)'], report: ['file', 'var(--vi)'] };

  // Stacked status bar: one segment per status (fixed order and colour), a legend with counts, tooltips per segment.
  const stack = (list, legend = true) => { const n = list.length, c = Object.fromEntries(STATUS.map(([k]) => [k, list.filter((t) => t.status === k).length]));
    return <>
      <div className="stack" role="img" aria-label={STATUS.map(([k, l]) => `${l} ${c[k]}`).join(', ')}>{n ? STATUS.map(([k, l]) => c[k] > 0 && <i key={k} style={{ flexGrow: c[k], background: `var(--s-${k})` }} title={`${l}: ${c[k]} (${Math.round((c[k] / n) * 100)}%)`} />) : <i style={{ flexGrow: 1 }} className="none" />}</div>
      {legend && <div className="sleg">{STATUS.map(([k, l]) => <span key={k}><i style={{ background: `var(--s-${k})` }} />{l}<b>{c[k]}</b></span>)}</div>}
    </>; };

  // ---- My numbers ----
  const sessStart = running && running.sessions.find((x) => !x.e).s;
  const onBreak = breaks.find((b) => !b.e), idle = onBreak?.type === 'idle';
  const todayWork = workedMs(tasks, now, d0), goalPct = Math.round((todayWork / GOAL) * 100), left = Math.max(0, GOAL - todayWork);
  const sorted = [...tasks].sort(byPri), next = sorted.find(open);
  let streak = 0; for (let i = 0, a = d0; i < 366; i++, a = shift(a, -1)) { if (workedMs(tasks, now, a, shift(a, 1)) > 0) streak++; else if (i > 0) break; }
  const sup = [...(s.supervising || [])].sort(byPri);
  const allUpcoming = meetings.filter((m) => m.at + m.duration * 6e4 > now).sort((a, b) => a.at - b.at), upcoming = allUpcoming.filter((m) => m.attendees.includes(me.id));
  const nextMeet = upcoming.find((m) => m.at - now < DAY), meetIn = nextMeet && Math.round((nextMeet.at - now) / 6e4);
  // Leave the DGM decides: everyone's but their own.
  const leaveQ = s.leaves.filter((l) => l.userId !== me.id && l.status === 'pending').sort((a, b) => a.from.localeCompare(b.from));
  const leaveH = s.leaves.filter((l) => l.userId !== me.id && l.status !== 'pending').sort((a, b) => (b.decidedAt || b.createdAt) - (a.decidedAt || a.createdAt));
  const ldays = (l) => Math.round((new Date(l.to + 'T12:00') - new Date(l.from + 'T12:00')) / DAY) + 1;
  const group = (t) => (t.groupId ? all.filter((x) => x.groupId === t.groupId && x.assignee !== me.id).length : 1); // the DGM's own copy is not theirs to edit
  const tql = tq.trim().toLowerCase();
  const tfit = { open, overdue: (t) => open(t) && t.due && t.due < today, done: (t) => !open(t), all: () => true };
  const mbase = tab === 'tasks' ? all.filter((t) => t.assignee !== me.id && (!tql || [t.title, U(t.assignee)?.name, PJ(t.projectId)?.name].some((v) => v && v.toLowerCase().includes(tql)))) : [];
  const managed = mbase.filter(tfit[ts]).sort((a, b) => byPri(a, b) || b.createdAt - a.createdAt);
  const used = files.reduce((x, f) => x + f.size, 0);

  const hr = new Date(now).getHours(), greet = hr < 5 ? 'Working late' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const nav = [['overview', 'Command center', 'chart'], ['people', 'People', 'users'], ['tasks', 'Assign tasks', 'tasks'], ['approvals', 'Leave approvals', 'shield', leaveQ.length || undefined], ['projects', 'Portfolio', 'folder', projects.filter((p) => p.status === 'active').length || undefined], ['work', 'My work', 'board', tasks.filter(open).length || undefined], ['impact', 'My impact', 'flame'],
    ['notes', 'Notes', 'edit'], ['files', 'Files', 'file'], ['reminders', 'Reminders', 'alarm', reminders.filter((r) => !r.fired).length || undefined], ['meetings', 'Meetings & news', 'video', upcoming.length || undefined], ['report', 'Daily report', 'mail'], ['leave', 'Leave', 'calendar'], ['profile', 'My profile', 'users']];
  const titles = { overview: [`${greet}, ${me.name.split(' ')[0]}`, 'The whole of FutureGen at a glance: who is working, what is moving, what is at risk.'], people: ['People', 'Every employee’s progress. Open anyone for their day, or to give them a task.'], tasks: ['Assign tasks', 'Give work to people or teams, then follow and adjust it.'], approvals: ['Leave approvals', 'Decide time-off requests with the team’s workload in view.'], projects: ['Portfolio', 'Every project’s pipeline, hours and people.'], work: ['My work', running ? 'Your timer is running.' : 'Tasks the admin assigned to you.'], impact: ['My impact', 'How you contribute to FutureGen.'], notes: ['Notes', 'Private notes only you can see.'], files: ['Files', 'Your private documents and images.'], reminders: ['Reminders', 'Set your own nudges.'], meetings: ['Meetings & announcements', 'Schedule meetings and publish news for the company or a team.'], report: ['Daily report', 'Tell the team what you got done.'], leave: ['Leave', 'Request time off and see who is away. Your own leave is decided by the admin.'], profile: ['My profile', 'Your name, photo and account.'] };

  // ---- Render helpers (functions, not components: the page re-renders every second) ----
  // `mine`: the DGM's own task (timer controls). Anyone else's can be edited or deleted here.
  const taskCard = (t, mine = true) => { const isLive = live(t), pj = PJ(t.projectId), tm = T(t.teamId), u = U(t.assignee), manage = !mine && t.assignee !== me.id;
    return <div key={t.id} className={'tcard ' + (isLive ? 'run ' : '') + (open(t) && t.priority !== 'low' ? 'p-' + t.priority : '')}>
      <div className="row sp wrap"><strong>{t.title}</strong><span className="row">{!mine && <span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span>}<span className={'chip ' + t.priority}>{t.priority}</span>
        {manage && <span className="row" style={{ gap: 0 }}><button className="ico" title="Edit task" aria-label={'Edit ' + t.title} onClick={() => setEd({ k: 'task', id: t.id })}><Icon n="edit" size={15} /></button><button className="ico" title="Delete task" aria-label={'Delete ' + t.title} onClick={() => confirm(`Delete “${t.title}” for ${u?.name || 'this employee'}, with its logged time?`) && act('task/delete', { id: t.id }, 'Task deleted')}><Icon n="trash" size={15} /></button></span>}</span></div>
      {t.description && <div className="sub prose clamp" style={{ margin: '4px 0 0', fontSize: 12.5 }}>{t.description}</div>}
      <div className="row wrap" style={{ margin: '10px 0 0', gap: 6 }}>
        {!mine && <span className="row" style={{ gap: 6, marginRight: 4 }}><Avatar name={u?.name || '?'} avatar={u?.avatar} on={u && isOnline(u, now)} size={22} /><small>{u?.name || 'Removed'}</small></span>}
        {pj && <span className="tag" style={{ '--c': pj.color }}><Icon n="folder" size={12} />{pj.name}</span>}{tm && <span className="tag" style={{ '--c': tm.color }}><Icon n="users" size={12} />{tm.name}</span>}{dueTag(t)}<span className="tag" style={{ '--c': 'var(--gr)' }}>{hm(workedMs([t], now))} worked</span></div>
      {mine && open(t) && <div className="row wrap" style={{ marginTop: 10 }}>
        {!isLive && <button className="btn gr sm" onClick={() => act('task/start', { id: t.id }, 'Task started')}><Icon n="play" size={12} /> {t.sessions.length ? 'Continue' : 'Start'}</button>}
        {t.sessions.length > 0 && <button className="btn ghost sm" onClick={() => act('task/done', { id: t.id }, 'Task finished')}><Icon n="check" size={12} /> Done</button>}
        {isLive && <span className="chip in_progress" style={{ fontVariantNumeric: 'tabular-nums' }}>Running · {clock(now - sessStart)}</span>}
        <HoldControl task={t} act={act} now={now} /></div>}
    </div>; };
  const meet = (m, manage) => { const d = new Date(m.at), link = safeUrl(m.link), inv = m.attendees.includes(me.id); return (
    <div key={m.id} className="meet"><div className="cal"><small>{d.toLocaleString([], { month: 'short' }).toUpperCase()}</small><b>{d.getDate()}</b></div>
      <div style={{ flex: 1, minWidth: 0 }}><strong>{m.title}</strong><div className="sub" style={{ margin: 0, fontSize: 12 }}>{dt(m.at)} · {m.duration} min{m.teamId && T(m.teamId) ? ' · ' + T(m.teamId).name : ''} · {m.attendees.length} invited</div>{m.description && <p className="prose sub clip" style={{ margin: '6px 0 0', fontSize: 13 }}>{m.description}</p>}
        {manage && inv && <span className="tag" style={{ '--c': 'var(--cy)', marginTop: 6 }}><Icon n="check" size={12} />You’re invited</span>}</div>
      {(inv || !manage) && link && <a className="btn sm" href={link} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>Join</a>}
      {manage && <span className="row" style={{ gap: 0 }}><button className="ico" title="Edit meeting" aria-label={'Edit ' + m.title} onClick={() => setEd({ k: 'meeting', id: m.id })}><Icon n="edit" size={15} /></button><button className="ico" title="Cancel meeting" aria-label={'Cancel ' + m.title} onClick={() => confirm(`Cancel “${m.title}”? Attendees are not notified.`) && act('meeting/delete', { id: m.id }, 'Meeting cancelled')}><Icon n="trash" size={15} /></button></span>}</div>); };
  // A leave request with what the decision affects: the person's open tasks due while away, and who else is off then.
  const leaveRow = (l, full = true) => { const u = U(l.userId), n = ldays(l), pend = l.status === 'pending';
    const clash = pend ? all.filter((t) => t.assignee === l.userId && open(t) && t.due && t.due >= l.from && t.due <= l.to) : [];
    const also = pend ? s.leaves.filter((x) => x.userId !== l.userId && x.status === 'approved' && x.from <= l.to && x.to >= l.from) : [];
    const st = Math.round((new Date(l.from + 'T12:00') - new Date(today + 'T12:00')) / DAY), when = l.to < today ? 'past' : st <= 0 ? 'under way' : st === 1 ? 'starts tomorrow' : `starts in ${st} days`;
    return <div key={l.id} className="tcard">
      <div className="row sp wrap" style={{ alignItems: 'flex-start' }}><div className="row" style={{ flex: '1 1 240px', minWidth: 0, alignItems: 'flex-start' }}><Avatar name={u?.name || '?'} avatar={u?.avatar} on={u && isOnline(u, now)} size={36} /><div style={{ minWidth: 0 }}><strong>{u?.name || 'Removed'}</strong>
        <div className="row wrap" style={{ gap: 6, marginTop: 4 }}><span className="tag" style={{ '--c': pend && st <= 2 && l.to >= today ? 'var(--am)' : 'var(--cy)' }}><Icon n="calendar" size={12} />{span(l.from, l.to)}</span><small style={{ color: 'var(--mu)' }}>{n} day{n === 1 ? '' : 's'}{l.status !== 'rejected' && ' · ' + when}</small></div>
        {l.reason && <div className="sub prose clamp" style={{ margin: '6px 0 0', fontSize: 13 }}>{l.reason}</div>}
        <small style={{ display: 'block', marginTop: 4, color: 'var(--mu3)' }}>{l.decidedAt ? `${l.status === 'approved' ? 'Approved' : 'Rejected'} ${ago(l.decidedAt, now)}` : l.createdAt ? 'Requested ' + ago(l.createdAt, now) : ''}</small></div></div>
        <div className="row" style={{ gap: 4, marginLeft: 'auto' }}>{pend ? <><button className="btn gr sm" onClick={() => act('leave/decide', { id: l.id, status: 'approved' }, 'Leave approved')}>Approve</button><button className="btn rd sm" onClick={() => act('leave/decide', { id: l.id, status: 'rejected' }, 'Leave rejected')}>Reject</button></> : <span className={'chip ' + l.status}>{l.status}</span>}
          {full && <><button className="ico" title="Edit leave" aria-label="Edit leave request" onClick={() => setEd({ k: 'leave', id: l.id })}><Icon n="edit" size={15} /></button><button className="ico" title="Delete leave" aria-label="Delete leave request" onClick={() => confirm(`Delete ${u?.name || 'this'}’s leave request?`) && act('leave/delete', { id: l.id }, 'Leave request deleted')}><Icon n="trash" size={15} /></button></>}</div></div>
      {(clash.length > 0 || also.length > 0) && <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
        {clash.length > 0 && <span className="tag" style={{ '--c': 'var(--am)' }} title={clash.map((t) => `${t.title} (due ${fd(t.due)})`).join('\n')}><Icon n="alert" size={12} />{clash.length} open task{clash.length === 1 ? '' : 's'} due while away</span>}
        {also.length > 0 && <span className="tag" style={{ '--c': 'var(--cy)' }}><Icon n="users" size={12} />Also away: {[...new Set(also.map((x) => U(x.userId)?.name || 'someone'))].join(', ')}</span>}</div>}
    </div>; };
  const spark = (id) => { const h = [...Array(7)].map((_, i) => { const a = shift(d0, i - 6); return workedMs(tk(id), now, a, shift(a, 1)); }), mx = Math.max(GOAL, ...h);
    return <div className="spark" aria-hidden="true">{h.map((v, i) => <i key={i} className={i === 6 ? 'now' : ''} style={{ height: Math.max(2, (v / mx) * 28) }} title={hm(v)} />)}</div>; };
  // Per-person numbers, computed once per render and shared by the cards, the table and sorting.
  const PM = new Map(), pm = (u) => { let r = PM.get(u.id); if (!r) { const t = tk(u.id); r = { t, wt: workedMs(t, now, d0), ww: workedMs(t, now, wk0), done: t.filter((x) => x.status === 'done').length, op: t.filter(open).length, od: t.filter((x) => open(x) && x.due && x.due < today).length, cur: t.find(live), f: focusOf(u.id, d0), tm: teams.filter((x) => x.members.includes(u.id)), st: stateOf(u) }; PM.set(u.id, r); } return r; };
  const seen = (u) => (isOnline(u, now) ? 'Online now' : u.lastSeen ? 'Seen ' + ago(u.lastSeen, now) : 'Never signed in');
  const personCard = (u) => { const { t, wt, ww, done, op, od, cur, f, tm, st } = pm(u), lv = onLeave.get(u.id);
    return <button key={u.id} className={'pcard' + (st === 'working' ? ' live' : st === 'leave' ? ' away' : '')} onClick={() => setSel(u.id)}>
      <div className="row sp" style={{ alignItems: 'flex-start' }}><div className="row" style={{ minWidth: 0, flex: 1 }}><Avatar name={u.name} avatar={u.avatar} on={isOnline(u, now)} size={42} /><div style={{ minWidth: 0 }}><strong className="ell">{u.name}{u.role === 'dgm' && <span className="chip dgm" style={{ marginLeft: 6 }}>DGM</span>}</strong><small className="ell">{cur ? '▶ ' + cur.title : lv ? 'On leave · back after ' + fd(lv.to) : tm.length ? tm.map((x) => x.name).join(', ') : u.email}</small></div></div>{status(u)}</div>
      <div className="row sp" style={{ marginTop: 16, fontSize: 12 }}><span style={{ color: 'var(--mu)' }}>Today</span><b>{hm(wt)} <small style={{ color: 'var(--mu2)', fontWeight: 600 }}>/ 8h</small></b></div>
      <div className="bar" style={{ marginTop: 6 }}><i style={{ width: Math.min(100, (wt / GOAL) * 100) + '%' }} /></div>
      <div className="row sp" style={{ marginTop: 14, alignItems: 'flex-end' }}>
        <div className="pnums"><span><b>{hrs(ww)}h</b>7 days</span><span><b>{done}/{t.length}</b>done</span><span><b>{f == null ? '—' : f + '%'}</b>focus</span></div>{spark(u.id)}</div>
      <div className="pfoot">{od > 0 && <span className="tag" style={{ '--c': 'var(--rd)' }}><Icon n="alert" size={12} />{od} overdue</span>}{op > 0 && <span className="tag"><Icon n="tasks" size={12} />{op} open</span>}
        <small>{cur ? <span className="mono">{clock(now - cur.sessions.find((x) => !x.e).s)}</span> : seen(u)}</small></div>
    </button>; };
  const personTable = () => <div className="card ptable"><table>
    <thead><tr><th>Person</th><th>Status</th><th>Working on</th><th>Today</th><th>7 days</th><th>Done</th><th>Overdue</th><th>Focus</th><th>Last seen</th></tr></thead>
    <tbody>{shown.map((u) => { const r = pm(u); return <tr key={u.id} onClick={() => setSel(u.id)}>
      <td><div className="row" style={{ gap: 10, minWidth: 0 }}><Avatar name={u.name} avatar={u.avatar} on={isOnline(u, now)} size={30} /><div style={{ minWidth: 0 }}><button className="lnk ell" onClick={(e) => { e.stopPropagation(); setSel(u.id); }}>{u.name}</button><small className="ell" style={{ color: 'var(--mu)', fontSize: 11.5 }}>{r.tm.map((x) => x.name).join(', ') || u.email}</small></div></div></td>
      <td>{status(u)}</td><td><span className="ell" style={{ maxWidth: 220 }}>{r.cur ? r.cur.title : <span style={{ color: 'var(--mu2)' }}>—</span>}</span></td>
      <td className="num"><b>{hm(r.wt)}</b><span className="bar" style={{ display: 'block', marginTop: 5, height: 5, width: 72 }}><i style={{ width: Math.min(100, (r.wt / GOAL) * 100) + '%' }} /></span></td>
      <td className="num">{hrs(r.ww)}h</td><td className="num">{r.done}/{r.t.length}</td><td className="num">{r.od ? <span className="chip rejected">{r.od}</span> : <span style={{ color: 'var(--mu2)' }}>0</span>}</td>
      <td className="num">{r.f == null ? '—' : r.f + '%'}</td><td className="num" style={{ color: 'var(--mu)' }}>{isOnline(u, now) ? 'Now' : u.lastSeen ? ago(u.lastSeen, now) : 'Never'}</td></tr>; })}</tbody></table></div>;

  // ---- My impact (computed only on that tab) ----
  const impact = () => {
    const dow = (new Date(d0).getDay() + 6) % 7, first = shift(d0, -dow - 77); // Monday, 11 weeks before this week's Monday
    const days = [...Array(84)].map((_, i) => { const a = shift(first, i); return { a, h: a > d0 ? null : workedMs(tasks, now, a, shift(a, 1)) }; });
    const lvl = (h) => (h == null ? 'fut' : !h ? 'l0' : h < 2 * 36e5 ? 'l1' : h < 4 * 36e5 ? 'l2' : h < 6 * 36e5 ? 'l3' : 'l4');
    const weeks = [...Array(12)].map((_, i) => { const a = shift(first, i * 7); return { a, h: workedMs(tasks, now, a, shift(a, 7)) }; }), maxWk = Math.max(GOAL, ...weeks.map((w) => w.h));
    const total = weeks.reduce((x, w) => x + w.h, 0), done = tasks.filter((t) => t.status === 'done'), withDue = done.filter((t) => t.due), onTime = withDue.filter((t) => t.doneAt < shift(dayStart(new Date(t.due + 'T12:00').getTime()), 1)).length;
    const onTimePct = withDue.length ? Math.round((onTime / withDue.length) * 100) : null, myWeek = workedMs(tasks, now, wk0), share = orgWeek ? Math.round((myWeek / orgWeek) * 100) : 0;
    const byProj = [...new Set(tasks.map((t) => t.projectId || ''))].map((id) => ({ p: PJ(id), id, h: workedMs(tasks.filter((t) => (t.projectId || '') === id), now), n: tasks.filter((t) => (t.projectId || '') === id && t.status === 'done').length })).filter((x) => x.h || x.n).sort((a, b) => b.h - a.h), maxP = Math.max(1, ...byProj.map((x) => x.h));
    const allHours = workedMs(tasks, now), reportsN = reports.filter((r) => r.userId === me.id).length;
    const badges = [['First delivery', 'check', done.length >= 1, 'Finish a task'], ['Ten delivered', 'target', done.length >= 10, `${done.length}/10 tasks`], ['50 hours', 'clock', allHours >= 50 * 36e5, `${hrs(allHours)}/50 h`], ['On-time pro', 'shield', onTimePct != null && onTimePct >= 90 && withDue.length >= 5, onTimePct == null ? 'No deadlines yet' : `${onTimePct}% on time`], ['Five-day streak', 'flame', streak >= 5, `${streak}/5 days`], ['Storyteller', 'file', reportsN >= 10, `${reportsN}/10 reports`]];
    return <>
      <div className="card impact-hero"><div><div className="sub" style={{ margin: 0 }}>Your contribution to FutureGen</div><h2 className="big">{hrs(total)}<small>hours in 12 weeks</small></h2>
        <p className="sub" style={{ margin: 0 }}>This week you logged <b style={{ color: 'var(--hi)' }}>{hm(myWeek)}</b>, <b style={{ color: 'var(--hi)' }}>{share}%</b> of all hours across the company.</p></div>
        <div className="pills" style={{ margin: 0 }}>{streak > 1 && <span className="pill" style={{ '--c': 'var(--am)' }}><Icon n="flame" size={13} />{streak}-day streak</span>}<span className="pill" style={{ '--c': 'var(--gr)' }}><Icon n="check" size={13} />{done.length} delivered</span>{onTimePct != null && <span className="pill" style={{ '--c': 'var(--cy)' }}><Icon n="target" size={13} />{onTimePct}% on time</span>}</div></div>
      <div className="grid g4" style={{ marginBottom: 20 }}>
        <Stat label="Hours this week" value={hm(myWeek)} icon="clock" c="var(--vi)" hint={`${share}% of company hours`} pct={(myWeek / (5 * GOAL)) * 100} />
        <Stat label="Tasks delivered" value={done.length} icon="check" c="var(--gr)" hint={`${done.filter((t) => t.doneAt >= wk0).length} in the last 7 days`} pct={tasks.length ? (done.length / tasks.length) * 100 : 0} />
        <Stat label="On-time delivery" value={onTimePct == null ? '—' : onTimePct + '%'} icon="target" c="var(--cy)" hint={withDue.length ? `${onTime} of ${withDue.length} with a deadline` : 'No deadlines met yet'} pct={onTimePct ?? 0} />
        <Stat label="Streak" value={`${streak} day${streak === 1 ? '' : 's'}`} icon="flame" c="var(--am)" hint={`${days.filter((d) => d.h).length} active days in 12 weeks`} />
      </div>
      <div className="card heatc"><div className="row sp wrap"><h2 style={{ margin: 0 }}>Contribution map · 12 weeks</h2><div className="hleg">Less{['l0', 'l1', 'l2', 'l3', 'l4'].map((l) => <i key={l} className={l} />)}More</div></div>
        <div className="heat"><div className="hdays"><span>Mon</span><span /><span>Wed</span><span /><span>Fri</span><span /><span>Sun</span></div>
          <div className="hgrid">{days.map((d) => <i key={d.a} className={lvl(d.h) + (d.a === d0 ? ' now' : '')} title={d.h == null ? '' : `${new Date(d.a).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.h ? hm(d.h) : 'no time logged'}`} />)}</div></div>
        <div className="hmonths">{weeks.map((w, i) => <span key={w.a}>{i % 2 === 0 ? new Date(w.a).toLocaleDateString([], { day: 'numeric', month: 'short' }) : ''}</span>)}</div></div>
      <div className="grid g2">
        <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Weekly hours</h2><span className="chip low">{hrs(total / 12)}h avg</span></div>
          <div className="wk wk12" style={{ marginTop: 18 }}>{weeks.map((w, i) => <div key={w.a} className={(i === 11 ? 'today ' : '') + (w.h >= 5 * GOAL ? 'met' : '')} title={`Week of ${dateStr(w.a)}: ${hm(w.h)}`}><small>{w.h ? hrs(w.h) : ''}</small><i style={{ height: Math.round((w.h / maxWk) * 110) + 'px' }} />{i === 11 ? 'Now' : new Date(w.a).toLocaleDateString([], { day: 'numeric', month: 'short' })}</div>)}</div>
          <div className="wleg"><span><i />Hours that week</span><span><i className="met" />40h+ week</span></div></div>
        <div className="card"><h2>Where your time goes</h2>{byProj.map((x) => <div key={x.id || 'none'} style={{ marginBottom: 14 }}><div className="row sp"><span>{x.p ? <span className="tag" style={{ '--c': x.p.color }}><Icon n="folder" size={12} />{x.p.name}</span> : <span className="tag">No project</span>}</span><span style={{ fontSize: 12.5 }}><b>{hm(x.h)}</b> <span style={{ color: 'var(--mu)' }}>· {x.n} done</span></span></div><div className="bar" style={{ marginTop: 6 }}><i style={{ width: (x.h / maxP) * 100 + '%' }} /></div></div>)}{!byProj.length && <div className="empty">Start a task to see your contribution by project.</div>}</div>
      </div>
      <div className="card"><h2>Milestones</h2><div className="badges">{badges.map(([l, ic, ok, hint]) => <div key={l} className={'badge' + (ok ? ' on' : '')}><span className="kico" style={{ '--c': ok ? 'var(--am)' : 'var(--mu2)' }}><Icon n={ok ? ic : 'lock'} size={16} /></span><div><strong>{l}</strong><small>{ok ? 'Unlocked' : hint}</small></div></div>)}</div></div>
      <div className="card"><h2>Recent deliveries</h2>{[...done].sort((a, b) => b.doneAt - a.doneAt).slice(0, 6).map((t) => <div key={t.id} className="duerow"><div style={{ minWidth: 0 }}><strong>{t.title}</strong><small style={{ color: 'var(--mu)' }}>{PJ(t.projectId)?.name || 'No project'} · {hm(workedMs([t], now))} worked</small></div><span className="tag" style={{ '--c': 'var(--gr)' }}><Icon n="check" size={12} />{dateStr(t.doneAt)}</span></div>)}{!done.length && <div className="empty">Your finished tasks will show here.</div>}</div>
    </>; };

  // ---- Files ----
  const getFile = async (f, preview) => {
    try {
      const { file } = await api('file/get', { id: f.id }); const bin = atob(file.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const img = PREVIEW_RE.test(file.type), url = URL.createObjectURL(new Blob([u8], { type: img ? file.type : 'application/octet-stream' }));
      if (preview && img) { if (pv) URL.revokeObjectURL(pv.url); setPv({ name: file.name, url }); return; }
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { flash(e.message, true); }
  };
  const closePv = () => { if (pv) URL.revokeObjectURL(pv.url); setPv(null); };

  const exportCsv = () => {
    const csv = toCsv([['Name', 'Email', 'Role', 'Hours today', 'Hours 7 days', 'Tasks done', 'Tasks total', 'Overdue', 'Focus % today'],
      ...staff.map((u) => { const t = tk(u.id); return [u.name, u.email, u.role, hrs(workedMs(t, now, d0)), hrs(workedMs(t, now, wk0)), t.filter((x) => x.status === 'done').length, t.length, t.filter((x) => open(x) && x.due && x.due < today).length, focusOf(u.id, d0) ?? '']; })]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `futuregen-progress-${today}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); flash('Progress exported'); };

  const ql = q.trim().toLowerCase();
  const pbase = tab === 'people' ? staff.filter((u) => (!ql || u.name.toLowerCase().includes(ql) || u.email.toLowerCase().includes(ql)) && (!tf || T(tf)?.members.includes(u.id))) : [];
  const PSORT = { activity: (a, b) => PRANK[pm(a).st] - PRANK[pm(b).st] || pm(b).wt - pm(a).wt, today: (a, b) => pm(b).wt - pm(a).wt, week: (a, b) => pm(b).ww - pm(a).ww, overdue: (a, b) => pm(b).od - pm(a).od || pm(b).op - pm(a).op, name: () => 0 };
  const shown = pbase.filter((u) => !pf || pm(u).st === pf).sort((a, b) => PSORT[ps](a, b) || a.name.localeCompare(b.name));
  const su = sel && U(sel);
  const nl = nq.trim().toLowerCase(), shownNotes = notes.filter((n) => !nl || n.title.toLowerCase().includes(nl) || n.body.toLowerCase().includes(nl)).sort((a, b) => b.pinned - a.pinned || b.updatedAt - a.updatedAt);
  const editing = en && notes.find((n) => n.id === en);

  return (
    <>
      <Shell brand="FutureGen Command" nav={nav} tab={tab} setTab={setTab} me={me} logout={logout} notifs={s.notifs} act={act} now={now} title={titles[tab][0]} sub={titles[tab][1]} toasts={toasts}>
        {tab === 'overview' && <>
          <div className="card cmd">
            <div className="cmd-l"><span className="eyebrow"><i className="pulse" />Live · {new Date(now).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</span>
              <h2 className="big">{workingNow.length}<small>{workingNow.length === 1 ? 'person' : 'people'} working right now</small></h2>
              <div className="pills" style={{ margin: 0 }}>
                <span className="pill" style={{ '--c': 'var(--gr)' }}><Icon n="users" size={13} />{onlineN}/{staff.length} online</span>
                {trend != null && <span className="pill" style={{ '--c': trend >= 0 ? 'var(--gr)' : 'var(--rd)' }}><Icon n="chart" size={13} />{trend >= 0 ? '▲' : '▼'} {Math.abs(trend)}% hours vs last week</span>}
                {overdue.length > 0 && <span className="pill" style={{ '--c': 'var(--rd)' }}><Icon n="alert" size={13} />{overdue.length} overdue</span>}
                {awayToday.length > 0 && <span className="pill" style={{ '--c': 'var(--am)' }}><Icon n="calendar" size={13} />{awayToday.length} on leave today</span>}
              </div></div>
            <div className="cmd-r">{workingNow.slice(0, 5).map((t) => { const u = U(t.assignee); return u && <button key={t.id} className="livebar" onClick={() => setSel(u.id)}><Avatar name={u.name} avatar={u.avatar} on size={28} /><span style={{ minWidth: 0 }}><strong className="ell">{u.name}</strong><small className="ell">{t.title}</small></span><span className="mono">{clock(now - t.sessions.find((x) => !x.e).s)}</span></button>; })}
              {!workingNow.length && <div className="empty" style={{ padding: 20 }}>Nobody has a timer running.</div>}
              {workingNow.length > 5 && <button className="lnk" style={{ fontSize: 12 }} onClick={() => setTab('people')}>+{workingNow.length - 5} more working</button>}</div>
          </div>
          <div className="grid g4" style={{ marginBottom: 20 }}>
            <Stat label="Hours today" value={hrs(workedMs(all, now, d0)) + 'h'} icon="clock" c="var(--vi)" hint={`${hrs(orgWeek)}h in the last 7 days`} pct={staff.length ? (workedMs(all, now, d0) / (staff.length * GOAL)) * 100 : 0} />
            <Stat label="Delivered · 7 days" value={doneWeek.length} icon="check" c="var(--gr)" hint={`${openAll.length} open tasks`} />
            <Stat label="In progress" value={all.filter((t) => t.status === 'in_progress').length} icon="zap" c="var(--cy)" hint={`${all.filter((t) => t.status === 'paused').length} paused`} />
            <Stat label="Overdue" value={overdue.length} icon="alert" c="var(--rd)" hint={`${atRisk.length - overdue.length} more due within 2 days`} />
          </div>
          <div className="grid g2">
            <div>
              <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Company hours · 7 days</h2><span className="chip low">{hrs(orgWeek)}h</span></div>
                <div className="wk" style={{ marginTop: 18 }}>{week.map((w) => <div key={w.a} className={w.a === d0 ? 'today' : ''} title={`${w.l}: ${hm(w.h)}`}><small>{w.h ? hrs(w.h) : ''}</small><i style={{ height: Math.max(3, Math.round((w.h / maxW) * 110)) + 'px' }} />{w.l}</div>)}</div></div>
              <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Task pipeline</h2><small style={{ color: 'var(--mu)' }}>{all.length} tasks</small></div><div style={{ marginTop: 16 }}>{stack(all)}</div></div>
              <div className="card"><h2>Live activity</h2>{feed.map((e, i) => { const u = U(e.u), [ic, c] = FEED_ICON[e.k]; return <div key={i} className="feed"><span className="kico" style={{ '--c': c, width: 30, height: 30 }}><Icon n={ic} size={14} /></span><div style={{ minWidth: 0, flex: 1 }}><span className="clip"><b>{u?.name || 'Someone'}</b> {e.text}</span></div><small>{ago(e.at, now)}</small></div>; })}{!feed.length && <div className="empty">No activity in the last 48 hours.</div>}</div>
            </div>
            <div>
              {leaveQ.length > 0 && <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Needs your decision</h2><button className="lnk" style={{ fontSize: 12 }} onClick={() => setTab('approvals')}>All {leaveQ.length} →</button></div>
                <div style={{ marginTop: 14 }}>{leaveQ.slice(0, 3).map((l) => leaveRow(l, false))}</div></div>}
              <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Top contributors · 7 days</h2><button className="btn ghost sm" onClick={exportCsv}><Icon n="dl" size={14} /> CSV</button></div>
                <div style={{ marginTop: 14 }}>{board.map((r, i) => <button key={r.u.id} className="lead" onClick={() => setSel(r.u.id)}><span className={'rank r' + (i + 1)}>{i + 1}</span><Avatar name={r.u.name} avatar={r.u.avatar} on={isOnline(r.u, now)} size={30} /><span style={{ flex: 1, minWidth: 0 }}><span className="row sp"><strong className="ell">{r.u.name}</strong><span style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}><b>{hm(r.week)}</b> <span style={{ color: 'var(--mu)' }}>· {r.done} done</span></span></span><span className="bar" style={{ display: 'block', marginTop: 6, height: 6 }}><i style={{ width: (r.week / maxB) * 100 + '%' }} /></span></span></button>)}{!board.length && <div className="empty">No time logged this week yet.</div>}</div></div>
              <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>At risk</h2><span className={'chip ' + (overdue.length ? 'rejected' : 'low')}>{atRisk.length}</span></div>
                <div style={{ marginTop: 14 }}>{atRisk.slice(0, 6).map((t) => { const u = U(t.assignee); return <div key={t.id} className="duerow"><div className="row" style={{ minWidth: 0, gap: 10 }}><Avatar name={u?.name || '?'} avatar={u?.avatar} size={26} /><div style={{ minWidth: 0 }}><strong>{t.title}</strong><small style={{ color: 'var(--mu)' }}>{u?.name || 'Removed'} · {t.status.replace('_', ' ')}{PJ(t.projectId) ? ' · ' + PJ(t.projectId).name : ''}</small></div></div>{dueTag(t)}</div>; })}{!atRisk.length && <div className="empty">Nothing overdue or due in the next 2 days.</div>}</div></div>
              <div className="card"><h2>Who’s away</h2>{away.slice(0, 5).map((l) => <div key={l.id} className="duerow"><span className="row" style={{ gap: 10 }}><Avatar name={U(l.userId)?.name || '?'} avatar={U(l.userId)?.avatar} size={26} /><strong>{U(l.userId)?.name || 'Removed'}</strong></span><span className="tag" style={{ '--c': l.from <= today ? 'var(--am)' : 'var(--cy)' }}><Icon n="calendar" size={12} />{l.from <= today ? 'Back after ' + fd(l.to) : span(l.from, l.to)}</span></div>)}{!away.length && <div className="empty">Everyone is in.</div>}</div>
            </div>
          </div></>}

        {tab === 'people' && <>
          <div className="fchips" role="group" aria-label="Filter by status">{PSTATE.map(([k, l]) => <button key={k} className={'fchip' + (pf === k ? ' on' : '')} aria-pressed={pf === k} onClick={() => setPf(k)}>{k && <i className={'dot ' + k} />}{l}<b>{k ? pbase.filter((u) => pm(u).st === k).length : pbase.length}</b></button>)}</div>
          <div className="row wrap filters"><div className="search"><Icon n="search" size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or email" aria-label="Search people" /></div>
            <select value={tf} onChange={(e) => setTf(e.target.value)} aria-label="Filter by team"><option value="">All teams</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <select value={ps} onChange={(e) => setPs(e.target.value)} aria-label="Sort people"><option value="activity">Sort: live activity</option><option value="today">Sort: hours today</option><option value="week">Sort: hours, 7 days</option><option value="overdue">Sort: most overdue</option><option value="name">Sort: name</option></select>
            <div className="vt" role="group" aria-label="View">{[['grid', 'Cards'], ['list', 'Table']].map(([k, l]) => <button key={k} className={'ico' + (pview === k ? ' on' : '')} title={l} aria-label={l + ' view'} aria-pressed={pview === k} onClick={() => setPview(k)}><Icon n={k} size={15} /></button>)}</div>
            <button className="btn ghost sm" onClick={exportCsv}><Icon n="dl" size={14} /> CSV</button><small style={{ color: 'var(--mu)', marginLeft: 'auto' }}>{shown.length} of {staff.length}</small></div>
          {shown.length > 0 && (pview === 'grid' ? <div className="grid g3">{shown.map(personCard)}</div> : personTable())}
          {!shown.length && <div className="empty">{!staff.length ? 'No employees yet.' : pf && pbase.length ? 'Nobody is in that state right now.' : 'Nobody matches that search.'}</div>}</>}

        {tab === 'tasks' && <>
          <TaskForm key={pre || 'new'} act={act} users={staff} teams={teams} projects={projects} noSup={noSup} assignees={pre ? [pre] : []} />
          <p className="sub" style={{ fontSize: 12, margin: '-6px 0 26px' }}>Everyone you assign is notified. Your own tasks come from the admin.</p>
          <h2>Tasks you manage</h2>
          <div className="fchips" role="group" aria-label="Filter by status">{TSTATE.map(([k, l]) => <button key={k} className={'fchip' + (ts === k ? ' on' : '')} aria-pressed={ts === k} onClick={() => setTs(k)}>{l}<b>{mbase.filter(tfit[k]).length}</b></button>)}</div>
          <div className="row wrap filters"><div className="search"><Icon n="search" size={15} /><input value={tq} onChange={(e) => setTq(e.target.value)} placeholder="Search task, person or project" aria-label="Search tasks" /></div>
            <small style={{ color: 'var(--mu)', marginLeft: 'auto' }}>{managed.length} task{managed.length === 1 ? '' : 's'}</small></div>
          <div className="grid g2 even tgrid">{managed.slice(0, 60).map((t) => taskCard(t, false))}</div>{managed.length > 60 && <div className="empty" style={{ padding: 14 }}>Showing 60 of {managed.length}. Search to narrow it down.</div>}
          {!managed.length && <div className="empty">{tql ? 'No task matches that search.' : ts === 'overdue' ? 'Nothing overdue.' : 'No tasks here yet.'}</div>}</>}

        {tab === 'approvals' && <div className="grid g2 even">
          <div><h2>Waiting for you · {leaveQ.length}</h2>{leaveQ.map((l) => leaveRow(l))}{!leaveQ.length && <div className="empty">No pending requests. You’re all caught up.</div>}</div>
          <div><h2>Decided · {leaveH.length}</h2>{leaveH.slice(0, 40).map((l) => leaveRow(l))}{!leaveH.length && <div className="empty">No decided requests yet.</div>}</div></div>}

        {tab === 'projects' && (projects.length ? <div className="grid g2 even">{[...projects].sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.createdAt - a.createdAt).map((p) => { const pt = all.filter((t) => t.projectId === p.id), done = pt.filter((t) => t.status === 'done').length, ppl = [...new Set([...p.members, ...p.teams.flatMap((id) => T(id)?.members || [])])], late = p.due && p.status !== 'done' && p.due < today, od = pt.filter((t) => open(t) && t.due && t.due < today).length;
          return <div className="card proj" key={p.id} style={{ '--c': p.color }}>
            <div className="row sp wrap"><span className="tag" style={{ '--c': p.color, fontSize: 14 }}><Icon n="folder" size={14} />{p.name}</span><span className="row"><span className={'chip ' + p.status}>{p.status.replace('_', ' ')}</span>{p.due && <span className={'chip ' + (late ? 'rejected' : 'low')}>{late ? 'Overdue · ' : 'Due '}{fd(p.due)}</span>}</span></div>
            {p.description && <p className="prose sub clamp" style={{ margin: '10px 0 0' }}>{p.description}</p>}
            <div className="pstats"><span><b>{pt.length ? Math.round((done / pt.length) * 100) : 0}%</b>complete</span><span><b>{hm(workedMs(pt, now))}</b>logged</span><span><b>{hm(workedMs(pt, now, wk0))}</b>this week</span><span><b>{ppl.length}</b>people</span>{od > 0 && <span style={{ color: 'var(--rd)' }}><b style={{ color: 'inherit' }}>{od}</b>overdue</span>}</div>
            {stack(pt)}
            <div className="row wrap" style={{ marginTop: 14, gap: 6 }}>{p.teams.map((id) => T(id) && <span key={id} className="tag" style={{ '--c': T(id).color }}><Icon n="users" size={12} />{T(id).name}</span>)}
              {ppl.slice(0, 8).map((id) => U(id) && <span key={id} title={U(id).name} style={{ cursor: 'pointer' }} onClick={() => setSel(id)}><Avatar name={U(id).name} avatar={U(id).avatar} on={isOnline(U(id), now)} size={26} /></span>)}{ppl.length > 8 && <small>+{ppl.length - 8}</small>}</div>
            {pt.filter(open).length > 0 && <details><summary>Open tasks · {pt.filter(open).length}</summary><div style={{ marginTop: 10 }}>{pt.filter(open).sort(byPri).map((t) => taskCard(t, t.assignee === me.id))}</div></details>}
          </div>; })}</div> : <div className="empty">No projects yet.</div>)}

        {tab === 'work' && <>
          <div className="card hero">
            <div className={'ring ' + (running ? 'live ' : '') + (goalPct >= 100 ? 'met' : '')}>
              <svg width="190" height="190" viewBox="0 0 190 190"><defs><linearGradient id="g"><stop offset="0" stopColor="#2EE59D" /><stop offset="1" stopColor="#4CC9F0" /></linearGradient></defs>
                <circle className="bg" cx="95" cy="95" r="80" /><circle className="fg" cx="95" cy="95" r="80" strokeDasharray={2 * Math.PI * 80} strokeDashoffset={2 * Math.PI * 80 * (1 - Math.min(1, todayWork / GOAL))} /></svg>
              <div className="in"><div><div className={'timer ' + (running ? 'go' : onBreak ? 'pz' : '')}>{clock(running ? now - sessStart : onBreak ? now - onBreak.s : 0)}</div><small>{running ? 'current session' : onBreak ? (idle ? 'idle' : onBreak.type) : 'not running'}</small><em>{goalPct >= 100 ? '✓ goal met' : `${goalPct}% of 8h`}</em></div></div>
            </div>
            <div style={{ flex: 1, minWidth: 'min(260px, 100%)' }}>
              <div className="pills">
                {nextMeet && <span className="pill" style={{ '--c': 'var(--cy)' }}><Icon n="video" size={13} />{meetIn <= 0 ? 'Meeting now' : meetIn < 60 ? `Meeting in ${meetIn} min` : `Meeting at ${time(nextMeet.at)}`}: {nextMeet.title}{meetIn < 15 && safeUrl(nextMeet.link) && <a href={safeUrl(nextMeet.link)} target="_blank" rel="noopener noreferrer">Join</a>}</span>}
                {goalPct >= 100 ? <span className="pill" style={{ '--c': 'var(--gr)' }}><Icon n="check" size={13} />Daily goal reached</span> : <span className="pill" style={{ '--c': running ? 'var(--gr)' : 'var(--mu)' }}><Icon n="target" size={13} />{hm(left)} to your 8h goal{running && ` · on pace for ${time(now + left)}`}</span>}
                {streak > 1 && <span className="pill" style={{ '--c': 'var(--am)' }}><Icon n="flame" size={13} />{streak}-day streak</span>}
              </div>
              <div className="sub" style={{ margin: '0 0 4px' }}>{running ? 'Working on' : 'Status'}</div>
              <h2 style={{ fontSize: 24 }}>{running ? running.title : onBreak ? (onBreak.type === 'lunch' ? 'At lunch' : idle ? 'Auto-paused (idle)' : 'On a break') : 'No task running'}</h2>
              {running && <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>{PJ(running.projectId) && <span className="tag" style={{ '--c': PJ(running.projectId).color }}><Icon n="folder" size={12} />{PJ(running.projectId).name}</span>}<span className="tag"><Icon n="play" size={11} />Started {time(sessStart)}</span>{dueTag(running)}</div>}
              {running?.pauseAt && <div className="sub" style={{ margin: '6px 0 0' }}>Pauses automatically at {time(running.pauseAt)}</div>}
              <div className="row wrap" style={{ marginTop: 16 }}>
                {running && <>
                  <button className="btn am" onClick={() => act('task/break', { type: 'lunch' }, 'Lunch started — timer paused')}><Icon n="coffee" size={15} /> Lunch</button>
                  <button className="btn am" onClick={() => act('task/break', { type: 'break' }, 'Break started — timer paused')}><Icon n="clock" size={15} /> Break</button>
                  <button className="btn ghost" onClick={() => act('task/done', { id: running.id }, 'Task finished')}><Icon n="check" size={14} /> Finish task</button></>}
                {onBreak && <button className="btn gr" onClick={() => act('task/resume', {}, 'Welcome back — timer running')}><Icon n="play" size={13} /> I’m back</button>}
                {!running && !onBreak && (next ? <button className="btn gr qstart" title={next.title} onClick={() => act('task/start', { id: next.id }, 'Task started')}><Icon n="play" size={13} /> {next.sessions.length ? 'Continue' : 'Start'}<span>{next.title}</span></button> : <span className="sub" style={{ margin: 0 }}>No open tasks assigned to you.</span>)}
              </div>
            </div>
          </div>
          <div className="card"><h2>Your day</h2><DayBar tasks={tasks} breaks={breaks} now={now} day={now} /></div>
          <div className="kan">{[['To do', (t) => t.status === 'todo'], ['In progress', (t) => ['in_progress', 'paused'].includes(t.status)], ['Done', (t) => t.status === 'done']].map(([l, f]) => (
            <div className="kcol" key={l}><h3>{l}<span>{sorted.filter(f).length}</span></h3>{sorted.filter(f).map((t) => taskCard(t))}{!sorted.some(f) && <div className="empty" style={{ padding: 18, fontSize: 12.5 }}>Nothing here.</div>}</div>))}</div>
          {sup.length > 0 && <><h2 style={{ marginTop: 24 }}><Icon n="eye" size={15} /> You supervise</h2><div className="grid g2 even">{sup.map((t) => taskCard(t, false))}</div></>}</>}

        {tab === 'impact' && impact()}

        {tab === 'notes' && (noNotes ? <div className="empty">Notes need a database update: re-run supabase/schema.sql in Supabase.</div> : <div className="grid notes-wrap">
          <div>{editing ? <NoteForm key={editing.id} act={act} note={editing} onDone={() => setEn(null)} /> : <NoteForm act={act} />}</div>
          <div><div className="search" style={{ marginBottom: 16, maxWidth: 'none' }}><Icon n="search" size={15} /><input value={nq} onChange={(e) => setNq(e.target.value)} placeholder={`Search ${notes.length} note${notes.length === 1 ? '' : 's'}`} aria-label="Search notes" /></div>
            <div className="notes">{shownNotes.map((n) => <div key={n.id} className={'note' + (en === n.id ? ' editing' : '')} style={{ '--c': n.color }}>
              <div className="row sp"><strong className="ell">{n.title || 'Untitled'}</strong><span className="row" style={{ gap: 2 }}>
                <button className={'ico' + (n.pinned ? ' on' : '')} title={n.pinned ? 'Unpin' : 'Pin'} aria-label={n.pinned ? 'Unpin note' : 'Pin note'} onClick={() => act('note/update', { id: n.id, pinned: !n.pinned })}><Icon n="target" size={15} /></button>
                <button className="ico" title="Edit" aria-label="Edit note" onClick={() => setEn(n.id)}><Icon n="edit" size={15} /></button>
                <button className="ico" title="Delete" aria-label="Delete note" onClick={() => confirm('Delete this note?') && act('note/delete', { id: n.id }, 'Note deleted').then((ok) => ok && en === n.id && setEn(null))}><Icon n="trash" size={15} /></button></span></div>
              <p className="prose">{n.body}</p><small>{n.pinned && <><Icon n="target" size={11} /> Pinned · </>}Edited {ago(n.updatedAt, now)}</small></div>)}</div>
            {!shownNotes.length && <div className="empty">{notes.length ? 'No note matches that search.' : 'No notes yet. Write your first one.'}</div>}</div></div>)}

        {tab === 'files' && (noFiles ? <div className="empty">Files need a database update: re-run supabase/schema.sql in Supabase.</div> : <div className="grid notes-wrap">
          <FileDrop act={act} flash={flash} used={used} count={files.length} />
          <div className="card"><h2>Your files</h2>{files.map((f) => <div key={f.id} className="frow"><span className="fext" data-img={PREVIEW_RE.test(f.type) || undefined}>{extOf(f.name)}</span><div style={{ flex: 1, minWidth: 0 }}><strong className="ell">{f.name}</strong><small>{bytes(f.size)} · {dt(f.createdAt)}</small></div>
            <span className="row" style={{ gap: 2 }}>{PREVIEW_RE.test(f.type) && <button className="ico" title="Preview" aria-label={'Preview ' + f.name} onClick={() => getFile(f, true)}><Icon n="eye" size={16} /></button>}<button className="ico" title="Download" aria-label={'Download ' + f.name} onClick={() => getFile(f)}><Icon n="dl" size={16} /></button><button className="ico" title="Delete" aria-label={'Delete ' + f.name} onClick={() => confirm(`Delete ${f.name}?`) && act('file/delete', { id: f.id }, 'File deleted')}><Icon n="trash" size={16} /></button></span></div>)}
            {!files.length && <div className="empty">No files yet. Upload documents, sheets or images.</div>}</div></div>)}

        {tab === 'reminders' && <div className="grid g2"><ReminderForm act={act} now={now} />
          <div><h2>Your reminders</h2>{[...reminders].sort((a, b) => a.at - b.at).map((r) => <div className="tcard row sp" key={r.id}><div className="row"><span className="kico" style={{ '--c': r.fired ? '#8C97C8' : '#FFB547' }}><Icon n="alarm" size={16} /></span><div><strong>{r.text}</strong><div className="sub" style={{ margin: 0, fontSize: 12 }}>{dt(r.at)} {r.fired && '· done'}</div></div></div><button className="ico" aria-label="Delete reminder" onClick={() => act('reminder/delete', { id: r.id })}><Icon n="trash" /></button></div>)}{!reminders.length && <div className="empty">No reminders yet.</div>}</div></div>}

        {tab === 'meetings' && <div className="grid g2">
          <div><MeetingForm act={act} users={users} teams={teams} now={now} noDesc={noDesc} />
            <h2>Upcoming meetings · {allUpcoming.length}</h2>{allUpcoming.map((m) => meet(m, true))}{!allUpcoming.length && <div className="empty">No upcoming meetings.</div>}</div>
          <div><AnnouncementForm act={act} teams={teams} />
            <h2>Announcements</h2>{[...announcements].reverse().map((a) => <div className="ann" key={a.id}><div className="row sp"><strong className="clip">{a.title}</strong><span className="row" style={{ gap: 0 }}><button className="ico" title="Edit" aria-label="Edit announcement" onClick={() => setEd({ k: 'announce', id: a.id })}><Icon n="edit" size={15} /></button><button className="ico" title="Delete" aria-label="Delete announcement" onClick={() => confirm('Delete this announcement?') && act('announce/delete', { id: a.id }, 'Announcement deleted')}><Icon n="trash" size={15} /></button></span></div>
              <p className="prose">{a.body}</p><small style={{ color: 'var(--mu3)' }}>{ago(a.createdAt, now)} · {a.teamId ? T(a.teamId)?.name || 'Team' : 'Everyone'}</small></div>)}{!announcements.length && <div className="empty">No announcements yet.</div>}</div></div>}

        {tab === 'report' && <><ReportForm act={act} tasks={tasks} />
          {reports.filter((r) => r.userId === me.id).reverse().map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}{r.taskId && ' · ' + (all.find((t) => t.id === r.taskId)?.title || '')}</small>{r.title && <h3 style={{ marginTop: 6 }}>{r.title}</h3>}<p className="prose" style={{ marginTop: 6 }}>{r.text}</p></div>)}</>}

        {tab === 'leave' && <div className="grid g2"><div><LeaveForm act={act} now={now} />
          {s.leaves.filter((l) => l.userId === me.id).reverse().map((l) => <div key={l.id} className="tcard row sp wrap"><div style={{ flex: '1 1 200px', minWidth: 0 }}><strong>{span(l.from, l.to)}</strong> <small style={{ color: 'var(--mu)' }}>· {ldays(l)} day{ldays(l) === 1 ? '' : 's'}</small><div className="sub prose" style={{ margin: '4px 0 0' }}>{l.reason}</div></div><span className={'chip ' + l.status}>{l.status}</span></div>)}
          {!s.leaves.some((l) => l.userId === me.id) && <div className="empty">No leave requests yet.</div>}</div>
          <div className="card"><h2>Who’s away</h2>{away.map((l) => <div key={l.id} className="duerow"><span className="row" style={{ gap: 10 }}><Avatar name={U(l.userId)?.name || '?'} avatar={U(l.userId)?.avatar} size={26} /><strong>{U(l.userId)?.name || 'Removed'}</strong></span><span className="tag" style={{ '--c': l.from <= today ? 'var(--am)' : 'var(--cy)' }}><Icon n="calendar" size={12} />{span(l.from, l.to)}</span></div>)}{!away.length && <div className="empty">No approved leave coming up.</div>}</div></div>}

        {tab === 'profile' && <div className="grid g2">
          <div className="card"><h2>My profile</h2><ProfileEditor user={me} act={act} self /></div>
          <div className="card"><h2>Account</h2>
            <div className="row" style={{ gap: 14, marginBottom: 14 }}><Avatar name={me.name} avatar={me.avatar} size={56} /><div><strong>{me.name}</strong><div className="sub" style={{ margin: 0 }}>{me.email}</div></div></div>
            <div className="kv"><span>Role</span><span className="chip dgm">Deputy General Manager</span></div>
            <div className="kv"><span>Teams</span><span>{teams.filter((t) => t.members.includes(me.id)).map((t) => t.name).join(', ') || '—'}</span></div>
            <div className="kv"><span>Tasks done</span><span>{tasks.filter((t) => t.status === 'done').length}/{tasks.length}</span></div>
            <div className="kv"><span>Notes · files</span><span>{notes.length} · {files.length} ({bytes(used)})</span></div>
            <p className="sub" style={{ margin: '14px 0 0', fontSize: 12 }}>You can change your name and photo here. Your sign-in email and password are set by the administrator (<code>npm run dgm:setup</code>).</p>
          </div>
        </div>}
      </Shell>

      {su && <div className="scrim" onClick={() => setSel(null)} />}
      {su && (() => { const t = tk(su.id), b = bk(su.id), f = focusOf(su.id, d0), op = t.filter(open).sort(byPri), rp = reports.filter((r) => r.userId === su.id).sort((a, b2) => b2.createdAt - a.createdAt).slice(0, 5), tm = teams.filter((x) => x.members.includes(su.id)), wh = week.map((w) => workedMs(t, now, w.a, shift(w.a, 1))), mwh = Math.max(GOAL, ...wh);
        return <div className="drawer" role="dialog" aria-label={su.name}>
          <div className="row sp" style={{ alignItems: 'flex-start', gap: 12 }}><div className="row" style={{ minWidth: 0, flex: 1 }}><Avatar name={su.name} avatar={su.avatar} on={isOnline(su, now)} size={52} /><div style={{ minWidth: 0 }}><h2 style={{ fontSize: 22, margin: 0, overflowWrap: 'anywhere' }}>{su.name}{su.role === 'dgm' && <span className="chip dgm" style={{ marginLeft: 8, verticalAlign: 'middle' }}>DGM</span>}</h2><div className="sub ell" style={{ margin: 0 }}>{su.email} · {seen(su).toLowerCase()}</div></div></div><button className="btn ghost sm" style={{ flex: 'none' }} onClick={() => setSel(null)}>Close</button></div>
          <div className="row wrap" style={{ margin: '14px 0 18px', gap: 6 }}>{status(su)}{onLeave.get(su.id) && <span className="tag" style={{ '--c': 'var(--am)' }}><Icon n="calendar" size={12} />Back after {fd(onLeave.get(su.id).to)}</span>}{tm.map((x) => <span key={x.id} className="tag" style={{ '--c': x.color }}><Icon n="users" size={12} />{x.name}</span>)}
            <button className="btn gr sm" style={{ marginLeft: 'auto' }} onClick={() => { setPre(su.id); setSel(null); setTab('tasks'); }}><Icon n="plus" size={13} /> Assign a task</button></div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))', marginBottom: 18 }}>
            <Stat label="Today" value={hm(workedMs(t, now, d0))} icon="clock" c="var(--gr)" pct={(workedMs(t, now, d0) / GOAL) * 100} />
            <Stat label="Last 7 days" value={hrs(workedMs(t, now, wk0)) + 'h'} icon="chart" c="var(--vi)" />
            <Stat label="Focus today" value={f == null ? '—' : f + '%'} icon="target" c="var(--cy)" hint={`${hm(breakMs(b.filter((x) => x.type === 'idle'), now, d0))} idle`} pct={f ?? 0} />
            <Stat label="Tasks done" value={`${t.filter((x) => x.status === 'done').length}/${t.length}`} icon="check" c="var(--pk)" hint={`${op.filter((x) => x.due && x.due < today).length} overdue`} />
          </div>
          <div className="card"><h2>Today</h2><DayBar tasks={t} breaks={b} now={now} day={now} /></div>
          <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Last 7 days</h2><span className="chip low">{hrs(wh.reduce((x, h) => x + h, 0))}h</span></div>
            <div className="wk" style={{ marginTop: 18 }}>{week.map((w, i) => <div key={w.a} className={(w.a === d0 ? 'today ' : '') + (wh[i] >= GOAL ? 'met' : '')} title={`${w.l}: ${hm(wh[i])}`}><small>{wh[i] ? hrs(wh[i]) : ''}</small><i style={{ height: Math.max(3, Math.round((wh[i] / mwh) * 110)) + 'px' }} />{w.l}</div>)}</div></div>
          <h2>Open tasks · {op.length}</h2>{op.map((x) => taskCard(x, false))}{!op.length && <div className="empty">No open tasks.</div>}
          <h2 style={{ marginTop: 20 }}>Recent reports</h2>{rp.map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}</small>{r.title && <h3 style={{ marginTop: 4 }}>{r.title}</h3>}<p className="prose clamp">{r.text}</p></div>)}{!rp.length && <div className="empty">No reports in the last 90 days.</div>}
        </div>; })()}

      {ed && (() => { const close = () => setEd(null), k = ed.k + ed.id;
        const it = ed.k === 'task' ? all.find((t) => t.id === ed.id) : ed.k === 'leave' ? s.leaves.find((l) => l.id === ed.id) : ed.k === 'meeting' ? meetings.find((m) => m.id === ed.id) : announcements.find((a) => a.id === ed.id);
        if (!it) return null; // deleted meanwhile
        return <><div className="scrim" onClick={close} /><div className="drawer" role="dialog" aria-label="Edit">
          <div className="row sp" style={{ marginBottom: 14 }}><h2 style={{ margin: 0 }}>{{ task: 'Task', leave: 'Leave request', meeting: 'Meeting', announce: 'Announcement' }[ed.k]}</h2><button className="btn ghost sm" onClick={close}>Close</button></div>
          {ed.k === 'task' ? <TaskEditForm key={k} act={act} task={it} users={staff} teams={teams} projects={projects} group={group(it)} noSup={noSup} onDone={close} />
            : ed.k === 'leave' ? <LeaveEditForm key={k} act={act} leave={it} onDone={close} />
            : ed.k === 'meeting' ? <MeetingForm key={k} act={act} meeting={it} users={users} teams={teams} now={now} noDesc={noDesc} onDone={close} />
            : <AnnouncementForm key={k} act={act} item={it} teams={teams} onDone={close} />}
        </div></>; })()}

      {pv &&<div className="modal" onClick={closePv}><div className="box preview" onClick={(e) => e.stopPropagation()}>
        <div className="row sp" style={{ marginBottom: 14 }}><strong className="ell">{pv.name}</strong><button className="ico" aria-label="Close preview" onClick={closePv}><Icon n="x" /></button></div>
        <img src={pv.url} alt={pv.name} /></div></div>}

      {idle && <div className="modal"><div className="box">
        <span className="kico" style={{ '--c': '#FF6B81', width: 56, height: 56, margin: '0 auto 14px' }}><Icon n="moon" size={26} /></span>
        <h2>You were away for {hm(now - onBreak.s)}</h2>
        <p className="sub">We paused your timer at {time(onBreak.s)} because there was no mouse or keyboard activity and no break was started.</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <button className="btn gr" onClick={() => act('task/resume', {}, 'Timer running again')}>Resume task</button>
          <button className="btn am" onClick={() => act('idle/convert', { type: 'break' }, 'Marked as a break')}>It was a break</button>
          <button className="btn am" onClick={() => act('idle/convert', { type: 'lunch' }, 'Marked as lunch')}>It was lunch</button></div></div></div>}
    </>
  );
}
