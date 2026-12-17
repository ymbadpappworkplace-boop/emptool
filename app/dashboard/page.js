'use client';
import { useState, useMemo } from 'react';
import { useApp, useTick, useIdle, clock, hm, hrs, dayStart, time, dateStr, dt, ago, safeUrl, workedMs, breakMs, isOnline, Avatar, DayBar, events, Icon, Shell, Stat, Loader } from '@/lib/client';
import { ProfileEditor } from '@/components/profile-editor';
import { ReportForm, LeaveForm, ReminderForm, HoldControl } from '@/components/employee-forms';

export default function Employee() {
  const { s, act, toasts, logout } = useApp('employee'); const [tab, setTab] = useState('home');
  useTick();
  const running = s?.tasks.find((t) => t.sessions.some((x) => !x.e));
  useIdle(!!running, act);
  // Past days don't change between snapshots, so the streak's walk back through them runs once per snapshot, not every tick.
  const pastStreak = useMemo(() => {
    if (!s) return 0; const n = Date.now() + s.skew; let k = 0;
    for (let a = dayStart(dayStart(n) - 432e5); k < 365 && workedMs(s.tasks, n, a, dayStart(a + 108e6)) > 0; a = dayStart(a - 432e5)) k++;
    return k;
  }, [s]);
  if (!s) return <Loader />;
  const now = Date.now() + s.skew, d0 = dayStart(now), { me, tasks, breaks, teams, users, meetings, announcements, reminders } = s;
  const onBreak = breaks.find((b) => !b.e), idle = onBreak?.type === 'idle';
  const todayWork = workedMs(tasks, now, d0), todayBreak = breakMs(breaks.filter((b) => b.type !== 'idle'), now, d0), todayIdle = breakMs(breaks.filter((b) => b.type === 'idle'), now, d0);
  const sessStart = running && running.sessions.find((x) => !x.e).s;
  const upcoming = meetings.filter((m) => m.at + m.duration * 6e4 > now).sort((a, b) => a.at - b.at);
  const pri = { high: 0, medium: 1, low: 2 };
  const sorted = [...tasks].sort((a, b) => (a.status === 'done') - (b.status === 'done') || pri[a.priority] - pri[b.priority]);
  const projects = s.projects || [], allTeams = [...teams, ...(s.projectTeams || [])];
  const teamOf = (id) => allTeams.find((t) => t.id === id), projOf = (id) => projects.find((p) => p.id === id), userOf = (id) => users.find((u) => u.id === id);
  const unreadN = s.notifs.filter((n) => !n.read).length;
  // Home insights. GOAL is the 8h working day the ring and forecast measure against.
  const GOAL = 8 * 36e5, goalPct = Math.round((todayWork / GOAL) * 100), left = Math.max(0, GOAL - todayWork);
  const hr = new Date(now).getHours(), greet = hr < 5 ? 'Working late' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const nextDay = (a) => dayStart(a + 108e6); // start of the following day, safe across DST changes
  const week = [...Array(7)].map((_, i) => { const a = dayStart(d0 - (6 - i) * 864e5 + 432e5); return { a, l: new Date(a).toLocaleDateString([], { weekday: 'short' }), h: workedMs(tasks, now, a, nextDay(a)) }; });
  const weekTotal = week.reduce((x, w) => x + w.h, 0), activeDays = week.filter((w) => w.h > 0).length, weekMax = Math.max(GOAL, ...week.map((w) => w.h));
  const streak = (todayWork > 0 ? 1 : 0) + pastStreak; // today may still be empty
  const doneWeek = tasks.filter((t) => t.doneAt && t.doneAt >= week[0].a).length, logged = todayWork + todayBreak + todayIdle, focus = logged ? Math.round((todayWork / logged) * 100) : null;
  const next = sorted.find((t) => t.status !== 'done'), nextMeet = upcoming.find((m) => m.at - now < 864e5), meetIn = nextMeet && Math.round((nextMeet.at - now) / 6e4);
  // Deadline urgency, from a YYYY-MM-DD due date read in local time.
  const dueOf = (due) => { if (!due) return null; const [y, m, d] = due.split('-').map(Number), n = Math.round((new Date(y, m - 1, d) - d0) / 864e5); return { n, label: n < 0 ? `Overdue ${-n}d` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : n < 7 ? `Due in ${n} days` : 'Due ' + dateStr(new Date(y, m - 1, d)), c: n < 0 ? 'var(--rd)' : n <= 1 ? 'var(--am)' : n < 7 ? 'var(--cy)' : undefined }; };
  const dueTag = (t) => { const du = t.status !== 'done' && dueOf(t.due); return du ? <span className="tag" style={du.c ? { '--c': du.c } : undefined}><Icon n="calendar" size={12} />{du.label}</span> : <span className="tag">{t.due ? 'Due ' + dateStr(new Date(t.due)) : 'No deadline'}</span>; };
  const dueSoon = sorted.filter((t) => t.status !== 'done' && t.due && dueOf(t.due).n < 7).sort((a, b) => a.due.localeCompare(b.due));
  // Tasks I supervise: read-only, open ones first.
  const sup = [...(s.supervising || [])].sort((a, b) => (a.status === 'done') - (b.status === 'done') || pri[a.priority] - pri[b.priority] || (a.due || '9').localeCompare(b.due || '9')), supOpen = sup.filter((t) => t.status !== 'done');
  const nav =[['home', 'Home', 'home'], ['board', 'My tasks', 'board'], ...(sup.length || tab === 'supervise' ? [['supervise', 'Supervising', 'eye', supOpen.length || undefined]] : []), ['projects', 'Projects', 'folder', projects.filter((p) => p.status === 'active').length || undefined], ['timeline', 'Timeline', 'clock'], ['team', 'My team', 'users'], ['meetings', 'Meetings & news', 'video', upcoming.length], ['reminders', 'Reminders', 'alarm', reminders.filter((r) => !r.fired).length], ['report', 'Daily report', 'file'], ['leave', 'Leave', 'calendar'], ['profile', 'My profile', 'users']];
  const titles = { home: [`${greet}, ${me.name.split(' ')[0]} 👋`, running ? 'You’re in the zone — timer is running.' : onBreak ? 'Timer is paused. Take your time.' : goalPct >= 100 ? 'Daily goal reached. Great work today.' : 'Pick a task to start your timer.'], board: ['My tasks', 'Everything assigned to you.'], supervise: ['Supervising', 'Tasks the admin asked you to keep an eye on.'],projects: ['Projects', 'The projects you’re part of and your tasks in each.'], timeline: ['Timeline', 'Your day, minute by minute.'], team: ['My team', 'Who you work with and who is online.'], meetings: ['Meetings & announcements', 'Stay in the loop.'], reminders: ['Reminders', 'Set your own nudges.'], report: ['Daily report', 'Tell the team what you got done.'], leave: ['Leave', 'Request time off and track the answer.'], profile: ['My profile', 'Update your name and photo.'] };

  const taskCard = (t) => {
    const live = running?.id === t.id, tm = teamOf(t.teamId), pj = projOf(t.projectId);
    return (
      <div key={t.id} className={'tcard ' + (live ? 'run ' : '') + (t.status !== 'done' && t.priority !== 'low' ? 'p-' + t.priority : '')}>
        <div className="row sp wrap"><strong>{t.title}</strong><span className={'chip ' + t.priority}>{t.priority}</span></div>
        {t.description && <div className="sub prose" style={{ margin: '4px 0 0', fontSize: 12.5 }}>{t.description}</div>}
        <div className="row wrap" style={{ margin: '10px 0' }}>{pj && <span className="tag" style={{ '--c': pj.color }}><Icon n="folder" size={12} />{pj.name}</span>}{tm &&<span className="tag" style={{ '--c': tm.color }}><Icon n="users" size={12} />{tm.name}</span>}{dueTag(t)}<span className="tag" style={{ '--c': 'var(--gr)' }}>{hm(workedMs([t], now))} worked</span></div>
        {t.status !== 'done' && <div className="row">
          {!live && <button className="btn gr sm" onClick={() => act('task/start', { id: t.id }, 'Task started')}><Icon n="play" size={12} /> {t.sessions.length ? 'Continue' : 'Start'}</button>}
          {t.sessions.length > 0 && <button className="btn ghost sm" onClick={() => act('task/done', { id: t.id }, 'Task finished')}><Icon n="check" size={12} /> Done</button>}
          {live && <span className="chip in_progress" style={{ fontVariantNumeric: 'tabular-nums' }}>Running · {clock(now - sessStart)}</span>}
          <HoldControl task={t} act={act} now={now} /></div>}
      </div>
    );
  };
  // A task someone else is doing, shown to its supervisor. No controls: they follow, they don't run the timer.
  const supCard = (t) => { const u = userOf(t.assignee), pj = projOf(t.projectId), live = t.sessions.some((x) => !x.e), last = t.sessions.length ? t.sessions[t.sessions.length - 1] : null;
    return <div key={t.id} className={'tcard ' + (live ? 'run ' : '') + (t.status !== 'done' && t.priority !== 'low' ? 'p-' + t.priority : '')}>
      <div className="row sp wrap"><strong>{t.title}</strong><span className="row"><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span><span className={'chip ' + t.priority}>{t.priority}</span></span></div>
      {t.description && <div className="sub prose clamp" style={{ margin: '4px 0 0', fontSize: 12.5 }}>{t.description}</div>}
      <div className="row wrap" style={{ margin: '10px 0 0', gap: 6 }}>
        <span className="row" style={{ gap: 6, marginRight: 4 }}><Avatar name={u?.name || '?'} avatar={u?.avatar} on={u && isOnline(u, now)} size={24} /><small>{u?.name || 'Removed employee'}{live ? ' · working on it now' : last ? ' · last worked ' + ago(last.e || last.s, now) : ' · not started'}</small></span>
        {pj && <span className="tag" style={{ '--c': pj.color }}><Icon n="folder" size={12} />{pj.name}</span>}{dueTag(t)}<span className="tag" style={{ '--c': 'var(--gr)' }}>{hm(workedMs([t], now))} worked</span>{t.doneAt && <span className="tag">Finished {dt(t.doneAt)}</span>}</div>
    </div>; };
  const meet = (m) => { const d = new Date(m.at), link = safeUrl(m.link); return (
    <div key={m.id} className="meet"><div className="cal"><small>{d.toLocaleString([], { month: 'short' }).toUpperCase()}</small><b>{d.getDate()}</b></div>
      <div style={{ flex: 1 }}><strong>{m.title}</strong><div className="sub" style={{ margin: 0, fontSize: 12 }}>{dt(m.at)} · {m.duration} min{m.teamId && teamOf(m.teamId) ? ' · ' + teamOf(m.teamId).name : ''}</div>{m.description && <p className="prose sub clip" style={{ margin: '6px 0 0', fontSize: 13 }}>{m.description}</p>}</div>
      {link && <a className="btn sm" href={link} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>Join</a>}</div>); };
  const projectCard = (p) => { const pt = sorted.filter((t) => t.projectId === p.id), done = pt.filter((t) => t.status === 'done').length, via = p.members.includes(me.id) ? null : p.teams.map(teamOf).filter((t) => t && teams.some((x) => x.id === t.id));
    return <div className="card proj" key={p.id} style={{ '--c': p.color }}>
      <div className="row sp wrap"><span className="tag" style={{ '--c': p.color, fontSize: 14 }}><Icon n="folder" size={14} />{p.name}</span><span className="row"><span className={'chip ' + p.status}>{p.status.replace('_', ' ')}</span>{p.due && <span className="chip low">Due {dateStr(new Date(p.due))}</span>}</span></div>
      {p.description && <p className="prose sub" style={{ margin: '10px 0 0' }}>{p.description}</p>}
      <div className="row wrap" style={{ marginTop: 12, gap: 6 }}>{p.teams.map((id) => teamOf(id) && <span key={id} className="tag" style={{ '--c': teamOf(id).color }}><Icon n="users" size={12} />{teamOf(id).name}</span>)}
        {p.members.map((id) => userOf(id) && <Avatar key={id} name={userOf(id).name} avatar={userOf(id).avatar} size={26} />)}
        {via?.length > 0 && <small style={{ color: 'var(--mu)' }}>You’re on it through {via.map((t) => t.name).join(', ')}</small>}</div>
      <div className="pstats"><span><b>{done}/{pt.length}</b>of your tasks done</span><span><b>{hm(workedMs(pt, now))}</b>you logged</span></div>
      <div className="bar" style={{ marginBottom: pt.length ? 14 : 0 }}><i style={{ width: (pt.length ? (done / pt.length) * 100 : 0) + '%' }} /></div>
      {pt.map((t) => taskCard(t))}{!pt.length && <div className="empty" style={{ marginTop: 12 }}>No tasks for you in this project yet.</div>}
      {sup.some((t) => t.projectId === p.id) && <><h3 style={{ margin: '16px 0 8px' }}><Icon n="eye" size={14} /> You supervise</h3>{sup.filter((t) => t.projectId === p.id).map(supCard)}</>}
    </div>; };
  const ev = events(tasks, breaks, d0, now), C = 2 * Math.PI * 80;

  return (
    <>
      <Shell brand="FutureGen Flow" nav={nav} tab={tab} setTab={setTab} me={me} logout={logout} notifs={s.notifs} act={act} now={now} title={titles[tab][0]} sub={titles[tab][1]} toasts={toasts}>
        {tab === 'home' && <>
          <div className="card hero">
            <div className={'ring ' + (running ? 'live ' : '') + (goalPct >= 100 ? 'met' : '')}>
              <svg width="190" height="190" viewBox="0 0 190 190"><defs><linearGradient id="g"><stop offset="0" stopColor="#2EE59D" /><stop offset="1" stopColor="#4CC9F0" /></linearGradient></defs>
                <circle className="bg" cx="95" cy="95" r="80" /><circle className="fg" cx="95" cy="95" r="80" strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, todayWork / GOAL))} /></svg>
              <div className="in"><div><div className={'timer ' + (running ? 'go' : onBreak ? 'pz' : '')}>{clock(running ? now - sessStart : onBreak ? now - onBreak.s : 0)}</div><small>{running ? 'current session' : onBreak ? (idle ? 'idle' : onBreak.type) : 'not running'}</small><em>{goalPct >= 100 ? '✓ goal met' : `${goalPct}% of 8h`}</em></div></div>
            </div>
            <div style={{ flex: 1, minWidth: 'min(260px, 100%)' }}>
              <div className="pills">
                {nextMeet && <span className="pill" style={{ '--c': 'var(--cy)' }}><Icon n="video" size={13} />{meetIn <= 0 ? 'Meeting now' : meetIn < 60 ? `Meeting in ${meetIn} min` : `Meeting at ${time(nextMeet.at)}`}: {nextMeet.title}{meetIn < 15 && safeUrl(nextMeet.link) && <a href={safeUrl(nextMeet.link)} target="_blank" rel="noopener noreferrer">Join</a>}</span>}
                {goalPct >= 100 ? <span className="pill" style={{ '--c': 'var(--gr)' }}><Icon n="check" size={13} />Daily goal reached</span>
                  : <span className="pill" style={{ '--c': running ? 'var(--gr)' : 'var(--mu)' }}><Icon n="target" size={13} />{hm(left)} to your 8h goal{running && ` · on pace to finish at ${time(now + left)}`}</span>}
                {streak > 1 && <span className="pill" style={{ '--c': 'var(--am)' }}><Icon n="flame" size={13} />{streak}-day streak</span>}
              </div>
              <div className="sub" style={{ margin: '0 0 4px' }}>{running ? 'Working on' : 'Status'}</div>
              <h2 style={{ fontSize: 24 }}>{running ? running.title : onBreak ? (onBreak.type === 'lunch' ? 'At lunch' : idle ? 'Auto-paused (idle)' : 'On a break') : 'No task running'}</h2>
              {running && <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>{projOf(running.projectId) && <span className="tag" style={{ '--c': projOf(running.projectId).color }}><Icon n="folder" size={12} />{projOf(running.projectId).name}</span>}{teamOf(running.teamId) && <span className="tag" style={{ '--c': teamOf(running.teamId).color }}><Icon n="users" size={12} />{teamOf(running.teamId).name}</span>}<span className="tag"><Icon n="play" size={11} />Started {time(sessStart)}</span>{dueTag(running)}</div>}
              {onBreak && !idle && <div className="sub" style={{ margin: '6px 0 0' }}>Since {time(onBreak.s)} · press I’m back when you return.</div>}
              {running?.pauseAt && <div className="sub" style={{ margin: '6px 0 0' }}>Pauses automatically at {time(running.pauseAt)}</div>}
              <div className="row wrap" style={{ marginTop: 16 }}>
                {running && <>
                  <button className="btn am" onClick={() => act('task/break', { type: 'lunch' }, 'Lunch started — timer paused')}><Icon n="coffee" size={15} /> Lunch</button>
                  <button className="btn am" onClick={() => act('task/break', { type: 'break' }, 'Break started — timer paused')}><Icon n="clock" size={15} /> Break</button>
                  <button className="btn ghost" onClick={() => act('task/done', { id: running.id }, 'Task finished')}><Icon n="check" size={14} /> Finish task</button></>}
                {onBreak && <button className="btn gr" onClick={() => act('task/resume', {}, 'Welcome back — timer running')}><Icon n="play" size={13} /> I’m back</button>}
                {!running && !onBreak && (next ? <button className="btn gr qstart" title={next.title} onClick={() => act('task/start', { id: next.id }, 'Task started')}><Icon n="play" size={13} /> {next.sessions.length ? 'Continue' : 'Start'}<span>{next.title}</span></button> : <span className="sub" style={{ margin: 0 }}>No open tasks. Enjoy the calm.</span>)}
                {!running && !onBreak && <button className="btn ghost" onClick={() => setTab('board')}><Icon n="board" size={14} /> All tasks</button>}
              </div>
              <p className="sub" style={{ margin: '14px 0 0', fontSize: 12 }}>Tip: if you’re away for more than 10 minutes without picking Lunch or Break, the timer pauses automatically and your admin is notified.</p>
            </div>
          </div>
          <div className="grid g4" style={{ marginBottom: 20 }}>
            <Stat label="Worked today" value={hm(todayWork)} icon="clock" c="var(--gr)" hint={`${Math.min(100, goalPct)}% of an 8h day`} pct={goalPct} />
            <Stat label="Focus" value={focus == null ? '—' : focus + '%'} icon="target" c="var(--cy)" hint={`${hm(todayBreak)} breaks · ${hm(todayIdle)} idle`} pct={focus ?? 0} />
            <Stat label="This week" value={hrs(weekTotal) + 'h'} icon="chart" c="var(--vi)" hint={activeDays ? `${hm(weekTotal / activeDays)} avg on ${activeDays} active day${activeDays > 1 ? 's' : ''}` : 'No time logged yet'} pct={(weekTotal / (5 * GOAL)) * 100} />
            <Stat label="Streak" value={`${streak} day${streak === 1 ? '' : 's'}`} icon="flame" c="var(--am)" hint={`${doneWeek} task${doneWeek === 1 ? '' : 's'} done in 7 days`} />
          </div>
          <div className="grid g2">
            <div><div className="card"><h2>Your day</h2><DayBar tasks={tasks} breaks={breaks} now={now} day={now} /></div>
              <h2>Up next</h2>{sorted.filter((t) => t.status !== 'done' && t.id !== running?.id).slice(0, 3).map((t) => taskCard(t))}
              {!tasks.some((t) => t.status !== 'done' && t.id !== running?.id) && <div className="empty">{running ? 'Nothing else queued. Focus on the task at hand.' : 'Nothing assigned yet.'}</div>}</div>
            <div><div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>Your week</h2><span className="chip low">{hrs(weekTotal)}h logged</span></div>
                <div className="wsum"><div><b>{activeDays}/7</b><small>active days</small></div><div><b>{week.filter((w) => w.h >= GOAL).length}</b><small>8h days</small></div><div><b>{doneWeek}</b><small>tasks done</small></div></div>
                <div className="wk">{week.map((w) => <div key={w.a} className={(w.a === d0 ? 'today ' : '') + (w.h >= GOAL ? 'met' : '')} title={`${w.l}: ${hm(w.h)}`}><small>{w.h ? hrs(w.h) : ''}</small><i style={{ height: Math.round((w.h / weekMax) * 110) + 'px' }} />{w.a === d0 ? 'Today' : w.l}</div>)}</div>
                <div className="wleg"><span><i />Worked</span><span><i className="met" />Hit 8h goal</span></div></div>
              {supOpen.length > 0 && <div className="card"><div className="row sp"><h2 style={{ margin: 0 }}>You’re supervising</h2><button className="btn ghost sm" onClick={() => setTab('supervise')}>See all</button></div>{supOpen.slice(0, 3).map((t) => <div key={t.id} className="duerow"><div style={{ minWidth: 0 }}><strong>{t.title}</strong><small style={{ color: 'var(--mu)' }}>{userOf(t.assignee)?.name || '—'} · {t.status.replace('_', ' ')}</small></div>{dueTag(t)}</div>)}</div>}
              <div className="card"><h2>Due soon</h2>{dueSoon.slice(0, 5).map((t) => <div key={t.id} className="duerow"><div style={{ minWidth: 0 }}><strong>{t.title}</strong>{projOf(t.projectId) && <small style={{ color: projOf(t.projectId).color }}>{projOf(t.projectId).name}</small>}</div>{dueTag(t)}</div>)}{!dueSoon.length && <div className="empty">Nothing due this week. 🎉</div>}</div>
              <div className="card"><h2>Announcements</h2>{[...announcements].reverse().slice(0, 3).map((a) => <div className="ann" key={a.id}><strong>{a.title}</strong><p className="prose clamp">{a.body}</p><small style={{ color: 'var(--mu3)' }}>{ago(a.createdAt, now)}</small></div>)}{!announcements.length && <div className="empty">No announcements.</div>}</div>
              <div className="card"><h2>Upcoming meetings</h2>{upcoming.slice(0, 3).map(meet)}{!upcoming.length && <div className="empty">No meetings scheduled.</div>}</div></div>
          </div></>}

        {tab === 'board' && <div className="kan">{[['To do', (t) => t.status === 'todo'], ['In progress', (t) => ['in_progress', 'paused'].includes(t.status)], ['Done', (t) => t.status === 'done']].map(([l, f]) => (
          <div className="kcol" key={l}><h3>{l}<span>{sorted.filter(f).length}</span></h3>{sorted.filter(f).map((t) => taskCard(t))}{!sorted.some(f) && <div className="empty" style={{ padding: 18, fontSize: 12.5 }}>Nothing here.</div>}</div>))}</div>}

        {tab === 'supervise' && <>
          <div className="grid g4" style={{ marginBottom: 20 }}>
            <Stat label="Open" value={supOpen.length} icon="board" c="var(--cy)" hint={`${sup.length} supervised in all`} />
            <Stat label="Being worked on" value={sup.filter((t) => t.sessions.some((x) => !x.e)).length} icon="play" c="var(--gr)" hint="Timer running right now" />
            <Stat label="Overdue" value={supOpen.filter((t) => t.due && dueOf(t.due).n < 0).length} icon="calendar" c="var(--rd)" hint="Past their due date" />
            <Stat label="Done" value={sup.length - supOpen.length} icon="check" c="var(--vi)" hint={`${hm(workedMs(sup, now))} logged in all`} pct={sup.length ? ((sup.length - supOpen.length) / sup.length) * 100 : 0} />
          </div>
          {sup.map(supCard)}{!sup.length && <div className="empty">You aren’t supervising any tasks.</div>}</>}

        {tab === 'projects' && (projects.length ? [...projects].sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.createdAt - a.createdAt).map(projectCard) : <div className="empty">You haven’t been added to a project yet.</div>)}

        {tab === 'timeline' && <><div className="card"><DayBar tasks={tasks} breaks={breaks} now={now} day={now} /></div>
          <div className="card"><h2>Today’s activity</h2>{ev.length ? <div className="tl">{ev.map((e, i) => <div key={i} className={'ev ' + e.kind}><strong>{e.title}</strong><br /><small>{time(e.at)} – {e.e ? time(e.e) : 'now'} · {hm((e.e || now) - e.at)}</small></div>)}</div> : <div className="empty">No activity yet today.</div>}</div>
          <div className="card"><h2>Deadlines</h2>{tasks.filter((t) => t.due).sort((a, b) => a.due.localeCompare(b.due)).map((t) => <div key={t.id} className="row sp" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>{t.title}</span><span className="row"><span className={'chip ' + t.status}>{t.status.replace('_', ' ')}</span>{t.status === 'done' ? <small style={{ color: 'var(--mu)' }}>{dateStr(new Date(t.due))}</small> : dueTag(t)}</span></div>)}{!tasks.some((t) => t.due) && <div className="empty">No deadlines set.</div>}</div></>}

        {tab === 'team' && (teams.length ? teams.map((t) => (
          <div className="card" key={t.id}><div className="row sp"><h2 style={{ margin: 0 }}><span className="tag" style={{ '--c': t.color, fontSize: 14 }}><Icon n="users" size={14} />{t.name}</span></h2><span className="chip">{t.members.filter((m) => { const u = users.find((x) => x.id === m); return u && isOnline(u, now); }).length}/{t.members.length} online</span></div>
            <div className="grid g3" style={{ marginTop: 14 }}>{t.members.map((m) => { const u = users.find((x) => x.id === m); if (!u) return null; const on = isOnline(u, now); return (
              <div className="member" key={m}><Avatar name={u.name} avatar={u.avatar} on={on} /><div><strong>{u.name}{u.id === me.id && ' (you)'}</strong><div style={{ color: 'var(--mu)', fontSize: 12 }}>{on ? 'Online now' : u.lastSeen ? 'Seen ' + ago(u.lastSeen, now) : 'Offline'}</div></div></div>); })}</div></div>))
          : <div className="empty">You haven’t been added to a team yet.</div>)}

        {tab === 'meetings' && <div className="grid g2"><div><h2>Meetings</h2>{upcoming.map(meet)}{!upcoming.length && <div className="empty">No upcoming meetings.</div>}</div>
          <div><h2>Announcements</h2>{[...announcements].reverse().map((a) => <div className="ann" key={a.id}><strong>{a.title}</strong>{a.teamId && <span className="tag" style={{ '--c': teamOf(a.teamId)?.color, marginLeft: 8 }}>{teamOf(a.teamId)?.name}</span>}<p className="prose">{a.body}</p><small style={{ color: 'var(--mu3)' }}>{ago(a.createdAt, now)}</small></div>)}{!announcements.length && <div className="empty">No announcements yet.</div>}</div></div>}

        {tab === 'reminders' && <div className="grid g2"><ReminderForm act={act} now={now} />
          <div><h2>Your reminders</h2>{[...reminders].sort((a, b) => a.at - b.at).map((r) => <div className="tcard row sp" key={r.id}><div className="row"><span className="kico" style={{ '--c': r.fired ? '#8C97C8' : '#FFB547' }}><Icon n="alarm" size={16} /></span><div><strong>{r.text}</strong><div className="sub" style={{ margin: 0, fontSize: 12 }}>{dt(r.at)} {r.fired && '· done'}</div></div></div><button className="ico" onClick={() => act('reminder/delete', { id: r.id })}><Icon n="trash" /></button></div>)}{!reminders.length && <div className="empty">No reminders yet.</div>}</div></div>}

        {tab === 'report' && <><ReportForm act={act} tasks={tasks} />
          {[...s.reports].reverse().map((r) => <div key={r.id} className="tcard"><small style={{ color: 'var(--mu)' }}>{dt(r.createdAt)}{r.taskId && ' · ' + (tasks.find((t) => t.id === r.taskId)?.title || '')}</small>{r.title && <h3 style={{ marginTop: 6 }}>{r.title}</h3>}<p className="prose" style={{ marginTop: 6 }}>{r.text}</p></div>)}</>}

        {tab === 'leave' && <><LeaveForm act={act} now={now} />
          {[...s.leaves].reverse().map((l) => <div key={l.id} className="tcard row sp wrap"><div><strong>{l.from} → {l.to}</strong><div className="sub prose" style={{ margin: 0 }}>{l.reason}</div></div><span className={'chip ' + l.status}>{l.status}</span></div>)}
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
