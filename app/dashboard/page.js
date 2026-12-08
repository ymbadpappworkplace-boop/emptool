'use client';
import { useState } from 'react';
import { useApp, useTick, useIdle, clock, hm, dayStart, time, dateStr, dt, ymd, ago, localInput, workedMs, breakMs, isOnline, Avatar, DayBar, events, Icon, Shell, ProfileEditor } from '@/lib/client';

export default function Employee() {
  const { s, act, toasts, logout } = useApp('employee'); const [tab, setTab] = useState('home');
  const [rep, setRep] = useState({ text: '', taskId: '' }); const [lv, setLv] = useState({ reason: '', from: '', to: '' }); const [rm, setRm] = useState({ text: '', at: '' });
  useTick();
  const running = s?.tasks.find((t) => t.sessions.some((x) => !x.e));
  useIdle(!!running, act);
  if (!s) return <div className="main">Loading…</div>;
  const now = Date.now() + s.skew, d0 = dayStart(now), { me, tasks, breaks, teams, users, meetings, announcements, reminders } = s;
  const onBreak = breaks.find((b) => !b.e), idle = onBreak?.type === 'idle';
  const todayWork = workedMs(tasks, now, d0), todayBreak = breakMs(breaks.filter((b) => b.type !== 'idle'), now, d0), todayIdle = breakMs(breaks.filter((b) => b.type === 'idle'), now, d0);
  const sessStart = running && running.sessions.find((x) => !x.e).s;
  const upcoming = meetings.filter((m) => m.at + m.duration * 6e4 > now).sort((a, b) => a.at - b.at);
  const pri = { high: 0, medium: 1, low: 2 };
  const sorted = [...tasks].sort((a, b) => (a.status === 'done') - (b.status === 'done') || pri[a.priority] - pri[b.priority]);
  const teamOf = (id) => teams.find((t) => t.id === id);
  const unreadN = s.notifs.filter((n) => !n.read).length;
  const nav = [['home', 'Home', 'home'], ['board', 'My tasks', 'board'], ['timeline', 'Timeline', 'clock'], ['team', 'My team', 'users'], ['meetings', 'Meetings & news', 'video', upcoming.length], ['reminders', 'Reminders', 'alarm', reminders.filter((r) => !r.fired).length], ['report', 'Daily report', 'file'], ['leave', 'Leave', 'calendar'], ['profile', 'My profile', 'users']];
  const titles = { home: [`Hi ${me.name.split(' ')[0]} 👋`, running ? 'You’re in the zone — timer is running.' : onBreak ? 'Timer is paused.' : 'Pick a task to start your timer.'], board: ['My tasks', 'Everything assigned to you.'], timeline: ['Timeline', 'Your day, minute by minute.'], team: ['My team', 'Who you work with and who is online.'], meetings: ['Meetings & announcements', 'Stay in the loop.'], reminders: ['Reminders', 'Set your own nudges.'], report: ['Daily report', 'Tell the team what you got done.'], leave: ['Leave', 'Request time off and track the answer.'], profile: ['My profile', 'Update your name and photo.'] };

  const TaskCard = ({ t }) => {
    const live = running?.id === t.id, tm = teamOf(t.teamId);
    return (
      <div className={'tcard ' + (live ? 'run' : '')}>
        <div className="row sp wrap"><strong>{t.title}</strong><span className={'chip ' + t.priority}>{t.priority}</span></div>
        {t.description && <div className="sub" style={{ margin: '4px 0 0', fontSize: 12.5 }}>{t.description}</div>}
        <div className="row wrap" style={{ margin: '10px 0' }}>{tm && <span className="tag" style={{ '--c': tm.color }}><Icon n="users" size={12} />{tm.name}</span>}<span className="tag">{t.due ? 'Due ' + dateStr(new Date(t.due)) : 'No deadline'}</span><span className="tag" style={{ '--c': '#2EE59D' }}>{hm(workedMs([t], now))} worked</span></div>
        {t.status !== 'done' && <div className="row">
          {!live && <button className="btn gr sm" onClick={() => act('task/start', { id: t.id }, 'Task started')}><Icon n="play" size={12} /> {t.sessions.length ? 'Continue' : 'Start'}</button>}
          {t.sessions.length > 0 && <button className="btn ghost sm" onClick={() => act('task/done', { id: t.id }, 'Task finished')}><Icon n="check" size={12} /> Done</button>}
          {live && <span className="chip in_progress">Running</span>}</div>}
      </div>
    );
  };
  const Meet = ({ m }) => { const d = new Date(m.at); return (
    <div className="meet"><div className="cal"><small>{d.toLocaleString([], { month: 'short' }).toUpperCase()}</small><b>{d.getDate()}</b></div>
      <div style={{ flex: 1 }}><strong>{m.title}</strong><div className="sub" style={{ margin: 0, fontSize: 12 }}>{dt(m.at)} · {m.duration} min{m.teamId && teamOf(m.teamId) ? ' · ' + teamOf(m.teamId).name : ''}</div></div>
      {m.link && <a className="btn sm" href={m.link} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>Join</a>}</div>); };
  const ev = events(tasks, breaks, d0, now), C = 2 * Math.PI * 80;

  return (
    <>
      <Shell brand="FutureGen Flow" nav={nav} tab={tab} setTab={setTab} me={me} logout={logout} notifs={s.notifs} act={act} now={now} title={titles[tab][0]} sub={titles[tab][1]} toasts={toasts}>
        {tab === 'home' && <>
          <div className="card hero">
            <div className="ring">
              <svg width="190" height="190" viewBox="0 0 190 190"><defs><linearGradient id="g"><stop offset="0" stopColor="#2EE59D" /><stop offset="1" stopColor="#4CC9F0" /></linearGradient></defs>
                <circle className="bg" cx="95" cy="95" r="80" /><circle className="fg" cx="95" cy="95" r="80" strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, todayWork / (8 * 36e5)))} /></svg>
              <div className="in"><div><div className={'timer ' + (running ? 'go' : onBreak ? 'pz' : '')}>{clock(running ? now - sessStart : onBreak ? now - onBreak.s : 0)}</div><small>{running ? 'current session' : onBreak ? (idle ? 'idle' : onBreak.type) : 'not running'}</small></div></div>
            </div>
            <div style={{ flex: 1, minWidth: 260 }}>
              <div className="sub" style={{ margin: '0 0 4px' }}>{running ? 'Working on' : 'Status'}</div>
              <h2 style={{ fontSize: 24 }}>{running ? running.title : onBreak ? (onBreak.type === 'lunch' ? 'At lunch' : idle ? 'Auto-paused (idle)' : 'On a break') : 'No task running'}</h2>
              <div className="row wrap" style={{ marginTop: 16 }}>
                <button className="btn am" disabled={!running} onClick={() => act('task/break', { type: 'lunch' }, 'Lunch started — timer paused')}><Icon n="coffee" size={15} /> Lunch</button>
                <button className="btn am" disabled={!running} onClick={() => act('task/break', { type: 'break' }, 'Break started — timer paused')}><Icon n="clock" size={15} /> Break</button>
                <button className="btn gr" disabled={!onBreak} onClick={() => act('task/resume', {}, 'Welcome back — timer running')}><Icon n="play" size={13} /> I’m back</button>
              </div>
              <p className="sub" style={{ margin: '14px 0 0', fontSize: 12 }}>Tip: if you’re away for more than 10 minutes without picking Lunch or Break, the timer pauses automatically and your admin is notified.</p>
            </div>
          </div>
          <div className="grid g4" style={{ marginBottom: 20 }}>
            <div className="stat" style={{ '--c': 'var(--gr)' }}><span>Worked today</span><b>{hm(todayWork)}</b></div>
            <div className="stat" style={{ '--c': 'var(--am)' }}><span>Breaks</span><b>{hm(todayBreak)}</b></div>
            <div className="stat" style={{ '--c': 'var(--rd)' }}><span>Idle time</span><b>{hm(todayIdle)}</b></div>
            <div className="stat" style={{ '--c': 'var(--pk)' }}><span>Tasks done</span><b>{tasks.filter((t) => t.status === 'done').length}/{tasks.length}</b></div>
          </div>
          <div className="grid g2">
            <div><div className="card"><h2>Your day</h2><DayBar tasks={tasks} breaks={breaks} now={now} day={now} /></div>
              <h2>Up next</h2>{sorted.filter((t) => t.status !== 'done').slice(0, 3).map((t) => <TaskCard key={t.id} t={t} />)}
              {!tasks.some((t) => t.status !== 'done') && <div className="empty">Nothing assigned yet.</div>}</div>
            <div><div className="card"><h2>Announcements</h2>{[...announcements].reverse().slice(0, 3).map((a) => <div className="ann" key={a.id}><strong>{a.title}</strong><p>{a.body}</p><small style={{ color: '#6d78aa' }}>{ago(a.createdAt, now)}</small></div>)}{!announcements.length && <div className="empty">No announcements.</div>}</div>
              <div className="card"><h2>Upcoming meetings</h2>{upcoming.slice(0, 3).map((m) => <Meet key={m.id} m={m} />)}{!upcoming.length && <div className="empty">No meetings scheduled.</div>}</div></div>
          </div></>}

        {tab === 'board' && <div className="kan">{[['To do', (t) => t.status === 'todo'], ['In progress', (t) => ['in_progress', 'paused'].includes(t.status)], ['Done', (t) => t.status === 'done']].map(([l, f]) => (
          <div className="kcol" key={l}><h3>{l}<span>{sorted.filter(f).length}</span></h3>{sorted.filter(f).map((t) => <TaskCard key={t.id} t={t} />)}</div>))}</div>}

        {tab === 'timeline' && <><div className="card"><DayBar tasks={tasks} breaks={breaks} now={now} day={now} /></div>
          <div className="card"><h2>Today’s activity</h2>{ev.length ? <div className="tl">{ev.map((e, i) => <div key={i} className={'ev ' + e.kind}><strong>{e.title}</strong><br /><small>{time(e.at)} – {e.e ? time(e.e) : 'now'} · {hm((e.e || now) - e.at)}</small></div>)}</div> : <div className="empty">No activity yet today.</div>}</div>
          <div className="card"><h2>Deadlines</h2>{tasks.filter((t) => t.due).sort((a, b) => a.due.localeCompare(b.due)).map((t) => <div key={t.id} className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>{t.title}</span><span className="row"><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span><small style={{ color: 'var(--mu)' }}>{dateStr(new Date(t.due))}</small></span></div>)}{!tasks.some((t) => t.due) && <div className="empty">No deadlines set.</div>}</div></>}

        {tab === 'team' && (teams.length ? teams.map((t) => (
          <div className="card" key={t.id}><div className="row sp"><h2 style={{ margin: 0 }}><span className="tag" style={{ '--c': t.color, fontSize: 14 }}><Icon n="users" size={14} />{t.name}</span></h2><span className="chip">{t.members.filter((m) => { const u = users.find((x) => x.id === m); return u && isOnline(u, now); }).length}/{t.members.length} online</span></div>
            <div className="grid g3" style={{ marginTop: 14 }}>{t.members.map((m) => { const u = users.find((x) => x.id === m); if (!u) return null; const on = isOnline(u, now); return (
              <div className="member" key={m}><Avatar name={u.name} avatar={u.avatar} on={on} /><div><strong>{u.name}{u.id === me.id && ' (you)'}</strong><div style={{ color: 'var(--mu)', fontSize: 12 }}>{on ? 'Online now' : u.lastSeen ? 'Seen ' + ago(u.lastSeen, now) : 'Offline'}</div></div></div>); })}</div></div>))
          : <div className="empty">You haven’t been added to a team yet.</div>)}

        {tab === 'meetings' && <div className="grid g2"><div><h2>Meetings</h2>{upcoming.map((m) => <Meet key={m.id} m={m} />)}{!upcoming.length && <div className="empty">No upcoming meetings.</div>}</div>
          <div><h2>Announcements</h2>{[...announcements].reverse().map((a) => <div className="ann" key={a.id}><strong>{a.title}</strong>{a.teamId && <span className="tag" style={{ '--c': teamOf(a.teamId)?.color, marginLeft: 8 }}>{teamOf(a.teamId)?.name}</span>}<p>{a.body}</p><small style={{ color: '#6d78aa' }}>{ago(a.createdAt, now)}</small></div>)}{!announcements.length && <div className="empty">No announcements yet.</div>}</div></div>}

        {tab === 'reminders' && <div className="grid g2"><div className="card"><h2>New reminder</h2>
          <label>What should I remind you about?</label><input value={rm.text} onChange={(e) => setRm({ ...rm, text: e.target.value })} placeholder="Send the design files to Nimal" />
          <label>When</label><input type="datetime-local" min={localInput(now)} value={rm.at} onChange={(e) => setRm({ ...rm, at: e.target.value })} />
          <div className="row wrap" style={{ marginBottom: 12 }}>{[['In 15 min', 15], ['In 1 hour', 60], ['Tomorrow 9am', -1]].map(([l, m]) => <button key={l} className="btn ghost sm" onClick={() => { const t = m > 0 ? now + m * 6e4 : new Date(new Date(now + 864e5).setHours(9, 0, 0, 0)).getTime(); setRm({ ...rm, at: localInput(t) }); }}>{l}</button>)}</div>
          <button className="btn" onClick={async () => (await act('reminder/create', { text: rm.text, at: new Date(rm.at).getTime() }, 'Reminder set')) && setRm({ text: '', at: '' })}>Set reminder</button></div>
          <div><h2>Your reminders</h2>{[...reminders].sort((a, b) => a.at - b.at).map((r) => <div className="tcard row sp" key={r.id}><div className="row"><span className="kico" style={{ '--c': r.fired ? '#8C97C8' : '#FFB547' }}><Icon n="alarm" size={16} /></span><div><strong>{r.text}</strong><div className="sub" style={{ margin: 0, fontSize: 12 }}>{dt(r.at)} {r.fired && '· done'}</div></div></div><button className="ico" onClick={() => act('reminder/delete', { id: r.id })}><Icon n="trash" /></button></div>)}{!reminders.length && <div className="empty">No reminders yet.</div>}</div></div>}

        {tab === 'report' && <><div className="card"><label>Related task (optional)</label>
          <select value={rep.taskId} onChange={(e) => setRep({ ...rep, taskId: e.target.value })}><option value="">General update</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
          <label>What did you do?</label><textarea rows={4} value={rep.text} onChange={(e) => setRep({ ...rep, text: e.target.value })} placeholder="Finished the login screen, fixed two bugs…" />
          <button className="btn" onClick={async () => (await act('report/create', rep, 'Report sent')) && setRep({ text: '', taskId: '' })}>Send report</button></div>
          {[...s.reports].reverse().map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}{r.taskId && ' · ' + (tasks.find((t) => t.id === r.taskId)?.title || '')}</small><p style={{ marginTop: 6, lineHeight: 1.5 }}>{r.text}</p></div>)}</>}

        {tab === 'leave' && <><div className="card"><div className="grid g2" style={{ gap: 12 }}>
          <div><label>From</label><input type="date" min={ymd(now)} value={lv.from} onChange={(e) => setLv({ ...lv, from: e.target.value })} /></div>
          <div><label>To</label><input type="date" min={lv.from || ymd(now)} value={lv.to} onChange={(e) => setLv({ ...lv, to: e.target.value })} /></div></div>
          <label>Reason</label><textarea rows={3} value={lv.reason} onChange={(e) => setLv({ ...lv, reason: e.target.value })} />
          <button className="btn" onClick={async () => (await act('leave/create', lv, 'Leave request sent')) && setLv({ reason: '', from: '', to: '' })}>Submit request</button></div>
          {[...s.leaves].reverse().map((l) => <div key={l.id} className="tcard row sp wrap"><div><strong>{l.from} → {l.to}</strong><div className="sub" style={{ margin: 0 }}>{l.reason}</div></div><span className={'chip ' + l.status}>{l.status}</span></div>)}
          {!s.leaves.length && <div className="empty">No leave requests yet.</div>}</>}

        {tab === 'profile' && <div className="grid g2">
          <div className="card"><h2>My profile</h2><ProfileEditor user={me} act={act} self /></div>
          <div className="card"><h2>Account</h2>
            <div className="row" style={{ gap: 14, marginBottom: 14 }}><Avatar name={me.name} avatar={me.avatar} size={56} /><div><strong>{me.name}</strong><div className="sub" style={{ margin: 0 }}>{me.email}</div></div></div>
            <div className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>Role</span><span className="chip">{me.role}</span></div>
            <div className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>Teams</span><span>{teams.length ? teams.map((t) => t.name).join(', ') : '—'}</span></div>
            <div className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>Tasks done</span><span>{tasks.filter((t) => t.status === 'done').length}/{tasks.length}</span></div>
            <p className="sub" style={{ margin: '14px 0 0', fontSize: 12 }}>Your email, name and password are managed by your admin. You can change your photo here.</p>
          </div>
        </div>}
      </Shell>

      {idle && <div className="modal"><div className="box">
        <span className="kico" style={{ '--c': '#FF6B81', width: 56, height: 56, margin: '0 auto 14px' }}><Icon n="moon" size={26} /></span>
        <h2>You were away for {hm(now - onBreak.s)}</h2>
        <p className="sub">We paused your timer at {time(onBreak.s)} because there was no mouse or keyboard activity and no break was started. Your admin has been notified.</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <button className="btn gr" onClick={() => act('task/resume', {}, 'Timer running again')}>Resume task</button>
          <button className="btn am" onClick={() => act('idle/convert', { type: 'break' }, 'Marked as a break')}>It was a break</button>
          <button className="btn am" onClick={() => act('idle/convert', { type: 'lunch' }, 'Marked as lunch')}>It was lunch</button></div></div></div>}
    </>
  );
}
