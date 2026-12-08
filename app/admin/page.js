'use client';
import { useState } from 'react';
import { useApp, useTick, hm, hrs, dayStart, time, dt, dateStr, ymd, ago, localInput, workedMs, breakMs, isOnline, Avatar, DayBar, events, Icon, Shell, ProfileEditor } from '@/lib/client';

const COLORS = ['#8B7BFF', '#FF6FB5', '#2EE59D', '#4CC9F0', '#FFB547', '#FF6B81'];
export default function Admin() {
  const { s, act, toasts, logout, flash } = useApp('admin'); useTick(5000);
  const [tab, setTab] = useState('overview'); const [sel, setSel] = useState(null); const [day, setDay] = useState(null);
  const [ne, setNe] = useState({ name: '', email: '', password: '' }), [nt, setNt] = useState({ title: '', description: '', target: '', priority: 'medium', due: '' });
  const [tm, setTm] = useState({ name: '', color: COLORS[0], members: [] }), [an, setAn] = useState({ title: '', body: '', teamId: '' });
  const [mt0, setMt0] = useState({ title: '', at: '', duration: 30, link: '', teamId: '', attendees: [] });
  if (!s) return <div className="main">Loading…</div>;
  const now = Date.now() + s.skew, d0 = dayStart(now), { users, tasks, breaks, reports, leaves, teams, announcements, meetings } = s;
  const U = (id) => users.find((u) => u.id === id), T = (id) => teams.find((t) => t.id === id);
  const mtk = (id) => tasks.filter((t) => t.assignee === id), mbr = (id) => breaks.filter((b) => b.userId === id);
  const idleOf = (id, a = 0, b = Infinity) => breakMs(mbr(id).filter((x) => x.type === 'idle'), now, a, b);
  const rows = users.map((u) => { const work = workedMs(mtk(u.id), now), today = workedMs(mtk(u.id), now, d0), br = breakMs(mbr(u.id).filter((x) => x.type !== 'idle'), now), id = idleOf(u.id);
    return { u, today, total: work, done: mtk(u.id).filter((t) => t.status === 'done').length, all: mtk(u.id).length, on: isOnline(u, now), idle: id, score: work + br + id ? Math.round((work / (work + br + id)) * 100) : 0 }; });
  const maxT = Math.max(1, ...rows.map((r) => r.total)), maxD = Math.max(1, ...rows.map((r) => r.today));
  const pending = leaves.filter((l) => l.status === 'pending').length;
  const week = [...Array(7)].map((_, i) => { const a = d0 - (6 - i) * 864e5; return { l: new Date(a).toLocaleDateString([], { weekday: 'short' }), h: workedMs(tasks, now, a, a + 864e5) }; }), maxW = Math.max(1, ...week.map((w) => w.h));
  const status = (u) => { const t = mtk(u.id).find((x) => x.sessions.some((y) => !y.e)); const b = mbr(u.id).find((x) => !x.e);
    return t ? <span className="chip in_progress">Working · {t.title}</span> : b ? <span className={'chip ' + (b.type === 'idle' ? 'rejected' : 'paused')}>{b.type === 'lunch' ? 'At lunch' : b.type === 'idle' ? 'Idle' : 'On break'}</span> : <span className="chip low">Not working</span>; };
  const toggle = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);
  const Pick = ({ val, set }) => <div className="pick">{users.map((u) => <label key={u.id}><input type="checkbox" checked={val.includes(u.id)} onChange={() => set(toggle(val, u.id))} />{u.name}</label>)}</div>;
  const exportCsv = () => { const csv = ['Name,Email,Hours today,Total hours,Tasks done,Tasks total,Idle minutes,Focus %', ...rows.map((r) => [r.u.name, r.u.email, hrs(r.today), hrs(r.total), r.done, r.all, Math.round(r.idle / 6e4), r.score].join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `team-hours-${ymd(now)}.csv`; a.click(); flash('Report exported'); };
  const nav = [['overview', 'Overview', 'chart'], ['employees', 'Employees', 'users'], ['teams', 'Teams', 'board'], ['tasks', 'Tasks', 'tasks'], ['meetings', 'Meetings', 'video'], ['announce', 'Announcements', 'mega'], ['leaves', 'Leave', 'calendar', pending], ['reports', 'Reports', 'file'], ['profile', 'My profile', 'users']];
  const titles = { overview: ['Team overview', 'Live status, hours and output across everyone.'], employees: ['Employees', 'Create logins and edit employee details.'], teams: ['Teams', 'Group people and assign work to whole teams.'], tasks: ['Tasks', 'Assign work to a person or a team.'], meetings: ['Meetings', 'Schedule a meeting with people or a team.'], announce: ['Announcements', 'Broadcast news to everyone or a single team.'], leaves: ['Leave requests', 'Approve or reject time off.'], reports: ['Daily reports', 'What everyone says they did.'], profile: ['My profile', 'Update your name and photo.'] };
  const su = sel && U(sel), dd = day || now;

  return (
    <>
      <Shell brand="FutureGen Admin" nav={nav} tab={tab} setTab={setTab} me={s.me} logout={logout} notifs={s.notifs} act={act} now={now} title={titles[tab][0]} sub={titles[tab][1]} toasts={toasts}>
        {tab === 'overview' && <>
          <div className="grid g4" style={{ marginBottom: 20 }}>
            <div className="stat" style={{ '--c': 'var(--gr)' }}><span>Online now</span><b>{rows.filter((r) => r.on).length}/{users.length}</b></div>
            <div className="stat"><span>Hours worked today</span><b>{hrs(rows.reduce((a, r) => a + r.today, 0))}h</b></div>
            <div className="stat" style={{ '--c': 'var(--pk)' }}><span>Tasks finished</span><b>{tasks.filter((t) => t.status === 'done').length}/{tasks.length}</b></div>
            <div className="stat" style={{ '--c': 'var(--rd)' }}><span>Idle today</span><b>{hm(rows.reduce((a, r) => a + idleOf(r.u.id, d0), 0))}</b></div>
          </div>
          <div className="grid g2">
            <div className="card"><div className="row sp"><h2>Who’s here</h2><button className="btn ghost sm" onClick={exportCsv}><Icon n="dl" size={14} /> Export CSV</button></div>
              {rows.map(({ u, on }) => <div key={u.id} className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)', cursor: 'pointer' }} onClick={() => setSel(u.id)}>
                <div className="row"><Avatar name={u.name} avatar={u.avatar} on={on} /><div><strong>{u.name}</strong><div style={{ color: 'var(--mu)', fontSize: 12 }}>{on ? 'Online' : u.lastSeen ? 'Last seen ' + ago(u.lastSeen, now) : 'Never signed in'}</div></div></div>{status(u)}</div>)}
              {!rows.length && <div className="empty">Add your first employee in the Employees tab.</div>}</div>
            <div><div className="card"><h2>Last 7 days · team hours</h2><div className="wk">{week.map((w) => <div key={w.l}><i style={{ height: Math.max(3, (w.h / maxW) * 110) }} />{w.l}<br /><b style={{ color: '#fff' }}>{hrs(w.h)}h</b></div>)}</div></div>
              <div className="card"><h2>Hours today</h2>{[...rows].sort((a, b) => b.today - a.today).map(({ u, today }) => <div key={u.id} style={{ marginBottom: 12 }}><div className="row sp"><span>{u.name}</span><b>{hm(today)}</b></div><div className="bar"><i style={{ width: (today / maxD) * 100 + '%' }} /></div></div>)}
                <h2 style={{ marginTop: 22 }}>Most hours · all time</h2>{[...rows].sort((a, b) => b.total - a.total).map(({ u, total }, i) => <div key={u.id} style={{ marginBottom: 12 }}><div className="row sp"><span>{i === 0 && total > 0 ? '🏆 ' : ''}{u.name}</span><b>{hm(total)}</b></div><div className="bar"><i style={{ width: (total / maxT) * 100 + '%' }} /></div></div>)}</div></div>
          </div></>}

        {tab === 'employees' && <>
          <div className="card"><h2>New employee</h2><div className="grid g3" style={{ gap: 12 }}>
            <div><label>Full name</label><input value={ne.name} onChange={(e) => setNe({ ...ne, name: e.target.value })} placeholder="Kasun" /></div>
            <div><label>Email</label><input value={ne.email} onChange={(e) => setNe({ ...ne, email: e.target.value })} placeholder="kasun@futuregen.com" /></div>
            <div><label>Password</label><input value={ne.password} onChange={(e) => setNe({ ...ne, password: e.target.value })} placeholder="kasunfuture" /></div></div>
            <button className="btn" onClick={async () => (await act('employee/create', ne, 'Employee created')) && setNe({ name: '', email: '', password: '' })}>Create employee</button></div>
          <div className="card" style={{ overflow: 'auto' }}><table><thead><tr><th>Employee</th><th>Status</th><th>Today</th><th>Total</th><th>Idle</th><th>Focus</th><th>Done</th><th /></tr></thead><tbody>
            {rows.map(({ u, today, total, done, all, on, idle, score }) => <tr key={u.id}><td><div className="row"><Avatar name={u.name} avatar={u.avatar} on={on} size={34} /><div><strong>{u.name}</strong><div style={{ color: 'var(--mu)', fontSize: 12 }}>{u.email}</div></div></div></td>
              <td>{status(u)}</td><td>{hm(today)}</td><td>{hm(total)}</td><td>{hm(idle)}</td><td><div className="bar" style={{ width: 70 }}><i style={{ width: score + '%' }} /></div><small>{score}%</small></td><td>{done}/{all}</td>
              <td><div className="row"><button className="btn ghost sm" onClick={() => setSel(u.id)}>Details</button><button className="ico" onClick={() => confirm(`Delete ${u.name} and their tasks?`) && act('employee/delete', { id: u.id }, 'Employee removed')}><Icon n="trash" /></button></div></td></tr>)}
          </tbody></table>{!rows.length && <div className="empty">No employees yet.</div>}</div></>}

        {tab === 'teams' && <>
          <div className="card"><h2>New team</h2><label>Team name</label><input value={tm.name} onChange={(e) => setTm({ ...tm, name: e.target.value })} placeholder="Design team" />
            <label>Color</label><div className="row" style={{ marginBottom: 12 }}>{COLORS.map((c) => <button key={c} onClick={() => setTm({ ...tm, color: c })} style={{ width: 28, height: 28, borderRadius: '50%', background: c, border: tm.color === c ? '3px solid #fff' : '3px solid transparent', cursor: 'pointer' }} aria-label={c} />)}</div>
            <label>Members</label><Pick val={tm.members} set={(m) => setTm({ ...tm, members: m })} />
            <button className="btn" onClick={async () => (await act('team/create', tm, 'Team created')) && setTm({ name: '', color: COLORS[0], members: [] })}>Create team</button></div>
          {teams.map((t) => <div className="card" key={t.id}><div className="row sp"><span className="tag" style={{ '--c': t.color, fontSize: 14 }}><Icon n="users" size={14} />{t.name} · {t.members.length}</span><button className="ico" onClick={() => confirm('Delete this team?') && act('team/delete', { id: t.id }, 'Team deleted')}><Icon n="trash" /></button></div>
            <p className="sub" style={{ margin: '12px 0 8px' }}>Tick to add or remove members:</p>
            <Pick val={t.members} set={(m) => act('team/members', { id: t.id, members: m })} /></div>)}
          {!teams.length && <div className="empty">No teams yet.</div>}</>}

        {tab === 'tasks' && <>
          <div className="card"><h2>New task</h2><div className="grid g2" style={{ gap: 12 }}>
            <div><label>Title</label><input value={nt.title} onChange={(e) => setNt({ ...nt, title: e.target.value })} /></div>
            <div><label>Assign to</label><select value={nt.target} onChange={(e) => setNt({ ...nt, target: e.target.value })}><option value="">Choose…</option><optgroup label="Teams (each member gets the task)">{teams.map((t) => <option key={t.id} value={'t:' + t.id}>{t.name}</option>)}</optgroup><optgroup label="People">{users.map((u) => <option key={u.id} value={'u:' + u.id}>{u.name}</option>)}</optgroup></select></div>
            <div><label>Priority</label><select value={nt.priority} onChange={(e) => setNt({ ...nt, priority: e.target.value })}><option>low</option><option>medium</option><option>high</option></select></div>
            <div><label>Due date</label><input type="date" value={nt.due} onChange={(e) => setNt({ ...nt, due: e.target.value })} /></div></div>
            <label>Description</label><textarea rows={2} value={nt.description} onChange={(e) => setNt({ ...nt, description: e.target.value })} />
            <button className="btn" onClick={async () => { const [k, id] = nt.target.split(':'); if (await act('task/create', { ...nt, assignee: k === 'u' ? id : '', teamId: k === 't' ? id : '' }, 'Task assigned')) setNt({ title: '', description: '', target: '', priority: 'medium', due: '' }); }}>Assign task</button></div>
          <div className="card" style={{ overflow: 'auto' }}><table><thead><tr><th>Task</th><th>Employee</th><th>Status</th><th>Time</th><th>Due</th><th /></tr></thead><tbody>
            {[...tasks].reverse().map((t) => <tr key={t.id}><td><strong>{t.title}</strong> <span className={'chip ' + t.priority}>{t.priority}</span> {t.teamId && T(t.teamId) && <span className="tag" style={{ '--c': T(t.teamId).color }}>{T(t.teamId).name}</span>}</td><td>{U(t.assignee)?.name}</td><td><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span></td><td>{hm(workedMs([t], now))}</td><td>{t.due || '—'}</td>
              <td><button className="ico" onClick={() => act('task/delete', { id: t.id }, 'Task deleted')}><Icon n="trash" /></button></td></tr>)}
          </tbody></table>{!tasks.length && <div className="empty">No tasks yet.</div>}</div></>}

        {tab === 'meetings' && <div className="grid g2"><div className="card"><h2>Schedule a meeting</h2>
          <label>Title</label><input value={mt0.title} onChange={(e) => setMt0({ ...mt0, title: e.target.value })} placeholder="Weekly sync" />
          <div className="grid g2" style={{ gap: 12 }}><div><label>Date & time</label><input type="datetime-local" min={localInput(now)} value={mt0.at} onChange={(e) => setMt0({ ...mt0, at: e.target.value })} /></div>
            <div><label>Duration (min)</label><input type="number" min="5" step="5" value={mt0.duration} onChange={(e) => setMt0({ ...mt0, duration: e.target.value })} /></div></div>
          <label>Meeting link (optional)</label><input value={mt0.link} onChange={(e) => setMt0({ ...mt0, link: e.target.value })} placeholder="https://meet.google.com/…" />
          <label>Invite a team</label><select value={mt0.teamId} onChange={(e) => setMt0({ ...mt0, teamId: e.target.value })}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <label>…and/or pick people</label><Pick val={mt0.attendees} set={(a) => setMt0({ ...mt0, attendees: a })} />
          <button className="btn" onClick={async () => (await act('meeting/create', { ...mt0, at: mt0.at ? new Date(mt0.at).getTime() : 0 }, 'Meeting scheduled — invites sent')) && setMt0({ title: '', at: '', duration: 30, link: '', teamId: '', attendees: [] })}>Schedule & notify</button></div>
          <div><h2>Scheduled</h2>{[...meetings].sort((a, b) => a.at - b.at).map((m) => <div className="meet" key={m.id}><div style={{ flex: 1 }}><strong>{m.title}</strong>{m.at < now && <span className="chip low" style={{ marginLeft: 8 }}>past</span>}<div className="sub" style={{ margin: '2px 0 6px', fontSize: 12 }}>{dt(m.at)} · {m.duration} min</div><div className="row" style={{ gap: 4 }}>{m.attendees.slice(0, 6).map((id) => <Avatar key={id} name={U(id)?.name || '?'} avatar={U(id)?.avatar} size={24} />)}{m.attendees.length > 6 && <small>+{m.attendees.length - 6}</small>}</div></div><button className="ico" onClick={() => act('meeting/delete', { id: m.id }, 'Meeting cancelled')}><Icon n="trash" /></button></div>)}{!meetings.length && <div className="empty">No meetings scheduled.</div>}</div></div>}

        {tab === 'announce' && <div className="grid g2"><div className="card"><h2>New announcement</h2><label>Title</label><input value={an.title} onChange={(e) => setAn({ ...an, title: e.target.value })} />
          <label>Message</label><textarea rows={4} value={an.body} onChange={(e) => setAn({ ...an, body: e.target.value })} />
          <label>Audience</label><select value={an.teamId} onChange={(e) => setAn({ ...an, teamId: e.target.value })}><option value="">Everyone</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <button className="btn" onClick={async () => (await act('announce/create', an, 'Announcement published')) && setAn({ title: '', body: '', teamId: '' })}>Publish</button></div>
          <div><h2>Published</h2>{[...announcements].reverse().map((a) => <div className="ann" key={a.id}><div className="row sp"><strong>{a.title}</strong><button className="ico" onClick={() => act('announce/delete', { id: a.id })}><Icon n="trash" size={15} /></button></div><p>{a.body}</p><small style={{ color: '#6d78aa' }}>{ago(a.createdAt, now)} · {a.teamId ? T(a.teamId)?.name : 'Everyone'}</small></div>)}{!announcements.length && <div className="empty">Nothing published yet.</div>}</div></div>}

        {tab === 'leaves' && <>{[...leaves].reverse().map((l) => <div key={l.id} className="tcard row sp wrap"><div className="row"><Avatar name={U(l.userId)?.name || '?'} avatar={U(l.userId)?.avatar} size={36} /><div><strong>{U(l.userId)?.name}</strong> · {l.from} → {l.to}<div className="sub" style={{ margin: 0 }}>{l.reason}</div></div></div>
          <div className="row">{l.status === 'pending' ? <><button className="btn gr sm" onClick={() => act('leave/decide', { id: l.id, status: 'approved' }, 'Leave approved')}>Approve</button><button className="btn rd sm" onClick={() => act('leave/decide', { id: l.id, status: 'rejected' }, 'Leave rejected')}>Reject</button></> : <span className={'chip ' + l.status}>{l.status}</span>}</div></div>)}
          {!leaves.length && <div className="empty">No leave requests yet.</div>}</>}

        {tab === 'reports' && <>{[...reports].reverse().map((r) => <div key={r.id} className="tcard"><div className="row"><Avatar name={U(r.userId)?.name || '?'} avatar={U(r.userId)?.avatar} size={30} /><strong>{U(r.userId)?.name}</strong><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}{r.taskId && ' · ' + (tasks.find((t) => t.id === r.taskId)?.title || '')}</small></div><p style={{ marginTop: 8, lineHeight: 1.5 }}>{r.text}</p></div>)}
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

      {su && <div className="drawer">
        <div className="row sp"><div className="row"><Avatar name={su.name} avatar={su.avatar} on={isOnline(su, now)} size={52} /><div><h2 style={{ fontSize: 22, margin: 0 }}>{su.name}</h2><div className="sub" style={{ margin: 0 }}>{su.email}</div></div></div><button className="btn ghost sm" onClick={() => { setSel(null); setDay(null); }}>Close</button></div>
        <div className="card" style={{ marginTop: 20 }}><h2>Edit employee</h2><ProfileEditor user={su} act={act} /></div>
        <div className="row" style={{ margin: '20px 0' }}><label style={{ margin: 0 }}>Day</label><input type="date" style={{ margin: 0, width: 180 }} value={ymd(dd)} max={ymd(now)} onChange={(e) => e.target.value && setDay(new Date(e.target.value + 'T12:00').getTime())} /></div>
        {(() => { const a = dayStart(dd), b = Math.min(a + 864e5, now), Tk = mtk(su.id), B = mbr(su.id), ev = events(Tk, B, a, b);
          return <>
            <div className="grid g4" style={{ marginBottom: 18, gridTemplateColumns: 'repeat(2,1fr)' }}>
              <div className="stat"><span>Worked</span><b>{hm(workedMs(Tk, now, a, a + 864e5))}</b></div>
              <div className="stat" style={{ '--c': 'var(--am)' }}><span>Breaks</span><b>{hm(breakMs(B.filter((x) => x.type !== 'idle'), now, a, a + 864e5))}</b></div>
              <div className="stat" style={{ '--c': 'var(--rd)' }}><span>Idle</span><b>{hm(idleOf(su.id, a, a + 864e5))}</b></div>
              <div className="stat" style={{ '--c': 'var(--pk)' }}><span>Done</span><b>{Tk.filter((t) => t.status === 'done').length}/{Tk.length}</b></div></div>
            <div className="card"><DayBar tasks={Tk} breaks={B} now={now} day={dd} /></div>
            <h2>Activity</h2><div className="card">{ev.length ? <div className="tl">{ev.map((e, i) => <div key={i} className={'ev ' + e.kind}><strong>{e.title}</strong><br /><small>{time(e.at)} – {e.e ? time(e.e) : 'now'} · {hm((e.e || now) - e.at)}</small></div>)}</div> : <div className="empty">No activity on this day.</div>}</div>
            <h2>Tasks</h2>{Tk.map((t) => <div key={t.id} className="tcard row sp"><span>{t.title}</span><span className="row"><small style={{ color: 'var(--mu)' }}>{hm(workedMs([t], now))}</small><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span></span></div>)}
            <h2>Reports</h2>{reports.filter((r) => r.userId === su.id).reverse().map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dateStr(r.createdAt)}</small><p>{r.text}</p></div>)}
          </>; })()}
      </div>}
    </>
  );
}
