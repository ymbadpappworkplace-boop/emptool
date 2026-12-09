'use client';
import { useState } from 'react';
import { useApp, useTick, hm, hrs, dayStart, time, dt, dateStr, ymd, ago, toCsv, workedMs, breakMs, isOnline, Avatar, DayBar, events, Icon, Shell, Stat, Loader } from '@/lib/client';
import { MemberPicker } from '@/components/form';
import { ProfileEditor } from '@/components/profile-editor';
import { EmployeeForm, TeamForm, TaskForm, MeetingForm, AnnouncementForm } from '@/components/admin-forms';

export default function Admin() {
  const { s, act, toasts, logout, flash } = useApp('admin'); useTick(5000);
  const [tab, setTab] = useState('overview'); const [sel, setSel] = useState(null); const [day, setDay] = useState(null);
  if (!s) return <Loader />;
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
  const exportCsv = () => {
    const csv = toCsv([
      ['Name', 'Email', 'Hours today', 'Total hours', 'Tasks done', 'Tasks total', 'Idle minutes', 'Focus %'],
      ...rows.map((r) => [r.u.name, r.u.email, hrs(r.today), hrs(r.total), r.done, r.all, Math.round(r.idle / 6e4), r.score]),
    ]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `team-hours-${ymd(now)}.csv`; a.click(); flash('Report exported'); };
  const nav = [['overview', 'Overview', 'chart'], ['employees', 'Employees', 'users'], ['teams', 'Teams', 'board'], ['tasks', 'Tasks', 'tasks'], ['meetings', 'Meetings', 'video'], ['announce', 'Announcements', 'mega'], ['leaves', 'Leave', 'calendar', pending], ['reports', 'Reports', 'file'], ['profile', 'My profile', 'users']];
  const titles = { overview: ['Team overview', 'Live status, hours and output across everyone.'], employees: ['Employees', 'Create logins and edit employee details.'], teams: ['Teams', 'Group people and assign work to whole teams.'], tasks: ['Tasks', 'Assign work to a person or a team.'], meetings: ['Meetings', 'Schedule a meeting with people or a team.'], announce: ['Announcements', 'Broadcast news to everyone or a single team.'], leaves: ['Leave requests', 'Approve or reject time off.'], reports: ['Daily reports', 'What everyone says they did.'], profile: ['My profile', 'Update your name and photo.'] };
  const su = sel && U(sel), dd = day || now;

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
            <div><div className="card"><h2>Last 7 days · team hours</h2><div className="wk">{week.map((w) => <div key={w.l}><i style={{ height: Math.max(3, (w.h / maxW) * 110) }} />{w.l}<br /><b style={{ color: '#fff' }}>{hrs(w.h)}h</b></div>)}</div></div>
              <div className="card"><h2>Hours today</h2>{[...rows].sort((a, b) => b.today - a.today).map(({ u, today }) => <div key={u.id} style={{ marginBottom: 12 }}><div className="row sp"><span>{u.name}</span><b>{hm(today)}</b></div><div className="bar"><i style={{ width: (today / maxD) * 100 + '%' }} /></div></div>)}
                <h2 style={{ marginTop: 22 }}>Most hours · all time</h2>{[...rows].sort((a, b) => b.total - a.total).map(({ u, total }, i) => <div key={u.id} style={{ marginBottom: 12 }}><div className="row sp"><span>{i === 0 && total > 0 ? '🏆 ' : ''}{u.name}</span><b>{hm(total)}</b></div><div className="bar"><i style={{ width: (total / maxT) * 100 + '%' }} /></div></div>)}</div></div>
          </div></>}

        {tab === 'employees' && <>
          <EmployeeForm act={act} />
          <div className="card" style={{ overflow: 'auto' }}><table><thead><tr><th>Employee</th><th>Status</th><th>Today</th><th>Total</th><th>Idle</th><th>Focus</th><th>Done</th><th /></tr></thead><tbody>
            {rows.map(({ u, today, total, done, all, on, idle, score }) => <tr key={u.id}><td><div className="row"><Avatar name={u.name} avatar={u.avatar} on={on} size={34} /><div><strong>{u.name}</strong><div style={{ color: 'var(--mu)', fontSize: 12 }}>{u.email}</div></div></div></td>
              <td>{status(u)}</td><td>{hm(today)}</td><td>{hm(total)}</td><td>{hm(idle)}</td><td><div className="bar" style={{ width: 70 }}><i style={{ width: score + '%' }} /></div><small>{score}%</small></td><td>{done}/{all}</td>
              <td><div className="row"><button className="btn ghost sm" onClick={() => setSel(u.id)}>Details</button><button className="ico" onClick={() => confirm(`Delete ${u.name} and their tasks?`) && act('employee/delete', { id: u.id }, 'Employee removed')}><Icon n="trash" /></button></div></td></tr>)}
          </tbody></table>{!rows.length && <div className="empty">No employees yet.</div>}</div></>}

        {tab === 'teams' && <>
          <TeamForm act={act} users={users} />
          {teams.map((t) => <div className="card" key={t.id}><div className="row sp"><span className="tag" style={{ '--c': t.color, fontSize: 14 }}><Icon n="users" size={14} />{t.name} · {t.members.length}</span><button className="ico" onClick={() => confirm('Delete this team?') && act('team/delete', { id: t.id }, 'Team deleted')}><Icon n="trash" /></button></div>
            <p className="sub" style={{ margin: '12px 0 8px' }}>Tick to add or remove members:</p>
            <MemberPicker users={users} value={t.members} onChange={(m) => act('team/members', { id: t.id, members: m })} /></div>)}
          {!teams.length && <div className="empty">No teams yet.</div>}</>}

        {tab === 'tasks' && <>
          <TaskForm act={act} users={users} teams={teams} />
          <div className="card" style={{ overflow: 'auto' }}><table><thead><tr><th>Task</th><th>Employee</th><th>Status</th><th>Time</th><th>Due</th><th /></tr></thead><tbody>
            {[...tasks].reverse().map((t) => <tr key={t.id}><td><strong>{t.title}</strong> <span className={'chip ' + t.priority}>{t.priority}</span> {t.teamId && T(t.teamId) && <span className="tag" style={{ '--c': T(t.teamId).color }}>{T(t.teamId).name}</span>}</td><td>{U(t.assignee)?.name}</td><td><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span></td><td>{hm(workedMs([t], now))}</td><td>{t.due || '—'}</td>
              <td><button className="ico" onClick={() => act('task/delete', { id: t.id }, 'Task deleted')}><Icon n="trash" /></button></td></tr>)}
          </tbody></table>{!tasks.length && <div className="empty">No tasks yet.</div>}</div></>}

        {tab === 'meetings' && <div className="grid g2"><MeetingForm act={act} users={users} teams={teams} now={now} />
          <div><h2>Scheduled</h2>{[...meetings].sort((a, b) => a.at - b.at).map((m) => <div className="meet" key={m.id}><div style={{ flex: 1 }}><strong>{m.title}</strong>{m.at < now && <span className="chip low" style={{ marginLeft: 8 }}>past</span>}<div className="sub" style={{ margin: '2px 0 6px', fontSize: 12 }}>{dt(m.at)} · {m.duration} min</div><div className="row" style={{ gap: 4 }}>{m.attendees.slice(0, 6).map((id) => <Avatar key={id} name={U(id)?.name || '?'} avatar={U(id)?.avatar} size={24} />)}{m.attendees.length > 6 && <small>+{m.attendees.length - 6}</small>}</div></div><button className="ico" onClick={() => act('meeting/delete', { id: m.id }, 'Meeting cancelled')}><Icon n="trash" /></button></div>)}{!meetings.length && <div className="empty">No meetings scheduled.</div>}</div></div>}

        {tab === 'announce' && <div className="grid g2"><AnnouncementForm act={act} teams={teams} />
          <div><h2>Published</h2>{[...announcements].reverse().map((a) => <div className="ann" key={a.id}><div className="row sp"><strong className="clip">{a.title}</strong><button className="ico" aria-label="Delete announcement" onClick={() => confirm('Delete this announcement?') && act('announce/delete', { id: a.id }, 'Announcement deleted')}><Icon n="trash" size={15} /></button></div><p className="prose">{a.body}</p><small style={{ color: '#6d78aa' }}>{ago(a.createdAt, now)} · {a.teamId ? T(a.teamId)?.name : 'Everyone'}</small></div>)}{!announcements.length && <div className="empty">Nothing published yet.</div>}</div></div>}

        {tab === 'leaves' && <>{[...leaves].reverse().map((l) => <div key={l.id} className="tcard row sp wrap"><div className="row"><Avatar name={U(l.userId)?.name || '?'} avatar={U(l.userId)?.avatar} size={36} /><div><strong>{U(l.userId)?.name}</strong> · {l.from} → {l.to}<div className="sub" style={{ margin: 0 }}>{l.reason}</div></div></div>
          <div className="row">{l.status === 'pending' ? <><button className="btn gr sm" onClick={() => act('leave/decide', { id: l.id, status: 'approved' }, 'Leave approved')}>Approve</button><button className="btn rd sm" onClick={() => act('leave/decide', { id: l.id, status: 'rejected' }, 'Leave rejected')}>Reject</button></> : <span className={'chip ' + l.status}>{l.status}</span>}</div></div>)}
          {!leaves.length && <div className="empty">No leave requests yet.</div>}</>}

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
        <div className="card" style={{ marginTop: 20 }}><h2>Edit employee</h2><ProfileEditor user={su} act={act} /></div>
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
    </>
  );
}
