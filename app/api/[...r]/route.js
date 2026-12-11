import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  db, must, uid, pub, mapTask, mapBreak, mapReport, mapLeave, mapTeam,
  mapAnnouncement, mapMeeting, mapReminder, mapNotif,
} from '@/lib/db';
import {
  SESSION_COOKIE, makeToken, userFromToken, sessionCookie,
  loginBlocked, recordLoginFailure, clearLoginFailures,
} from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/password.mjs';
import { SCHEMAS, FIELDS, LIMITS, validate, firstError, normalize } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const IDLE_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 600_000; // room for a resized avatar
const PRIORITIES = ['low', 'medium', 'high'];
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const AVATAR_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i;
const AVATAR_MAX = 400_000;

// ---- Errors & input helpers ------------------------------------------------

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status = 400) => {
  throw new HttpError(message, status);
};
const json = (data, status = 200) => NextResponse.json(data, { status });

// Validates `values` against a shared schema and returns the cleaned data.
function check(schema, values) {
  const { ok, errors, data } = validate(schema, values);
  if (!ok) fail(firstError(errors));
  return data;
}

const idOf = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null);
const requireId = (v, what = 'Item') => idOf(v) || fail(`${what} not found`, 404);
const idList = (v) => (Array.isArray(v) ? [...new Set(v.filter(idOf))].slice(0, 500) : []);
const oneOf = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

function avatarValue(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v);
  if (s.length > AVATAR_MAX) fail('That image is too large — try a smaller photo');
  if (!AVATAR_RE.test(s)) fail('Unsupported image format');
  return s;
}

function clientIp(req) {
  const fwd = req.headers.get('x-forwarded-for');
  return (fwd && fwd.split(',')[0].trim()) || req.headers.get('x-real-ip') || 'local';
}

// Blocks cross-site form posts. Browsers always send Origin on cross-site POSTs.
function sameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === req.headers.get('host') || host === req.headers.get('x-forwarded-host');
  } catch {
    return false;
  }
}

async function readBody(req) {
  if (req.method !== 'POST') return {};
  if (!sameOrigin(req)) fail('Cross-site request blocked', 403);
  if (!(req.headers.get('content-type') || '').includes('application/json')) fail('Expected JSON', 415);
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) fail('Request is too large', 413);
  try {
    const body = text ? JSON.parse(text) : {};
    return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  } catch {
    fail('Invalid JSON');
  }
}

// ---- Data helpers ----------------------------------------------------------

async function adminIds(sb) {
  const rows = await must(sb.from('users').select('id').eq('role', 'admin'));
  return rows.map((u) => u.id);
}

// Keeps only ids that belong to existing employees.
async function employeeIds(sb, ids) {
  if (!ids.length) return [];
  const rows = await must(sb.from('users').select('id').in('id', ids).eq('role', 'employee'));
  return rows.map((u) => u.id);
}

async function notify(sb, ids, kind, title, body) {
  const now = Date.now();
  const rows = [...new Set(ids)].map((id) => ({
    id: uid(), user_id: id, kind, title, body, created_at: now, read: false,
  }));
  if (rows.length) await must(sb.from('notifs').insert(rows));
}

async function closeSessions(sb, userId, at) {
  const tasks = await must(sb.from('tasks').select('id,sessions').eq('assignee', userId).eq('status', 'in_progress'));
  for (const t of tasks) {
    const sessions = (t.sessions || []).map((s) => (!s.e ? { ...s, e: Math.max(s.s, at) } : s));
    await must(sb.from('tasks').update({ sessions }).eq('id', t.id));
  }
}

async function closeBreaks(sb, userId, at) {
  await must(sb.from('breaks').update({ e: at }).eq('user_id', userId).is('e', null));
}

async function removeFromArrays(sb, table, column, id) {
  const rows = await must(sb.from(table).select(`id,${column}`).contains(column, [id]));
  for (const r of rows) {
    await must(sb.from(table).update({ [column]: (r[column] || []).filter((x) => x !== id) }).eq('id', r.id));
  }
}

const findTeam = async (sb, id) => {
  const team = await must(sb.from('teams').select('*').eq('id', requireId(id, 'Team')).maybeSingle());
  return team || fail('Team not found', 404);
};

// Auto-pause a running task as idle (time counted only up to `since`).
async function applyIdle(sb, u, since, now) {
  const t = await must(sb.from('tasks').select('*').eq('assignee', u.id).eq('status', 'in_progress').limit(1).maybeSingle());
  if (!t) return false;
  await closeSessions(sb, u.id, since);
  await must(sb.from('tasks').update({ status: 'paused' }).eq('id', t.id));
  await must(sb.from('breaks').insert({ id: uid(), user_id: u.id, type: 'idle', task_id: t.id, s: since, e: null }));
  await notify(sb, await adminIds(sb), 'idle', `${u.name} went idle`, `No activity for ${Math.round((now - since) / 60000)} min while working on “${t.title}”. Timer paused.`);
  await notify(sb, [u.id], 'idle', 'Timer paused — you were idle', 'No activity for 10+ minutes without a break. Resume when you’re back.');
  return true;
}

// Background jobs piggy-backed on state polling: idle users, reminders, meetings.
// Every poll from every user used to run these; once per SWEEP_MS per server is plenty
// (idle is a 10-minute window, meeting alerts a 10-minute lead).
const SWEEP_MS = 15_000;
let lastSweep = 0;
let sweeping = null;
function sweep(sb, now) {
  if (sweeping) return sweeping;
  if (now - lastSweep < SWEEP_MS) return Promise.resolve();
  lastSweep = now;
  // A failed job is logged and retried on a later sweep; it must not fail the user's request.
  sweeping = runSweep(sb, now).catch((e) => console.error('sweep failed', e)).finally(() => { sweeping = null; });
  return sweeping;
}

async function runSweep(sb, now) {
  const [users, dueReminders, soonMeetings] = await Promise.all([
    must(sb.from('users').select('*').eq('role', 'employee').gt('last_seen', 0).lt('last_seen', now - IDLE_MS)),
    must(sb.from('reminders').select('*').eq('fired', false).lte('remind_at', now)),
    must(sb.from('meetings').select('*').eq('soon', false).lt('meet_at', now + 10 * 60000).gt('meet_at', now - 60000)),
  ]);
  await Promise.all([
    ...users.map((u) => applyIdle(sb, u, Number(u.last_seen), now)),
    ...dueReminders.map(async (r) => {
      await must(sb.from('reminders').update({ fired: true }).eq('id', r.id));
      await notify(sb, [r.user_id], 'reminder', 'Reminder', r.text);
    }),
    ...soonMeetings.map(async (m) => {
      await must(sb.from('meetings').update({ soon: true }).eq('id', m.id));
      const at = new Date(Number(m.meet_at)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      await notify(sb, m.attendees, 'meeting', 'Meeting starting soon', `${m.title} at ${at}`);
    }),
  ]);
}

// ---- Public routes ---------------------------------------------------------

let dummyHash; // verified against when the email is unknown, so timing doesn't reveal accounts

const publicRoutes = {
  async login({ sb, body, now, req }) {
    const email = normalize(FIELDS.email, body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password || email.length > LIMITS.email || password.length > LIMITS.passwordMax) fail('Wrong email or password', 401);

    const key = `${clientIp(req)}|${email}`;
    const wait = loginBlocked(key);
    if (wait) fail(`Too many sign-in attempts. Try again in ${wait} min.`, 429);

    const u = await must(sb.from('users').select('*').eq('email', email).maybeSingle());
    dummyHash ||= await hashPassword(uid());
    const { ok, needsRehash } = await verifyPassword(password, u ? u.password : dummyHash);
    if (!u || !ok) {
      recordLoginFailure(key);
      fail('Wrong email or password', 401);
    }
    clearLoginFailures(key);

    const patch = { last_seen: now };
    if (needsRehash) patch.password = await hashPassword(password);
    await must(sb.from('users').update(patch).eq('id', u.id));

    const user = { ...u, ...patch };
    const res = json({ user: pub(user) });
    res.cookies.set(sessionCookie(makeToken(user)));
    return res;
  },

  async logout({ sb }) {
    const me = await userFromToken(cookies().get(SESSION_COOKIE)?.value);
    if (me) await must(sb.from('users').update({ last_seen: 0 }).eq('id', me.id));
    const res = json({ ok: true });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  },
};

// ---- Signed-in routes (any role) -------------------------------------------

// The full role-scoped snapshot the client renders from. Returned by `state` and,
// so a click costs one round trip instead of two, by every signed-in action.
async function snapshot(sb, meId, now) {
  const [me, notifs] = await Promise.all([
    must(sb.from('users').select('*').eq('id', meId).maybeSingle()),
    must(sb.from('notifs').select('*').eq('user_id', meId).order('created_at', { ascending: false }).limit(40)),
  ]);
  if (!me) fail('Not signed in', 401);
  return me.role === 'admin' ? adminState(sb, me, now, notifs.map(mapNotif)) : employeeState(sb, me, now, notifs.map(mapNotif));
}

async function adminState(sb, me, now, notifs) {
  const [users, tasks, breaks, reports, leaves, teams, announcements, meetings] = await Promise.all([
    must(sb.from('users').select('*').neq('role', 'admin')),
    must(sb.from('tasks').select('*')),
    must(sb.from('breaks').select('*')),
    must(sb.from('reports').select('*')),
    must(sb.from('leaves').select('*')),
    must(sb.from('teams').select('*')),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*')),
  ]);
  return {
    me: pub(me), now, notifs, users: users.map(pub), tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak),
    reports: reports.map(mapReport), leaves: leaves.map(mapLeave), teams: teams.map(mapTeam),
    announcements: announcements.map(mapAnnouncement), meetings: meetings.map(mapMeeting), reminders: [],
  };
}

async function employeeState(sb, me, now, notifs) {
  // Teammates depend on the teams query; everything else runs alongside it.
  const teamsQ = must(sb.from('teams').select('*').contains('members', [me.id]));
  const usersQ = teamsQ.then((teams) => {
    const ids = [...new Set(teams.flatMap((t) => t.members || []))];
    return ids.length ? must(sb.from('users').select('*').in('id', ids)) : [];
  });
  const [teams, users, tasks, breaks, reports, leaves, announcements, meetings, reminders] = await Promise.all([
    teamsQ, usersQ,
    must(sb.from('tasks').select('*').eq('assignee', me.id)),
    must(sb.from('breaks').select('*').eq('user_id', me.id)),
    must(sb.from('reports').select('*').eq('user_id', me.id)),
    must(sb.from('leaves').select('*').eq('user_id', me.id)),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*').contains('attendees', [me.id])),
    must(sb.from('reminders').select('*').eq('user_id', me.id)),
  ]);
  const teamIds = new Set(teams.map((t) => t.id));
  return {
    me: pub(me), now, notifs, teams: teams.map(mapTeam), users: users.map(pub),
    tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak), reports: reports.map(mapReport), leaves: leaves.map(mapLeave),
    announcements: announcements.filter((a) => !a.team_id || teamIds.has(a.team_id)).map(mapAnnouncement),
    meetings: meetings.map(mapMeeting), reminders: reminders.map(mapReminder),
  };
}

const myTask = async (sb, me, id) => {
  const t = await must(sb.from('tasks').select('*').eq('id', requireId(id, 'Task')).eq('assignee', me.id).maybeSingle());
  return t || fail('Task not found', 404);
};

const userRoutes = {
  async state({ sb, me, now }) {
    await must(sb.from('users').update({ last_seen: now }).eq('id', me.id));
    await sweep(sb, now);
    return json(await snapshot(sb, me.id, now));
  },

  async 'notif/read'({ sb, me, body }) {
    let q = sb.from('notifs').update({ read: true }).eq('user_id', me.id);
    if (body.id !== undefined) q = q.eq('id', requireId(body.id, 'Notification'));
    await must(q);
  },

  // Deletes one of the caller's notifications. Scoped by user_id, so an id
  // belonging to someone else matches nothing.
  async 'notif/remove'({ sb, me, body }) {
    await must(sb.from('notifs').delete().eq('user_id', me.id).eq('id', requireId(body.id, 'Notification')));
  },

  async 'notif/clear'({ sb, me }) {
    await must(sb.from('notifs').delete().eq('user_id', me.id));
  },

  async 'task/start'({ sb, me, body, now }) {
    const t = await myTask(sb, me, body.id);
    if (t.status === 'done') fail('Task already finished');
    await closeSessions(sb, me.id, now);
    await closeBreaks(sb, me.id, now);
    await must(sb.from('tasks').update({ status: 'paused' }).eq('assignee', me.id).eq('status', 'in_progress'));
    const fresh = await must(sb.from('tasks').select('sessions,started_at').eq('id', t.id).maybeSingle());
    await must(sb.from('tasks').update({
      status: 'in_progress',
      started_at: fresh.started_at || now,
      sessions: [...(fresh.sessions || []), { s: now, e: null }],
    }).eq('id', t.id));
  },

  async 'task/break'({ sb, me, body, now }) {
    const t = await must(sb.from('tasks').select('*').eq('assignee', me.id).eq('status', 'in_progress').limit(1).maybeSingle());
    if (!t) fail('Start a task first');
    await closeSessions(sb, me.id, now);
    await must(sb.from('tasks').update({ status: 'paused' }).eq('id', t.id));
    await must(sb.from('breaks').insert({ id: uid(), user_id: me.id, type: oneOf(body.type, ['lunch', 'break'], 'break'), task_id: t.id, s: now, e: null }));
  },

  async 'task/idle'({ sb, me, body, now }) {
    const since = Math.min(now, Math.max(Number(body.since) || now, now - 6 * 36e5));
    await applyIdle(sb, me, since, now);
  },

  async 'task/resume'({ sb, me, now }) {
    const b = await must(sb.from('breaks').select('*').eq('user_id', me.id).is('e', null).order('s', { ascending: true }).limit(1).maybeSingle());
    if (!b) fail('You are not on a break');
    await must(sb.from('breaks').update({ e: now }).eq('id', b.id));
    if (!b.task_id) return;
    const t = await must(sb.from('tasks').select('*').eq('id', b.task_id).maybeSingle());
    if (t && t.status !== 'done') {
      await must(sb.from('tasks').update({
        status: 'in_progress',
        sessions: [...(t.sessions || []), { s: now, e: null }],
      }).eq('id', t.id));
    }
  },

  // "I was actually on a break"
  async 'idle/convert'({ sb, me, body }) {
    const b = await must(sb.from('breaks').select('*').eq('user_id', me.id).eq('type', 'idle').order('s', { ascending: false }).limit(1).maybeSingle());
    if (b) await must(sb.from('breaks').update({ type: oneOf(body.type, ['lunch', 'break'], 'break') }).eq('id', b.id));
  },

  async 'task/done'({ sb, me, body, now }) {
    const t = await myTask(sb, me, body.id);
    await must(sb.from('tasks').update({
      sessions: (t.sessions || []).map((s) => (s.e ? s : { ...s, e: now })),
      status: 'done',
      done_at: now,
    }).eq('id', t.id));
    await closeBreaks(sb, me.id, now);
    await notify(sb, await adminIds(sb), 'task', `${me.name} finished a task`, t.title);
  },

  async 'report/create'({ sb, me, body, now }) {
    const data = check(SCHEMAS.report, body);
    const taskId = body.taskId ? (await myTask(sb, me, body.taskId)).id : null;
    await must(sb.from('reports').insert({ id: uid(), user_id: me.id, task_id: taskId, title: data.title, body: data.text, created_at: now }));
    await notify(sb, await adminIds(sb), 'report', `${me.name} sent a daily report`, data.title);
  },

  async 'leave/create'({ sb, me, body, now }) {
    const data = check(SCHEMAS.leave, body);
    if (data.to < data.from) fail('End date is before start date');
    await must(sb.from('leaves').insert({
      id: uid(), user_id: me.id, reason: data.reason, from_date: data.from, to_date: data.to,
      status: 'pending', created_at: now, decided_at: null,
    }));
    await notify(sb, await adminIds(sb), 'leave', `${me.name} requested leave`, `${data.from} → ${data.to}: ${data.reason.slice(0, 120)}`);
  },

  async 'reminder/create'({ sb, me, body, now }) {
    const data = check(SCHEMAS.reminder, body);
    const at = Number(body.at);
    if (!Number.isFinite(at) || at < now) fail('Pick a time in the future');
    if (at > now + 366 * 864e5) fail('Pick a time within the next year');
    await must(sb.from('reminders').insert({ id: uid(), user_id: me.id, text: data.text, remind_at: at, fired: false }));
  },

  async 'reminder/delete'({ sb, me, body }) {
    await must(sb.from('reminders').delete().eq('id', requireId(body.id, 'Reminder')).eq('user_id', me.id));
  },

  async 'profile/update'({ sb, me, body }) {
    const patch = {};
    if (body.name !== undefined) {
      if (me.role !== 'admin') fail('Only an admin can change your name', 403);
      patch.name = check(SCHEMAS.profile, body).name;
    }
    const avatar = avatarValue(body.avatar);
    if (avatar !== undefined) patch.avatar = avatar;
    if (!Object.keys(patch).length) fail('Nothing to update');
    await must(sb.from('users').update(patch).eq('id', me.id));
  },
};

// ---- Admin-only routes -----------------------------------------------------

const adminRoutes = {
  async 'employee/create'({ sb, body, now }) {
    const data = check(SCHEMAS.employeeCreate, body);
    const existing = await must(sb.from('users').select('id').eq('email', data.email).maybeSingle());
    if (existing) fail('That email already exists');
    await must(sb.from('users').insert({
      id: uid(), name: data.name, email: data.email, password: await hashPassword(data.password),
      role: 'employee', last_seen: 0, created_at: now,
    }));
  },

  async 'employee/update'({ sb, body }) {
    const u = await must(sb.from('users').select('*').eq('id', requireId(body.id, 'Employee')).maybeSingle());
    if (!u) fail('Employee not found', 404);
    if (u.role === 'admin') fail('Admins edit their own profile');
    const data = check(SCHEMAS.employeeUpdate, {
      name: body.name ?? u.name,
      email: body.email ?? u.email,
      password: body.password,
    });
    if (data.email !== u.email) {
      const dup = await must(sb.from('users').select('id').eq('email', data.email).maybeSingle());
      if (dup) fail('That email already exists');
    }
    const patch = { name: data.name, email: data.email };
    if (data.password) patch.password = await hashPassword(data.password);
    const avatar = avatarValue(body.avatar);
    if (avatar !== undefined) patch.avatar = avatar;
    await must(sb.from('users').update(patch).eq('id', u.id));
  },

  async 'employee/delete'({ sb, body }) {
    const u = await must(sb.from('users').select('id,role').eq('id', requireId(body.id, 'Employee')).maybeSingle());
    if (!u) fail('Employee not found', 404);
    if (u.role === 'admin') fail('Admin accounts cannot be deleted here');
    await removeFromArrays(sb, 'teams', 'members', u.id);
    await removeFromArrays(sb, 'meetings', 'attendees', u.id);
    for (const [table, column] of [['tasks', 'assignee'], ['breaks', 'user_id'], ['reports', 'user_id'], ['leaves', 'user_id'], ['reminders', 'user_id'], ['notifs', 'user_id']]) {
      await must(sb.from(table).delete().eq(column, u.id));
    }
    await must(sb.from('users').delete().eq('id', u.id));
  },

  async 'team/create'({ sb, body, now }) {
    const data = check(SCHEMAS.team, body);
    await must(sb.from('teams').insert({
      id: uid(), name: data.name, color: COLOR_RE.test(body.color) ? body.color : '#8B7BFF',
      members: await employeeIds(sb, idList(body.members)), created_at: now,
    }));
  },

  async 'team/members'({ sb, body }) {
    const t = await findTeam(sb, body.id);
    const next = await employeeIds(sb, idList(body.members));
    const added = next.filter((m) => !(t.members || []).includes(m));
    await must(sb.from('teams').update({ members: next }).eq('id', t.id));
    await notify(sb, added, 'team', `You joined ${t.name}`, 'Check your Team tab to see your teammates.');
  },

  async 'team/delete'({ sb, body }) {
    await must(sb.from('teams').delete().eq('id', requireId(body.id, 'Team')));
  },

  async 'task/create'({ sb, body, now }) {
    const data = check(SCHEMAS.task, body);
    if (!body.assignee && !body.teamId) fail('Choose an employee or a team');
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    const targets = await employeeIds(sb, team ? team.members || [] : [requireId(body.assignee, 'Employee')]);
    if (!targets.length) fail(team ? 'That team has no members yet' : 'Employee not found', team ? 400 : 404);
    const groupId = uid();
    await must(sb.from('tasks').insert(targets.map((assignee) => ({
      id: uid(), group_id: groupId, team_id: team?.id || null, title: data.title, description: data.description,
      assignee, priority: oneOf(body.priority, PRIORITIES, 'medium'), due: data.due || null, status: 'todo',
      created_at: now, started_at: null, done_at: null, sessions: [],
    }))));
    await notify(sb, targets, 'task', 'New task assigned', `${data.title}${team ? ' · team ' + team.name : ''}`);
  },

  async 'task/delete'({ sb, body }) {
    await must(sb.from('tasks').delete().eq('id', requireId(body.id, 'Task')));
  },

  async 'leave/decide'({ sb, body, now }) {
    const l = await must(sb.from('leaves').select('*').eq('id', requireId(body.id, 'Leave request')).maybeSingle());
    if (!l) fail('Leave request not found', 404);
    const status = body.status === 'approved' ? 'approved' : 'rejected';
    await must(sb.from('leaves').update({ status, decided_at: now }).eq('id', l.id));
    await notify(sb, [l.user_id], 'leave', `Leave ${status}`, `${l.from_date} → ${l.to_date}`);
  },

  async 'announce/create'({ sb, body, now }) {
    const data = check(SCHEMAS.announcement, body);
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    await must(sb.from('announcements').insert({ id: uid(), title: data.title, body: data.body, team_id: team?.id || null, created_at: now }));
    const targets = team ? team.members || [] : (await must(sb.from('users').select('id').eq('role', 'employee'))).map((u) => u.id);
    await notify(sb, targets, 'announce', data.title, data.body.slice(0, 100));
  },

  async 'announce/delete'({ sb, body }) {
    await must(sb.from('announcements').delete().eq('id', requireId(body.id, 'Announcement')));
  },

  async 'meeting/create'({ sb, body, now }) {
    const data = check(SCHEMAS.meeting, body);
    const at = Number(body.at);
    if (!Number.isFinite(at) || at < now - 60000) fail('Pick a date and time in the future');
    const duration = Math.round(Number(body.duration));
    if (!Number.isFinite(duration) || duration < 5 || duration > 480) fail('Duration must be between 5 and 480 minutes');
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    const attendees = await employeeIds(sb, [...new Set([...idList(body.attendees), ...(team?.members || [])])]);
    if (!attendees.length) fail('Invite at least one person or team');
    await must(sb.from('meetings').insert({
      id: uid(), title: data.title, meet_at: at, duration, link: data.link,
      team_id: team?.id || null, attendees, created_at: now, soon: false,
    }));
    const when = new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    await notify(sb, attendees, 'meeting', 'Meeting scheduled', `${data.title} · ${when}`);
  },

  async 'meeting/delete'({ sb, body }) {
    await must(sb.from('meetings').delete().eq('id', requireId(body.id, 'Meeting')));
  },
};

// ---- Dispatcher ------------------------------------------------------------

const GET_ROUTES = new Set(['state']);

async function handle(req, { params }) {
  try {
    const route = params.r.join('/');
    // Only reads may use GET, so links and <img> tags cannot trigger actions.
    if (req.method === 'GET' && !GET_ROUTES.has(route)) fail('Method not allowed', 405);
    if (req.method === 'POST' && GET_ROUTES.has(route)) fail('Method not allowed', 405);

    const ctx = { req, sb: db(), now: Date.now(), body: await readBody(req) };

    if (publicRoutes[route]) return await publicRoutes[route](ctx);

    ctx.me = await userFromToken(cookies().get(SESSION_COOKIE)?.value);
    if (!ctx.me) fail('Not signed in', 401);

    const handler = userRoutes[route] || (ctx.me.role === 'admin' ? adminRoutes[route] : null);
    if (!handler) fail(adminRoutes[route] ? 'Forbidden' : 'Unknown action', adminRoutes[route] ? 403 : 404);
    const res = await handler(ctx);
    if (res) return res;
    // Hand back the fresh snapshot so the client needn't make a second request to see the change.
    // The action has already succeeded, so a failure here only drops the snapshot.
    const state = await snapshot(ctx.sb, ctx.me.id, Date.now()).catch((e) => { console.error('snapshot failed', e); return null; });
    return json(state ? { ok: true, state } : { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    const msg = e?.message || '';
    if (/Could not find the '\w+' column|column \w+\.\w+ does not exist|schema cache/i.test(msg)) {
      return json({ error: 'The database schema is out of date. Re-run supabase/schema.sql in the Supabase SQL Editor, then try again.' }, 500);
    }
    // Details go to the server log; the browser only sees them in development.
    const detail = process.env.NODE_ENV === 'production' ? '' : ` (${msg})`;
    return json({ error: `Something went wrong on the server.${detail}` }, 500);
  }
}

export { handle as GET, handle as POST };
