import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { load, save, uid, hash, makeToken, userFromToken } from '@/lib/db';

export const dynamic = 'force-dynamic';
const IDLE_MS = 10 * 60 * 1000;
const pub = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, lastSeen: u.lastSeen, createdAt: u.createdAt });
const err = (m, s = 400) => NextResponse.json({ error: m }, { status: s });
const closeSessions = (d, id, at) => d.tasks.filter((t) => t.assignee === id).forEach((t) => t.sessions.forEach((s) => { if (!s.e) s.e = Math.max(s.s, at); }));
const closeBreaks = (d, id, at) => d.breaks.filter((b) => b.userId === id && !b.e).forEach((b) => (b.e = at));
const admins = (d) => d.users.filter((u) => u.role === 'admin').map((u) => u.id);
function notify(d, ids, kind, title, body) {
  [...new Set(ids)].forEach((id) => d.notifs.push({ id: uid(), userId: id, kind, title, body, createdAt: Date.now(), read: false }));
  if (d.notifs.length > 800) d.notifs = d.notifs.slice(-800);
}
// Auto-pause a running task as idle (time counted only up to `since`)
function applyIdle(d, u, since, now) {
  const t = d.tasks.find((x) => x.assignee === u.id && x.sessions.some((s) => !s.e));
  if (!t) return false;
  closeSessions(d, u.id, since); t.status = 'paused';
  d.breaks.push({ id: uid(), userId: u.id, type: 'idle', taskId: t.id, s: since, e: null });
  notify(d, admins(d), 'idle', `${u.name} went idle`, `No activity for ${Math.round((now - since) / 60000)} min while working on “${t.title}”. Timer paused.`);
  notify(d, [u.id], 'idle', 'Timer paused — you were idle', 'No activity for 10+ minutes without a break. Resume when you’re back.');
  return true;
}
function sweep(d, now) {
  d.users.filter((u) => u.role === 'employee' && u.lastSeen && now - u.lastSeen > IDLE_MS).forEach((u) => applyIdle(d, u, u.lastSeen, now)); // tab closed / laptop asleep
  d.reminders.filter((r) => !r.fired && r.at <= now).forEach((r) => { r.fired = true; notify(d, [r.userId], 'reminder', 'Reminder', r.text); });
  d.meetings.filter((m) => !m.soon && m.at - now < 10 * 60000 && m.at > now - 60000).forEach((m) => { m.soon = true; notify(d, m.attendees, 'meeting', 'Meeting starting soon', `${m.title} at ${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`); });
}

async function handle(req, { params }) {
  const route = params.r.join('/');
  const d = load(); const now = Date.now();
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

  if (route === 'login') {
    const u = d.users.find((x) => x.email.toLowerCase() === String(body.email || '').trim().toLowerCase());
    if (!u || u.password !== hash(String(body.password || ''))) return err('Wrong email or password', 401);
    u.lastSeen = now; save(d);
    const res = NextResponse.json({ user: pub(u) });
    res.cookies.set('sid', makeToken(u.id), { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 604800 });
    return res;
  }
  const me = userFromToken(d, cookies().get('sid')?.value);
  if (route === 'logout') {
    if (me) { me.lastSeen = 0; save(d); }
    const res = NextResponse.json({ ok: true }); res.cookies.delete('sid'); return res;
  }
  if (!me) return err('Not signed in', 401);
  const admin = me.role === 'admin';

  if (route === 'state') {
    me.lastSeen = now; sweep(d, now); save(d);
    const notifs = d.notifs.filter((n) => n.userId === me.id).slice(-40).reverse();
    if (admin) return NextResponse.json({ me: pub(me), now, notifs, users: d.users.filter((u) => u.role !== 'admin').map(pub), tasks: d.tasks, breaks: d.breaks, reports: d.reports, leaves: d.leaves, teams: d.teams, announcements: d.announcements, meetings: d.meetings, reminders: [] });
    const teams = d.teams.filter((t) => t.members.includes(me.id)); const ids = new Set(teams.flatMap((t) => t.members));
    return NextResponse.json({ me: pub(me), now, notifs, teams, users: d.users.filter((u) => ids.has(u.id)).map(pub),
      tasks: d.tasks.filter((t) => t.assignee === me.id), breaks: d.breaks.filter((b) => b.userId === me.id), reports: d.reports.filter((r) => r.userId === me.id), leaves: d.leaves.filter((l) => l.userId === me.id),
      announcements: d.announcements.filter((a) => !a.teamId || teams.some((t) => t.id === a.teamId)), meetings: d.meetings.filter((m) => m.attendees.includes(me.id)), reminders: d.reminders.filter((r) => r.userId === me.id) });
  }
  if (route === 'notif/read') { d.notifs.filter((n) => n.userId === me.id && (!body.id || n.id === body.id)).forEach((n) => (n.read = true)); save(d); return NextResponse.json({ ok: true }); }

  const mine = () => d.tasks.find((t) => t.id === body.id && t.assignee === me.id);
  if (route === 'task/start') {
    const t = mine(); if (!t) return err('Task not found', 404);
    if (t.status === 'done') return err('Task already finished');
    closeSessions(d, me.id, now); closeBreaks(d, me.id, now);
    d.tasks.filter((x) => x.assignee === me.id && x.status === 'in_progress').forEach((x) => (x.status = 'paused'));
    t.status = 'in_progress'; t.startedAt ||= now; t.sessions.push({ s: now, e: null });
  } else if (route === 'task/break') {
    const t = d.tasks.find((x) => x.assignee === me.id && x.sessions.some((s) => !s.e));
    if (!t) return err('Start a task first');
    closeSessions(d, me.id, now); t.status = 'paused';
    d.breaks.push({ id: uid(), userId: me.id, type: body.type === 'lunch' ? 'lunch' : 'break', taskId: t.id, s: now, e: null });
  } else if (route === 'task/idle') {
    applyIdle(d, me, Math.min(now, Math.max(Number(body.since) || now, now - 6 * 36e5)), now);
  } else if (route === 'task/resume') {
    const b = d.breaks.find((x) => x.userId === me.id && !x.e); if (!b) return err('You are not on a break');
    b.e = now; const t = d.tasks.find((x) => x.id === b.taskId);
    if (t && t.status !== 'done') { t.status = 'in_progress'; t.sessions.push({ s: now, e: null }); }
  } else if (route === 'idle/convert') { // "I was actually on a break"
    const b = d.breaks.filter((x) => x.userId === me.id && x.type === 'idle').pop(); if (b) b.type = body.type === 'lunch' ? 'lunch' : 'break';
  } else if (route === 'task/done') {
    const t = mine(); if (!t) return err('Task not found', 404);
    t.sessions.forEach((s) => { if (!s.e) s.e = now; }); closeBreaks(d, me.id, now);
    t.status = 'done'; t.doneAt = now;
    notify(d, admins(d), 'task', `${me.name} finished a task`, t.title);
  } else if (route === 'report/create') {
    if (!String(body.text || '').trim()) return err('Write something first');
    d.reports.push({ id: uid(), userId: me.id, taskId: body.taskId || null, text: String(body.text).trim(), createdAt: now });
    notify(d, admins(d), 'report', `${me.name} sent a daily report`, String(body.text).slice(0, 90));
  } else if (route === 'leave/create') {
    if (!body.reason || !body.from || !body.to) return err('Fill in reason and both dates');
    if (body.to < body.from) return err('End date is before start date');
    d.leaves.push({ id: uid(), userId: me.id, reason: String(body.reason).trim(), from: body.from, to: body.to, status: 'pending', createdAt: now });
    notify(d, admins(d), 'leave', `${me.name} requested leave`, `${body.from} → ${body.to}: ${body.reason}`);
  } else if (route === 'reminder/create') {
    if (!body.text || !body.at || body.at < now) return err('Add text and a time in the future');
    d.reminders.push({ id: uid(), userId: me.id, text: String(body.text).trim(), at: Number(body.at), fired: false });
  } else if (route === 'reminder/delete') {
    d.reminders = d.reminders.filter((r) => !(r.id === body.id && r.userId === me.id));
  } else if (!admin) return err('Forbidden', 403);
  else if (route === 'employee/create') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!body.name || !email || !body.password) return err('Name, email and password are required');
    if (d.users.some((u) => u.email === email)) return err('That email already exists');
    d.users.push({ id: uid(), name: String(body.name).trim(), email, password: hash(String(body.password)), role: 'employee', lastSeen: 0, createdAt: now });
  } else if (route === 'employee/delete') {
    d.users = d.users.filter((u) => u.id !== body.id); d.tasks = d.tasks.filter((t) => t.assignee !== body.id);
    d.breaks = d.breaks.filter((b) => b.userId !== body.id); d.teams.forEach((t) => (t.members = t.members.filter((m) => m !== body.id)));
  } else if (route === 'team/create') {
    if (!body.name) return err('Team name is required');
    d.teams.push({ id: uid(), name: String(body.name).trim(), color: body.color || '#8B7BFF', members: body.members || [], createdAt: now });
  } else if (route === 'team/members') {
    const t = d.teams.find((x) => x.id === body.id); if (!t) return err('Team not found', 404);
    const added = (body.members || []).filter((m) => !t.members.includes(m)); t.members = body.members || [];
    notify(d, added, 'team', `You joined ${t.name}`, 'Check your Team tab to see your teammates.');
  } else if (route === 'team/delete') {
    d.teams = d.teams.filter((t) => t.id !== body.id);
  } else if (route === 'task/create') {
    if (!body.title || (!body.assignee && !body.teamId)) return err('Title and an employee or team are required');
    const team = d.teams.find((t) => t.id === body.teamId); const targets = team ? team.members : [body.assignee];
    if (!targets.length) return err('That team has no members yet');
    const gid = uid();
    targets.forEach((a) => d.tasks.push({ id: uid(), groupId: gid, teamId: team?.id || null, title: String(body.title).trim(), description: body.description || '', assignee: a, priority: body.priority || 'medium', due: body.due || null, status: 'todo', createdAt: now, startedAt: null, doneAt: null, sessions: [] }));
    notify(d, targets, 'task', 'New task assigned', `${body.title}${team ? ' · team ' + team.name : ''}`);
  } else if (route === 'task/delete') {
    d.tasks = d.tasks.filter((t) => t.id !== body.id);
  } else if (route === 'leave/decide') {
    const l = d.leaves.find((x) => x.id === body.id); if (!l) return err('Not found', 404);
    l.status = body.status === 'approved' ? 'approved' : 'rejected'; l.decidedAt = now;
    notify(d, [l.userId], 'leave', `Leave ${l.status}`, `${l.from} → ${l.to}`);
  } else if (route === 'announce/create') {
    if (!body.title) return err('Title is required');
    const team = d.teams.find((t) => t.id === body.teamId);
    d.announcements.push({ id: uid(), title: String(body.title).trim(), body: body.body || '', teamId: team?.id || null, createdAt: now });
    notify(d, (team ? team.members : d.users.filter((u) => u.role === 'employee').map((u) => u.id)), 'announce', body.title, String(body.body || '').slice(0, 100));
  } else if (route === 'announce/delete') {
    d.announcements = d.announcements.filter((a) => a.id !== body.id);
  } else if (route === 'meeting/create') {
    const team = d.teams.find((t) => t.id === body.teamId);
    const attendees = [...new Set([...(body.attendees || []), ...(team ? team.members : [])])];
    if (!body.title || !body.at || !attendees.length) return err('Title, time and at least one attendee or team are required');
    d.meetings.push({ id: uid(), title: String(body.title).trim(), at: Number(body.at), duration: Number(body.duration) || 30, link: body.link || '', teamId: team?.id || null, attendees, createdAt: now, soon: false });
    notify(d, attendees, 'meeting', 'Meeting scheduled', `${body.title} · ${new Date(Number(body.at)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`);
  } else if (route === 'meeting/delete') {
    d.meetings = d.meetings.filter((m) => m.id !== body.id);
  } else return err('Unknown action', 404);

  save(d); return NextResponse.json({ ok: true });
}
export { handle as GET, handle as POST };
