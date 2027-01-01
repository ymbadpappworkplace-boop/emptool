'use client';
import { useState } from 'react';
import { useApp, useTick, hm, hrs, dayStart, time, dt, dateStr, ymd, ago, toCsv, workedMs, breakMs, isOnline, safeUrl, Avatar, DayBar, events, Icon, Shell, Stat, Loader } from '@/lib/client';
import { MemberPicker } from '@/components/form';
import { TaskBoard, statusTag } from '@/components/task-board';
import { ProfileEditor } from '@/components/profile-editor';
import { EmployeeForm, TeamForm, ProjectForm, TaskForm, TaskEditForm, LeaveEditForm, MeetingForm, AnnouncementForm, projectPeople, PSTATUS, TSTATUS, LSTATUS } from '@/components/admin-forms';

// What each kind of published item is called, and how it is deleted, in the detail drawer.
const KINDS = {
  task: ['Task', 'task/delete', 'Delete this task and its logged time?', 'Task deleted'],
  meeting: ['Meeting', 'meeting/delete', 'Cancel this meeting?', 'Meeting cancelled'],
  team: ['Team', 'team/delete', 'Delete this team? Its members keep their tasks.', 'Team deleted'],
  project: ['Project', 'project/delete', 'Delete this project? Its tasks are kept.', 'Project deleted'],
  leave: ['Leave request', 'leave/delete', 'Delete this leave request?', 'Leave request deleted'],
  announce: ['Announcement', 'announce/delete', 'Delete this announcement?', 'Announcement deleted'],
};

export default function Admin() {
  const { s, act, toasts, logout, flash } = useApp('admin'); useTick(5000);
  const [tab, setTab] = useState('overview'); const [sel, setSel] = useState(null); const [day, setDay] = useState(null);
  const [pf, setPf] = useState(''); // task list project filter, also preselects the task form's project
  const [ed, setEd] = useState(null); // { k: kind, id, edit } — the item open in the detail drawer
  const [lf, setLf] = useState('pending'); // leave list: pending | history
  if (!s) return <Loader />;
  const now = Date.now() + s.skew, d0 = dayStart(now), { users, tasks, breaks, reports, leaves, teams, announcements, meetings } = s, projects = s.projects || [];
  const U = (id) => users.find((u) => u.id === id), T = (id) => teams.find((t) => t.id === id), PJ = (id) => projects.find((p) => p.id === id);
  const shownTasks = pf ? tasks.filter((t) => t.projectId === pf) : tasks;
  const openTasks = (id) => { setPf(id); setTab('tasks'); window.scrollTo(0, 0); };
  const pUpdate = (p, patch, msg) => act('project/update', { id: p.id, ...patch }, msg);
  const view = (k, id, edit = false) => setEd({ k, id, edit }), shut = () => setEd(null);
  const vbtns = (k, id, what) => <><button className="ico" title="View" aria-label={'View ' + what} onClick={() => view(k, id)}><Icon n="eye" /></button><button className="ico" title="Edit" aria-label={'Edit ' + what} onClick={() => view(k, id, true)}><Icon n="edit" /></button></>;
  // Task list renderers for the status board: a card, and a table of rows (functions, not components: the page re-renders every second).
  const delTask = (t) => confirm(`Delete “${t.title}” for ${U(t.assignee)?.name || 'this employee'}?`) && act('task/delete', { id: t.id }, 'Task deleted');
  const supBy = (t) => !!t.supervisors?.length && <small style={{ color: 'var(--mu)' }} title={'Supervised by ' + t.supervisors.map((id) => U(id)?.name || '?').join(', ')}><Icon n="eye" size={11} /> {t.supervisors.length === 1 ? U(t.supervisors[0])?.name || '1 supervisor' : `${t.supervisors.length} supervisors`}</small>;
  const taskRow = (t) => <tr key={t.id}><td><button className="lnk" onClick={() => view('task', t.id)}>{t.title}</button> <span className={'chip ' + t.priority}>{t.priority}</span> {t.projectId && PJ(t.projectId) && <span className="tag" style={{ '--c': PJ(t.projectId).color }}><Icon n="folder" size={11} />{PJ(t.projectId).name}</span>} {t.teamId && T(t.teamId) && <span className="tag" style={{ '--c': T(t.teamId).color }}>{T(t.teamId).name}</span>}</td><td>{U(t.assignee)?.name}{supBy(t) && <div>{supBy(t)}</div>}</td><td>{statusTag(t, now)}</td><td>{hm(workedMs([t], now))}</td><td>{t.due || '—'}</td>
    <td><div className="row" style={{ gap: 2 }}>{vbtns('task', t.id, t.title)}<button className="ico" aria-label="Delete task" onClick={() => delTask(t)}><Icon n="trash" /></button></div></td></tr>;
  const taskTable = (list) => <div className="card" style={{ overflow: 'auto' }}><table><thead><tr><th>Task</th><th>Employee</th><th>Status</th><th>Time</th><th>Due</th><th /></tr></thead><tbody>{list.map(taskRow)}</tbody></table></div>;
  const taskCard = (t) => { const u = U(t.assignee), pj = PJ(t.projectId), tm = T(t.teamId), live = t.sessions.some((x) => !x.e), late = t.status !== 'done' && t.due && t.due < ymd(now);
    return <div key={t.id} className={'tcard ' + (live ? 'run ' : '') + (t.status !== 'done' && t.priority !== 'low' ? 'p-' + t.priority : '')}>
      <div className="row sp wrap"><button className="lnk" style={{ fontWeight: 700 }} onClick={() => view('task', t.id)}>{t.title}</button><span className="row" style={{ gap: 2 }}><span className={'chip ' + t.priority}>{t.priority}</span>{vbtns('task', t.id, t.title)}<button className="ico" aria-label={'Delete ' + t.title} onClick={() => delTask(t)}><Icon n="trash" /></button></span></div>
      {t.description && <div className="sub prose clamp" style={{ margin: '4px 0 0', fontSize: 12.5 }}>{t.description}</div>}
      <div className="row wrap" style={{ margin: '10px 0 0', gap: 6 }}>
        <span className="row" style={{ gap: 6, marginRight: 4 }}><Avatar name={u?.name || '?'} avatar={u?.avatar} on={u && isOnline(u, now)} size={22} /><small>{u?.name || 'Removed employee'}</small></span>{supBy(t)}
        {pj && <span className="tag" style={{ '--c': pj.color }}><Icon n="folder" size={12} />{pj.name}</span>}{tm && <span className="tag" style={{ '--c': tm.color }}><Icon n="users" size={12} />{tm.name}</span>}{statusTag(t, now)}
        <span className="tag" style={late ? { '--c': 'var(--rd)' } : undefined}><Icon n="calendar" size={12} />{t.due ? (late ? 'Overdue · ' : 'Due ') + t.due : 'No deadline'}</span><span className="tag" style={{ '--c': 'var(--gr)' }}>{hm(workedMs([t], now))} worked</span></div>
    </div>; };
  const kv = (l, v) => <div className="kv"><span>{l}</span><span className="clip" style={{ textAlign: 'right' }}>{v}</span></div>;
  const who = (id) => <span className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><Avatar name={U(id)?.name || '?'} avatar={U(id)?.avatar} size={22} />{U(id)?.name || 'Removed employee'}</span>;
  const people = (ids) => <div className="pick">{ids.map((id) => U(id) && <span key={id} className="row" style={{ gap: 6, padding: '4px 10px 4px 4px', border: '1px solid var(--line)', borderRadius: 99 }}><Avatar name={U(id).name} avatar={U(id).avatar} on={isOnline(U(id), now)} size={24} />{U(id).name}</span>)}{!ids.length && <p className="sub" style={{ margin: 0 }}>Nobody.</p>}</div>;
  const group = (t) => (t.groupId ? tasks.filter((x) => x.groupId === t.groupId) : [t]);
  const days = (l) => Math.round((Date.parse(l.to) - Date.parse(l.from)) / 864e5) + 1;
  const projectCard = (p) => { const pt = tasks.filter((t) => t.projectId === p.id), done = pt.filter((t) => t.status === 'done').length, people = projectPeople(p, teams), late = p.due && p.status !== 'done' && p.due < ymd(now);
    return <div className="card proj" key={p.id} style={{ '--c': p.color }}>
      <div className="row sp wrap"><div className="row wrap"><button className="lnk" onClick={() => view('project', p.id)}><span className="tag" style={{ '--c': p.color, fontSize: 14 }}><Icon n="folder" size={14} />{p.name}</span></button><span className={'chip ' + p.status}>{PSTATUS[p.status]}</span>{p.due && <span className={'chip ' + (late ? 'rejected' : 'low')}>{late ? 'Overdue · ' : 'Due '}{p.due}</span>}</div>
        <div className="row"><select aria-label="Project status" value={p.status} onChange={(e) => pUpdate(p, { status: e.target.value }, 'Project ' + PSTATUS[e.target.value].toLowerCase())}>{Object.entries(PSTATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button className="btn ghost sm" onClick={() => openTasks(p.id)}><Icon n="plus" size={14} /> Task</button>
          {vbtns('project', p.id, p.name)}
          <button className="ico" aria-label="Delete project" onClick={() => confirm(`Delete project ${p.name}? Its tasks are kept.`) && act('project/delete', { id: p.id }, 'Project deleted')}><Icon n="trash" /></button></div></div>
      {p.description && <p className="prose sub" style={{ margin: '10px 0 0' }}>{p.description}</p>}
      <div className="pstats"><span><b>{done}/{pt.length}</b>tasks done</span><span><b>{hm(workedMs(pt, now))}</b>logged</span><span><b>{people.length}</b>people</span><span><b>{p.teams.length}</b>team{p.teams.length === 1 ? '' : 's'}</span></div>
      <div className="bar"><i style={{ width: (pt.length ? (done / pt.length) * 100 : 0) + '%' }} /></div>
      <div className="row wrap" style={{ marginTop: 12, gap: 6 }}>{p.teams.map((id) => T(id) && <span key={id} className="tag" style={{ '--c': T(id).color }}><Icon n="users" size={12} />{T(id).name}</span>)}
        {people.slice(0, 10).map((id) => U(id) && <Avatar key={id} name={U(id).name} avatar={U(id).avatar} size={26} />)}{people.length > 10 && <small>+{people.length - 10}</small>}
        {!people.length && <small style={{ color: 'var(--mu)' }}>Nobody assigned yet.</small>}</div>
      <details><summary>Assign teams &amp; people</summary>
        <p className="sub" style={{ margin: '10px 0 8px' }}>Teams (every member joins the project):</p>
        <MemberPicker users={teams} value={p.teams} onChange={(v) => pUpdate(p, { teams: v })} empty="No teams yet — create one in the Teams tab." />
        <p className="sub" style={{ margin: '4px 0 8px' }}>Individual employees:</p>
        <MemberPicker users={users} value={p.members} onChange={(v) => pUpdate(p, { members: v })} /></details>
    </div>; };
  const mtk = (id) => tasks.filter((t) => t.assignee === id), mbr = (id) => breaks.filter((b) => b.userId === id);
  const idleOf = (id, a = 0, b = Infinity) => breakMs(mbr(id).filter((x) => x.type === 'idle'), now, a, b);
  const rows = users.map((u) => { const work = workedMs(mtk(u.id), now), today = workedMs(mtk(u.id), now, d0), br = breakMs(mbr(u.id).filter((x) => x.type !== 'idle'), now), id = idleOf(u.id);
    return { u, today, total: work, done: mtk(u.id).filter((t) => t.status === 'done').length, all: mtk(u.id).length, on: isOnline(u, now), idle: id, score: work + br + id ? Math.round((work / (work + br + id)) * 100) : 0 }; });
  const maxT = Math.max(1, ...rows.map((r) => r.total)), maxD = Math.max(1, ...rows.map((r) => r.today));
  const pending = leaves.filter((l) => l.status === 'pending').length;
  const week = [...Array(7)].map((_, i) => { const a = d0 - (6 - i) * 864e5; return { l: new Date(a).toLocaleDateString([], { weekday: 'short' }), h: workedMs(tasks, now, a, a + 864e5) }; }), maxW = Math.max(1, ...week.map((w) => w.h));
  const status = (u) => { const t = mtk(u.id).find((x) => x.sessions.some((y) => !y.e)); const b = mbr(u.id).find((x) => !x.e);
    return t ? <span className="chip in_progress">Working · {t.title}</span> : b ? <span className={'chip ' + (b.type === 'idle' ? 'rejected' : 'paused')}>{b.type === 'lunch' ? 'At lunch' : b.type === 'idle' ? 'Idle' : 'On break'}</span> : <span className="chip low">Not working</span>; };
  const exportCsv = () => {
    const csv = toCsv([
      ['Name', 'Email', 'Hours today', 'Total hours', 'Tasks done', 'Tasks total', 'Idle minutes', 'Focus %'],
      ...rows.map((r) => [r.u.name, r.u.email, hrs(r.today), hrs(r.total), r.done, r.all, Math.round(r.idle / 6e4), r.score]),
    ]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `team-hours-${ymd(now)}.csv`; a.click(); flash('Report exported'); };
  const nav = [['overview', 'Overview', 'chart'], ['employees', 'Employees', 'users'], ['teams', 'Teams', 'board'], ['projects', 'Projects', 'folder', projects.filter((p) => p.status === 'active').length || undefined], ['tasks', 'Tasks', 'tasks'], ['meetings', 'Meetings', 'video'], ['announce', 'Announcements', 'mega'], ['leaves', 'Leave', 'calendar', pending], ['reports', 'Reports', 'file'], ['profile', 'My profile', 'users']];
  const titles = { overview: ['Team overview', 'Live status, hours and output across everyone.'], employees: ['Employees', 'Create logins and edit employee details.'], teams: ['Teams', 'Group people and assign work to whole teams.'], projects: ['Projects', 'Put teams and people on a project, then assign its tasks.'], tasks: ['Tasks', 'Assign work to a person or a team, optionally inside a project.'], meetings: ['Meetings', 'Schedule a meeting with people or a team.'], announce: ['Announcements', 'Broadcast news to everyone or a single team.'], leaves: ['Leave requests', 'Approve or reject time off.'], reports: ['Daily reports', 'What everyone says they did.'], profile: ['My profile', 'Update your name and photo.'] };
  const su = sel && U(sel), dd = day || now;
  // ---- Detail drawer: view any published item, then edit it in place ----
  const LIST = { task: tasks, meeting: meetings, team: teams, project: projects, leave: leaves, announce: announcements };
  const it = ed && LIST[ed.k].find((x) => x.id === ed.id), back = () => setEd({ ...ed, edit: false });
  const editor = () => { const k = ed.k + ed.id, p = { act, onDone: back };
    switch (ed.k) {
      case 'task': return <TaskEditForm key={k} {...p} task={it} users={users} teams={teams} projects={projects} group={group(it).length} noSup={noSup} />;
      case 'meeting': return <MeetingForm key={k} {...p} meeting={it} users={users} teams={teams} now={now} noDesc={noDesc} />;
      case 'team': return <TeamForm key={k} {...p} team={it} users={users} />;
      case 'project': return <ProjectForm key={k} {...p} project={it} users={users} teams={teams} />;
      case 'leave': return <LeaveEditForm key={k} {...p} leave={it} />;
      default: return <AnnouncementForm key={k} {...p} item={it} teams={teams} />;
    } };
  const until = (at) => { const m = Math.max(1, Math.round((at - now) / 6e4)); return m < 60 ? `in ${m} min` : m < 1440 ? `in ${Math.round(m / 60)} h` : `in ${Math.round(m / 1440)} days`; };
  const details = () => { switch (ed.k) {
    case 'task': { const t = it, g = group(t).filter((x) => x.id !== t.id), tr = reports.filter((r) => r.taskId === t.id);
      return <>
        <div className="row wrap"><span className={'chip ' + t.status}>{TSTATUS[t.status]}</span><span className={'chip ' + t.priority}>{t.priority} priority</span>{t.projectId && PJ(t.projectId) && <span className="tag" style={{ '--c': PJ(t.projectId).color }}><Icon n="folder" size={11} />{PJ(t.projectId).name}</span>}{t.teamId && T(t.teamId) && <span className="tag" style={{ '--c': T(t.teamId).color }}>{T(t.teamId).name}</span>}</div>
        <p className="prose" style={{ margin: '14px 0' }}>{t.description || <span style={{ color: 'var(--mu)' }}>No description.</span>}</p>
        <div className="card">{kv('Assigned to', who(t.assignee))}{kv('Supervisors', t.supervisors?.length ? <span className="row wrap" style={{ gap: 10, justifyContent: 'flex-end' }}>{t.supervisors.map((id) => <span key={id}>{who(id)}</span>)}</span> : <button className="lnk" onClick={() => view('task', t.id, true)}>None · add</button>)}{kv('Due', t.due || '—')}{kv('Created', dt(t.createdAt))}{kv('Started', t.startedAt ? dt(t.startedAt) : '—')}{kv('Finished', t.doneAt ? dt(t.doneAt) : '—')}{kv('Time logged', hm(workedMs([t], now)))}{t.pauseAt && kv('Scheduled pause', time(t.pauseAt))}</div>
        {!!g.length && <><h2>Also assigned to</h2>{g.map((x) => <div key={x.id} className="tcard row sp"><span className="row" style={{ gap: 8 }}><Avatar name={U(x.assignee)?.name || '?'} avatar={U(x.assignee)?.avatar} size={24} />{U(x.assignee)?.name}</span><span className="row"><small style={{ color: 'var(--mu)' }}>{hm(workedMs([x], now))}</small><span className={'chip ' + x.status}>{TSTATUS[x.status]}</span><button className="ico" aria-label="Open" onClick={() => view('task', x.id)}><Icon n="eye" size={15} /></button></span></div>)}</>}
        <h2>Work sessions</h2><div className="card">{t.sessions.length ? [...t.sessions].reverse().map((x, i) => <div key={i} className="kv"><span>{dateStr(x.s)} · {time(x.s)} – {x.e ? time(x.e) : 'now'}</span><b>{hm((x.e || now) - x.s)}</b></div>) : <div className="empty">Not started yet.</div>}</div>
        {!!tr.length && <><h2>Reports on this task</h2>{tr.map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}</small>{r.title && <h3 style={{ marginTop: 4 }}>{r.title}</h3>}<p className="prose">{r.text}</p></div>)}</>}
      </>; }
    case 'meeting': { const m = it, link = safeUrl(m.link), end = m.at + m.duration * 6e4;
      return <>
        <div className="row wrap"><span className={'chip ' + (end < now ? 'low' : m.at <= now ? 'in_progress' : 'active')}>{end < now ? 'Finished' : m.at <= now ? 'Happening now' : 'Upcoming · ' + until(m.at)}</span>{m.teamId && T(m.teamId) && <span className="tag" style={{ '--c': T(m.teamId).color }}><Icon n="users" size={11} />{T(m.teamId).name}</span>}</div>
        <p className="prose" style={{ margin: '14px 0' }}>{m.description || <span style={{ color: 'var(--mu)' }}>No description.</span>}</p>
        <div className="card">{kv('Starts', dt(m.at))}{kv('Ends', time(end))}{kv('Duration', m.duration + ' min')}{kv('Link', link ? <a href={link} target="_blank" rel="noopener noreferrer">{link}</a> : '—')}{kv('Created', dt(m.createdAt))}</div>
        <h2>Attendees · {m.attendees.length}</h2>{people(m.attendees)}
      </>; }
    case 'team': { const t = it, tp = projects.filter((p) => p.teams.includes(t.id)), tt = tasks.filter((x) => t.members.includes(x.assignee)), tm = meetings.filter((m) => m.teamId === t.id && m.at + m.duration * 6e4 > now).sort((a, b) => a.at - b.at);
      return <>
        <div className="card">{kv('Members', t.members.length)}{kv('Online now', t.members.filter((id) => U(id) && isOnline(U(id), now)).length)}{kv('Hours today', hm(workedMs(tt, now, d0)))}{kv('Hours all time', hm(workedMs(tt, now)))}{kv('Tasks done', `${tt.filter((x) => x.status === 'done').length}/${tt.length}`)}{kv('Created', dateStr(t.createdAt))}</div>
        <h2>Members</h2>{t.members.map((id) => U(id) && <div key={id} className="tcard row sp" style={{ cursor: 'pointer' }} onClick={() => { shut(); setSel(id); }}><span className="row"><Avatar name={U(id).name} avatar={U(id).avatar} on={isOnline(U(id), now)} size={30} /><span><strong>{U(id).name}</strong><br /><small style={{ color: 'var(--mu)' }}>{U(id).email}</small></span></span>{status(U(id))}</div>)}{!t.members.length && <div className="empty">No members yet.</div>}
        <h2>Projects</h2><div className="row wrap" style={{ gap: 6 }}>{tp.map((p) => <button key={p.id} className="lnk" onClick={() => view('project', p.id)}><span className="tag" style={{ '--c': p.color }}><Icon n="folder" size={11} />{p.name}</span></button>)}{!tp.length && <small style={{ color: 'var(--mu)' }}>Not on any project.</small>}</div>
        <h2 style={{ marginTop: 20 }}>Upcoming meetings</h2>{tm.map((m) => <div key={m.id} className="tcard row sp"><button className="lnk" onClick={() => view('meeting', m.id)}>{m.title}</button><small style={{ color: 'var(--mu)' }}>{dt(m.at)}</small></div>)}{!tm.length && <small style={{ color: 'var(--mu)' }}>None.</small>}
      </>; }
    case 'project': { const p = it, pt = tasks.filter((t) => t.projectId === p.id), pp = projectPeople(p, teams);
      return <>
        <div className="row wrap"><span className={'chip ' + p.status}>{PSTATUS[p.status]}</span>{p.due && <span className="chip low">Due {p.due}</span>}</div>
        <p className="prose" style={{ margin: '14px 0' }}>{p.description || <span style={{ color: 'var(--mu)' }}>No description.</span>}</p>
        <div className="card">{Object.entries(TSTATUS).map(([k, l]) => kv(l, pt.filter((t) => t.status === k).length))}{kv('Time logged', hm(workedMs(pt, now)))}{kv('Created', dateStr(p.createdAt))}</div>
        <h2>Teams</h2><div className="row wrap" style={{ gap: 6, marginBottom: 16 }}>{p.teams.map((id) => T(id) && <button key={id} className="lnk" onClick={() => view('team', id)}><span className="tag" style={{ '--c': T(id).color }}><Icon n="users" size={11} />{T(id).name}</span></button>)}{!p.teams.length && <small style={{ color: 'var(--mu)' }}>No teams.</small>}</div>
        <h2>People · {pp.length}</h2>{people(pp)}
        <button className="btn ghost sm" onClick={() => { shut(); openTasks(p.id); }}><Icon n="tasks" size={14} /> See its tasks</button>
      </>; }
    case 'leave': { const l = it;
      return <>
        <div className="card">{kv('Employee', who(l.userId))}{kv('From', l.from)}{kv('To', l.to)}{kv('Days', days(l))}{kv('Status', <span className={'chip ' + l.status}>{l.status}</span>)}{kv('Requested', dt(l.createdAt))}{l.decidedAt && kv('Decided', dt(l.decidedAt))}</div>
        <h2>Reason</h2><p className="prose">{l.reason}</p>
        {l.status === 'pending' && <div className="row" style={{ marginTop: 14 }}><button className="btn gr sm" onClick={() => act('leave/decide', { id: l.id, status: 'approved' }, 'Leave approved')}>Approve</button><button className="btn rd sm" onClick={() => act('leave/decide', { id: l.id, status: 'rejected' }, 'Leave rejected')}>Reject</button></div>}
      </>; }
    default: return <><p className="prose">{it.body}</p><div className="card" style={{ marginTop: 14 }}>{kv('Audience', it.teamId ? T(it.teamId)?.name || 'Removed team' : 'Everyone')}{kv('Published', dt(it.createdAt))}</div></>;
  } };
  const [kName, kDel, kAsk, kDone] = ed ? KINDS[ed.k] : [];
  // Features whose column the database doesn't have yet (schema.sql not re-run): their fields are switched off.
  const missing = s.schemaMissing || [], noSup = missing.includes('tasks.supervisors'), noDesc = missing.includes('meetings.description');

  return (
    <>
      <Shell brand="FutureGen Admin" nav={nav} tab={tab} setTab={setTab} me={s.me} logout={logout} notifs={s.notifs} act={act} now={now} title={titles[tab][0]} sub={titles[tab][1]} toasts={toasts}>
        {tab === 'overview' && <>
          <div className="grid g4" style={{ marginBottom: 20 }}>
            <Stat label="Online now" value={`${rows.filter((r) => r.on).length}/${users.length}`} icon="users" c="var(--gr)" hint={`${rows.filter((r) => mtk(r.u.id).some((t) => t.sessions.some((x) => !x.e))).length} working right now`} />
            <Stat label="Hours worked today" value={`${hrs(rows.reduce((a, r) => a + r.today, 0))}h`} icon="clock" c="var(--vi)" hint="Across the whole team" />
            <Stat label="Tasks finished" value={`${tasks.filter((t) => t.status === 'done').length}/${tasks.length}`} icon="check" c="var(--pk)" hint={`${tasks.filter((t) => t.status === 'in_progress').length} in progress`} />
            <Stat label="Idle today" value={hm(rows.reduce((a, r) => a + idleOf(r.u.id, d0), 0))} icon="moon" c="var(--rd)" hint={`${pending} leave request${pending === 1 ? '' : 's'} pending`} />
          </div>
          <div className="grid g2">
            <div className="card"><div className="row sp"><h2>Who’s here</h2><button className="btn ghost sm" onClick={exportCsv}><Icon n="dl" size={14} /> Export CSV</button></div>
              {rows.map(({ u, on }) => <div key={u.id} className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)', cursor: 'pointer' }} onClick={() => setSel(u.id)}>
                <div className="row"><Avatar name={u.name} avatar={u.avatar} on={on} /><div><strong>{u.name}</strong><div style={{ color: 'var(--mu)', fontSize: 12 }}>{on ? 'Online' : u.lastSeen ? 'Last seen ' + ago(u.lastSeen, now) : 'Never signed in'}</div></div></div>{status(u)}</div>)}
              {!rows.length && <div className="empty">Add your first employee in the Employees tab.</div>}</div>
            <div><div className="card"><h2>Last 7 days · team hours</h2><div className="wk">{week.map((w) => <div key={w.l}><i style={{ height: Math.max(3, (w.h / maxW) * 110) }} />{w.l}<br /><b style={{ color: 'var(--hi)' }}>{hrs(w.h)}h</b></div>)}</div></div>
              <div className="card"><h2>Hours today</h2>{[...rows].sort((a, b) => b.today - a.today).map(({ u, today }) => <div key={u.id} style={{ marginBottom: 12 }}><div className="row sp"><span>{u.name}</span><b>{hm(today)}</b></div><div className="bar"><i style={{ width: (today / maxD) * 100 + '%' }} /></div></div>)}
                <h2 style={{ marginTop: 22 }}>Most hours · all time</h2>{[...rows].sort((a, b) => b.total - a.total).map(({ u, total }, i) => <div key={u.id} style={{ marginBottom: 12 }}><div className="row sp"><span>{i === 0 && total > 0 ? '🏆 ' : ''}{u.name}</span><b>{hm(total)}</b></div><div className="bar"><i style={{ width: (total / maxT) * 100 + '%' }} /></div></div>)}</div></div>
          </div></>}

        {tab === 'employees' && <>
          <EmployeeForm act={act} />
          <div className="card" style={{ overflow: 'auto' }}><table><thead><tr><th>Employee</th><th>Status</th><th>Today</th><th>Total</th><th>Idle</th><th>Focus</th><th>Done</th><th /></tr></thead><tbody>
            {rows.map(({ u, today, total, done, all, on, idle, score }) => <tr key={u.id}><td><div className="row"><Avatar name={u.name} avatar={u.avatar} on={on} size={34} /><div><strong>{u.name}</strong>{u.role === 'dgm' && <span className="chip dgm" style={{ marginLeft: 8 }}>DGM</span>}<div style={{ color: 'var(--mu)', fontSize: 12 }}>{u.email}</div></div></div></td>
              <td>{status(u)}</td><td>{hm(today)}</td><td>{hm(total)}</td><td>{hm(idle)}</td><td><div className="bar" style={{ width: 70 }}><i style={{ width: score + '%' }} /></div><small>{score}%</small></td><td>{done}/{all}</td>
              <td><div className="row"><button className="btn ghost sm" onClick={() => setSel(u.id)}>Details</button>{u.role !== 'dgm' && <button className="ico" aria-label={`Delete ${u.name}`} onClick={() => confirm(`Delete ${u.name} and their tasks?`) && act('employee/delete', { id: u.id }, 'Employee removed')}><Icon n="trash" /></button>}</div></td></tr>)}
          </tbody></table>{!rows.length && <div className="empty">No employees yet.</div>}</div></>}

        {tab === 'teams' && <>
          <TeamForm act={act} users={users} />
          {teams.map((t) => { const tp = projects.filter((p) => p.teams.includes(t.id)), tt = tasks.filter((x) => t.members.includes(x.assignee)), tm = meetings.filter((m) => m.teamId === t.id && m.at + m.duration * 6e4 > now);
            return <div className="card proj" key={t.id} style={{ '--c': t.color }}><div className="row sp wrap"><button className="lnk" onClick={() => view('team', t.id)}><span className="tag" style={{ '--c': t.color, fontSize: 14 }}><Icon n="users" size={14} />{t.name} · {t.members.length}</span></button>
              <div className="row">{vbtns('team', t.id, t.name)}<button className="ico" aria-label="Delete team" onClick={() => confirm(`Delete team ${t.name}?`) && act('team/delete', { id: t.id }, 'Team deleted')}><Icon n="trash" /></button></div></div>
              <div className="pstats"><span><b>{t.members.filter((id) => U(id) && isOnline(U(id), now)).length}</b>online</span><span><b>{tt.filter((x) => x.status !== 'done').length}</b>open tasks</span><span><b>{hm(workedMs(tt, now, d0))}</b>today</span><span><b>{tp.length}</b>project{tp.length === 1 ? '' : 's'}</span><span><b>{tm.length}</b>upcoming meeting{tm.length === 1 ? '' : 's'}</span></div>
              <div className="row wrap" style={{ gap: 6 }}>{t.members.slice(0, 14).map((id) => U(id) && <Avatar key={id} name={U(id).name} avatar={U(id).avatar} on={isOnline(U(id), now)} size={28} />)}{t.members.length > 14 && <small>+{t.members.length - 14}</small>}{!t.members.length && <small style={{ color: 'var(--mu)' }}>No members yet — press edit to add people.</small>}</div>
              <details><summary>Quick add / remove members</summary><div style={{ marginTop: 10 }}><MemberPicker users={users} value={t.members} onChange={(m) => act('team/update', { id: t.id, members: m })} /></div></details></div>; })}
          {!teams.length && <div className="empty">No teams yet.</div>}</>}

        {tab === 'projects' && <>
          <ProjectForm act={act} users={users} teams={teams} />
          {[...projects].sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.createdAt - a.createdAt).map(projectCard)}
          {!projects.length && <div className="empty">No projects yet. Create one above, then add teams or people to it.</div>}</>}

        {tab === 'tasks' && <>
          <TaskForm act={act} users={users} teams={teams} projects={projects} project={pf} noSup={noSup} />
          {!!projects.length && <div className="row wrap" style={{ marginBottom: 12 }}><label style={{ margin: 0 }}>Show</label><select style={{ margin: 0, width: 'auto' }} value={pf} onChange={(e) => setPf(e.target.value)}><option value="">All tasks</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
          <TaskBoard id="admin" tasks={shownTasks} now={now} card={taskCard} table={taskTable} layout="table" text={(t) => [U(t.assignee)?.name, PJ(t.projectId)?.name, T(t.teamId)?.name].join(' ')} empty={pf ? 'No tasks in this project yet.' : 'No tasks yet.'} placeholder="Search task, employee, project or team" /></>}
        {tab === 'meetings' && <div className="grid g2"><MeetingForm act={act} users={users} teams={teams} now={now} noDesc={noDesc} />
          <div><h2>Scheduled</h2>{[...meetings].sort((a, b) => (a.at < now) - (b.at < now) || (a.at < now ? b.at - a.at : a.at - b.at)).map((m) => <div className="meet" key={m.id}><div style={{ flex: 1, minWidth: 0 }}><button className="lnk" onClick={() => view('meeting', m.id)}>{m.title}</button>{m.at < now && <span className="chip low" style={{ marginLeft: 8 }}>past</span>}{m.teamId && T(m.teamId) && <span className="tag" style={{ '--c': T(m.teamId).color, marginLeft: 8 }}>{T(m.teamId).name}</span>}<div className="sub" style={{ margin: '2px 0 6px', fontSize: 12 }}>{dt(m.at)} · {m.duration} min · {m.attendees.length} invited</div>{m.description && <p className="sub clip" style={{ margin: '0 0 6px', fontSize: 13, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.description}</p>}<div className="row" style={{ gap: 4 }}>{m.attendees.slice(0, 6).map((id) => <Avatar key={id} name={U(id)?.name || '?'} avatar={U(id)?.avatar} size={24} />)}{m.attendees.length > 6 && <small>+{m.attendees.length - 6}</small>}</div></div>
            <div className="row" style={{ gap: 2 }}>{vbtns('meeting', m.id, m.title)}<button className="ico" aria-label="Cancel meeting" onClick={() => confirm(`Cancel “${m.title}”?`) && act('meeting/delete', { id: m.id }, 'Meeting cancelled')}><Icon n="trash" /></button></div></div>)}{!meetings.length && <div className="empty">No meetings scheduled.</div>}</div></div>}

        {tab === 'announce' && <div className="grid g2"><AnnouncementForm act={act} teams={teams} />
          <div><h2>Published</h2>{[...announcements].reverse().map((a) => <div className="ann" key={a.id}><div className="row sp"><strong className="clip">{a.title}</strong><div className="row" style={{ gap: 2 }}><button className="ico" title="Edit" aria-label="Edit announcement" onClick={() => view('announce', a.id, true)}><Icon n="edit" size={15} /></button><button className="ico" aria-label="Delete announcement" onClick={() => confirm('Delete this announcement?') && act('announce/delete', { id: a.id }, 'Announcement deleted')}><Icon n="trash" size={15} /></button></div></div><p className="prose">{a.body}</p><small style={{ color: 'var(--mu3)' }}>{ago(a.createdAt, now)} · {a.teamId ? T(a.teamId)?.name : 'Everyone'}</small></div>)}{!announcements.length && <div className="empty">Nothing published yet.</div>}</div></div>}

        {tab === 'leaves' && (() => { const pend = leaves.filter((l) => l.status === 'pending'), hist = leaves.filter((l) => l.status !== 'pending').sort((a, b) => (b.decidedAt || b.createdAt) - (a.decidedAt || a.createdAt)), list = lf === 'pending' ? [...pend].reverse() : hist;
          return <>
            <div className="row wrap" style={{ marginBottom: 14 }}><button className={'btn sm' + (lf === 'pending' ? '' : ' ghost')} onClick={() => setLf('pending')}>Pending · {pend.length}</button><button className={'btn sm' + (lf === 'history' ? '' : ' ghost')} onClick={() => setLf('history')}>Approved &amp; rejected · {hist.length}</button></div>
            {list.map((l) => <div key={l.id} className="tcard row sp wrap"><div className="row" style={{ minWidth: 0 }}><Avatar name={U(l.userId)?.name || '?'} avatar={U(l.userId)?.avatar} size={36} /><div className="clip"><strong>{U(l.userId)?.name}</strong> · {l.from} → {l.to} <small style={{ color: 'var(--mu)' }}>({days(l)} day{days(l) === 1 ? '' : 's'})</small><div className="sub prose" style={{ margin: 0 }}>{l.reason}</div>{l.decidedAt && <small style={{ color: 'var(--mu3)' }}>{LSTATUS[l.status]} {ago(l.decidedAt, now)}</small>}</div></div>
              <div className="row" style={{ gap: 4 }}>{l.status === 'pending' ? <><button className="btn gr sm" onClick={() => act('leave/decide', { id: l.id, status: 'approved' }, 'Leave approved — moved to history')}>Approve</button><button className="btn rd sm" onClick={() => act('leave/decide', { id: l.id, status: 'rejected' }, 'Leave rejected — moved to history')}>Reject</button></> : <span className={'chip ' + l.status}>{l.status}</span>}
                {vbtns('leave', l.id, 'leave request')}</div></div>)}
            {!list.length && <div className="empty">{lf === 'pending' ? 'No pending leave requests. Decided ones are under “Approved & rejected”.' : 'No decided leave requests yet.'}</div>}</>; })()}

        {tab === 'reports' && <>{[...reports].reverse().map((r) => <div key={r.id} className="tcard"><div className="row"><Avatar name={U(r.userId)?.name || '?'} avatar={U(r.userId)?.avatar} size={30} /><strong>{U(r.userId)?.name}</strong><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}{r.taskId && ' · ' + (tasks.find((t) => t.id === r.taskId)?.title || '')}</small></div>{r.title && <h3 style={{ marginTop: 10 }}>{r.title}</h3>}<p className="prose" style={{ marginTop: 6 }}>{r.text}</p></div>)}
          {!reports.length && <div className="empty">No reports submitted yet.</div>}</>}

        {tab === 'profile' && <div className="grid g2">
          <div className="card"><h2>My profile</h2><ProfileEditor user={s.me} act={act} self /></div>
          <div className="card"><h2>Account</h2>
            <div className="row" style={{ gap: 14, marginBottom: 14 }}><Avatar name={s.me.name} avatar={s.me.avatar} size={56} /><div><strong>{s.me.name}</strong><div className="sub" style={{ margin: 0 }}>{s.me.email}</div></div></div>
            <div className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>Role</span><span className="chip">Administrator</span></div>
            <div className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>Employees</span><span>{users.length}</span></div>
            <p className="sub" style={{ margin: '14px 0 0', fontSize: 12 }}>To change your password, run <code>npm run admin:password</code> on the server.</p>
          </div>
        </div>}
      </Shell>

      {su && <div className="scrim" onClick={() => { setSel(null); setDay(null); }} />}
      {su && <div className="drawer">
        <div className="row sp"><div className="row"><Avatar name={su.name} avatar={su.avatar} on={isOnline(su, now)} size={52} /><div><h2 style={{ fontSize: 22, margin: 0 }}>{su.name}</h2><div className="sub" style={{ margin: 0 }}>{su.email}</div></div></div><button className="btn ghost sm" onClick={() => { setSel(null); setDay(null); }}>Close</button></div>
        {su.role === 'dgm'
          ? <div className="card" style={{ marginTop: 20 }}><h2>DGM account <span className="chip dgm" style={{ marginLeft: 6 }}>DGM</span></h2><p className="sub" style={{ margin: 0 }}>The Deputy General Manager assigns and manages tasks, decides leave, and runs announcements and meetings. You can still give them tasks. Their email and password change with <code>npm run dgm:setup</code> on the server.</p></div>
          : <div className="card" style={{ marginTop: 20 }}><h2>Edit employee</h2><ProfileEditor user={su} act={act} /></div>}
        <div className="row" style={{ margin: '20px 0' }}><label style={{ margin: 0 }}>Day</label><input type="date" style={{ margin: 0, width: 180 }} value={ymd(dd)} max={ymd(now)} onChange={(e) => e.target.value && setDay(new Date(e.target.value + 'T12:00').getTime())} /></div>
        {(() => { const a = dayStart(dd), b = Math.min(a + 864e5, now), Tk = mtk(su.id), B = mbr(su.id), ev = events(Tk, B, a, b);
          return <>
            <div className="grid g4" style={{ marginBottom: 18, gridTemplateColumns: 'repeat(2,1fr)' }}>
              <Stat label="Worked" value={hm(workedMs(Tk, now, a, a + 864e5))} icon="clock" c="var(--gr)" />
              <Stat label="Breaks" value={hm(breakMs(B.filter((x) => x.type !== 'idle'), now, a, a + 864e5))} icon="coffee" c="var(--am)" />
              <Stat label="Idle" value={hm(idleOf(su.id, a, a + 864e5))} icon="moon" c="var(--rd)" />
              <Stat label="Done" value={`${Tk.filter((t) => t.status === 'done').length}/${Tk.length}`} icon="check" c="var(--pk)" /></div>
            <div className="card"><DayBar tasks={Tk} breaks={B} now={now} day={dd} /></div>
            <h2>Activity</h2><div className="card">{ev.length ? <div className="tl">{ev.map((e, i) => <div key={i} className={'ev ' + e.kind}><strong>{e.title}</strong><br /><small>{time(e.at)} – {e.e ? time(e.e) : 'now'} · {hm((e.e || now) - e.at)}</small></div>)}</div> : <div className="empty">No activity on this day.</div>}</div>
            <h2>Tasks</h2>{Tk.map((t) => <div key={t.id} className="tcard row sp"><span>{t.title}</span><span className="row"><small style={{ color: 'var(--mu)' }}>{hm(workedMs([t], now))}</small><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span></span></div>)}
            <h2>Reports</h2>{reports.filter((r) => r.userId === su.id).reverse().map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dateStr(r.createdAt)}</small>{r.title && <h3 style={{ marginTop: 4 }}>{r.title}</h3>}<p className="prose">{r.text}</p></div>)}
          </>; })()}
      </div>}

      {it && <div className="scrim" onClick={shut} />}
      {it && <div className="drawer" role="dialog" aria-label={kName}>
        <div className="row sp" style={{ marginBottom: 18 }}><div className="clip"><small style={{ color: 'var(--mu)', textTransform: 'uppercase', letterSpacing: '.08em', fontWeight: 700 }}>{kName}{ed.edit ? ' · editing' : ''}</small><h2 style={{ fontSize: 22, margin: '2px 0 0' }}>{it.title || it.name || (ed.k === 'leave' ? U(it.userId)?.name : '')}</h2></div>
          <div className="row" style={{ gap: 6 }}>{!ed.edit && <button className="btn sm" onClick={() => setEd({ ...ed, edit: true })}><Icon n="edit" size={14} /> Edit</button>}<button className="ico" title="Delete" aria-label={'Delete ' + kName} onClick={() => confirm(kAsk) && act(kDel, { id: it.id }, kDone).then((ok) => ok && shut())}><Icon n="trash" /></button><button className="btn ghost sm" onClick={shut}>Close</button></div></div>
        {ed.edit ? editor() : details()}
      </div>}
    </>
  );
}
