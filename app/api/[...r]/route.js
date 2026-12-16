import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  db, must, uid, pub, mapTask, mapBreak, mapReport, mapLeave, mapTeam, mapProject,
  mapAnnouncement, mapMeeting, mapReminder, mapNotif,
} from '@/lib/db';
import {
  SESSION_COOKIE, createSession, userFromToken, endSession, revokeSessions, sessionCookie,
  loginBlocked, recordLoginFailure, clearLoginFailures, rateLimit, clientIp,
} from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/password.mjs';
import { SCHEMAS, FIELDS, LIMITS, validate, firstError, normalize } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const IDLE_MS = 10 * 60 * 1000;
// Bodies are capped while they are read. Only the two routes that carry a photo get room for one;
// sign-in gets the least, because anyone can send it.
const MAX_BODY_BYTES = 600_000;
const SMALL_BODY_BYTES = 64_000;
const PUBLIC_BODY_BYTES = 4_000;
const BIG_BODY_ROUTES = new Set(['profile/update', 'employee/update']);
// Per-user, per-minute budgets for actions that create rows or notify others, on top of the
// general request budget, so one account cannot flood the database or everyone's inbox.
const ACTION_LIMITS = {
  'report/create': 10, 'leave/create': 10, 'reminder/create': 20, 'profile/update': 10, 'task/idle': 6,
  'employee/create': 30, 'employee/update': 30, 'task/create': 30, 'announce/create': 10, 'meeting/create': 20,
  'team/create': 20, 'project/create': 20,
  'task/update': 60, 'meeting/update': 30, 'announce/update': 20, 'leave/update': 30, 'team/update': 30,
};
// Every attempt costs a scrypt hash. Above this many per minute per server, sign-in pauses for
// everyone, so forged client addresses cannot turn login into a CPU exhaustion attack.
const LOGIN_GLOBAL_PER_MIN = 300;
const AUDIT_KEEP_MS = 180 * 864e5;
const PRIORITIES = ['low', 'medium', 'high'];
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const AVATAR_RE = /^data:image\/(png|jpe?g|webp|gif);base64,([a-z0-9+/]+={0,2})$/i;
const AVATAR_MAX = 400_000;
// The first bytes each declared image type must start with, so a data URL labelled as an image
// cannot carry some other file (HTML, script, a polyglot) instead.
const MAGIC = {
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1')),
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};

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
// no-store: responses hold personal data and must never sit in a browser, proxy or CDN cache.
const json = (data, status = 200, headers = {}) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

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
// Strings only: a regex test would coerce an array such as ['#ffffff'] and let it through.
const colorOf = (v, fallback) => (typeof v === 'string' && COLOR_RE.test(v) ? v : fallback);

function avatarValue(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string') fail('Unsupported image format');
  if (v.length > AVATAR_MAX) fail('That image is too large — try a smaller photo');
  const m = AVATAR_RE.exec(v);
  if (!m || m[2].length % 4 !== 0) fail('Unsupported image format');
  const kind = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
  if (!MAGIC[kind](Buffer.from(m[2].slice(0, 24), 'base64'))) fail('That file is not a valid image');
  return v;
}

// Blocks cross-site posts. Browsers always send Origin (and Sec-Fetch-Site) on cross-site POSTs.
function sameOrigin(req) {
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === req.headers.get('host') || host === req.headers.get('x-forwarded-host');
  } catch {
    return false;
  }
}

async function readBody(req, max) {
  if (req.method !== 'POST') return {};
  if (!sameOrigin(req)) fail('Cross-site request blocked', 403);
  if (!/^application\/json\b/i.test(req.headers.get('content-type') || '')) fail('Expected JSON', 415);
  // Refuse by declared size first, then enforce the cap while reading, so an oversized
  // (or length-less chunked) body is never buffered in full.
  if (Number(req.headers.get('content-length')) > max) fail('Request is too large', 413);
  const chunks = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { reader.cancel().catch(() => {}); fail('Request is too large', 413); }
      chunks.push(value);
    }
  }
  const text = Buffer.concat(chunks).toString('utf8');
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

// Security audit trail (sign-ins, lockouts, admin changes) in the `audit` table, for review in
// Supabase. Writing it must never break the action it records, so failures are only logged.
let warnedNoAudit = false;
async function audit(sb, req, actor, action, target = null, detail = null) {
  const row = {
    id: uid(), at: Date.now(), actor: actor || null, action, ip: clientIp(req),
    target: typeof target === 'string' ? target.slice(0, 64) : null,
    detail: typeof detail === 'string' ? detail.slice(0, 200) : null,
  };
  await must(sb.from('audit').insert(row)).catch((e) => {
    if (NO_TABLE_RE.test(e?.message || '')) {
      if (!warnedNoAudit) { warnedNoAudit = true; console.warn('[audit] Table missing: re-run supabase/schema.sql to enable the audit log.'); }
    } else console.error('audit failed', e);
  });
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

const PROJECT_STATUS = ['active', 'on_hold', 'done'];
const LEAVE_STATUS = ['pending', 'approved', 'rejected'];

const findProject = async (sb, id) => {
  const p = await must(sb.from('projects').select('*').eq('id', requireId(id, 'Project')).maybeSingle());
  return p || fail('Project not found', 404);
};

// Until supabase/schema.sql is re-run, the projects table doesn't exist. Reads
// fall back to "no projects" so the rest of the app keeps working.
const NO_TABLE_RE = /could not find the table|relation .* does not exist/i;
let warnedNoProjects = false;
const unlessNoProjects = (promise, fallback = []) => promise.catch((e) => {
  if (!NO_TABLE_RE.test(e?.message || '')) throw e;
  if (!warnedNoProjects) { warnedNoProjects = true; console.warn('[projects] Table missing: re-run supabase/schema.sql in Supabase to enable projects.'); }
  return fallback;
});

function meetingTime(v, now) {
  const at = Number(v);
  if (!Number.isFinite(at) || at < now - 60000) fail('Pick a date and time in the future');
  return at;
}
function meetingDuration(v) {
  const d = Math.round(Number(v));
  if (!Number.isFinite(d) || d < 5 || d > 480) fail('Duration must be between 5 and 480 minutes');
  return d;
}
const meetingWhen = (at) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// Keeps only ids that belong to existing teams.
async function existingTeamIds(sb, ids) {
  if (!ids.length) return [];
  const rows = await must(sb.from('teams').select('id').in('id', ids));
  return rows.map((t) => t.id);
}

// Everyone on a project: its direct members plus the members of its teams.
async function projectPeople(sb, p) {
  const teams = (p.teams || []).length ? await must(sb.from('teams').select('members').in('id', p.teams)) : [];
  return [...new Set([...(p.members || []), ...teams.flatMap((t) => t.members || [])])];
}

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

// Pauses a running task whose scheduled "hold" time has passed. Time is counted only up to
// `pause_at`, however late the sweep runs. A hold that no longer applies is just cleared.
async function applyHold(sb, t) {
  const at = Number(t.pause_at), open = (t.sessions || []).find((s) => !s.e);
  if (t.status !== 'in_progress' || !open || open.s >= at) return must(sb.from('tasks').update({ pause_at: null }).eq('id', t.id));
  await must(sb.from('tasks').update({
    status: 'paused', pause_at: null,
    sessions: t.sessions.map((s) => (s.e ? s : { ...s, e: Math.max(s.s, at) })),
  }).eq('id', t.id));
  await notify(sb, [t.assignee], 'task', 'Task paused as scheduled', `“${t.title}” was paused automatically. Press Continue when you’re back.`);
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
  const [users, dueReminders, soonMeetings, heldTasks] = await Promise.all([
    must(sb.from('users').select('*').eq('role', 'employee').gt('last_seen', 0).lt('last_seen', now - IDLE_MS)),
    must(sb.from('reminders').select('*').eq('fired', false).lte('remind_at', now)),
    must(sb.from('meetings').select('*').eq('soon', false).lt('meet_at', now + 10 * 60000).gt('meet_at', now - 60000)),
    // Until schema.sql is re-run there is no pause_at column; holds are simply off.
    must(sb.from('tasks').select('*').not('pause_at', 'is', null).lte('pause_at', now)).catch((e) => {
      if (!/pause_at/.test(e?.message || '')) throw e;
      return [];
    }),
  ]);
  await Promise.all([
    // Housekeeping so notifications and spent reminders can't grow without bound.
    must(sb.from('notifs').delete().lt('created_at', now - 30 * 864e5)),
    must(sb.from('reminders').delete().eq('fired', true).lt('remind_at', now - 7 * 864e5)),
    ...[must(sb.from('sessions').delete().lt('expires_at', now)), must(sb.from('audit').delete().lt('at', now - AUDIT_KEEP_MS))]
      .map((p) => p.catch((e) => { if (!NO_TABLE_RE.test(e?.message || '')) throw e; })),
    ...users.map((u) => applyIdle(sb, u, Number(u.last_seen), now)),
    ...heldTasks.map((t) => applyHold(sb, t)),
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

    const ip = clientIp(req);
    // Every attempt costs a scrypt hash, so cap raw volume per address, and in total, before anything else.
    if (rateLimit(`login:${ip}`, 30)) fail('Too many requests. Slow down and try again shortly.', 429);
    if (rateLimit('login:*', LOGIN_GLOBAL_PER_MIN)) fail('Sign-in is busy. Try again in a minute.', 429);
    const key = `${ip}|${email}`, emailKey = `email|${email}`;
    const wait = loginBlocked(key, emailKey);
    if (wait) fail(`Too many sign-in attempts. Try again in ${wait} min.`, 429);

    const u = await must(sb.from('users').select('*').eq('email', email).maybeSingle());
    dummyHash ||= await hashPassword(uid());
    const { ok, needsRehash } = await verifyPassword(password, u ? u.password : dummyHash);
    if (!u || !ok) {
      const locked = recordLoginFailure(key, emailKey);
      await audit(sb, req, u?.id, locked ? 'login/locked' : 'login/fail', u?.id, email);
      // Someone is guessing a real account's password from many places: tell the admins once.
      if (locked && u) await notify(sb, await adminIds(sb), 'security', 'Possible password guessing', `Sign-in for ${u.email} was paused for 15 minutes after repeated wrong passwords.`);
      fail('Wrong email or password', 401);
    }
    clearLoginFailures(key, emailKey);

    const patch = { last_seen: now };
    if (needsRehash) patch.password = await hashPassword(password);
    await must(sb.from('users').update(patch).eq('id', u.id));

    // A fresh session id on every sign-in (no fixation). A session this browser already had is ended.
    const old = (await cookies()).get(SESSION_COOKIE)?.value;
    await endSession(sb, old);
    const res = json({ user: pub({ ...u, ...patch }) });
    res.cookies.set(sessionCookie(await createSession(sb, u.id, now)));
    await audit(sb, req, u.id, 'login/ok', u.id);
    return res;
  },

  async logout({ sb, req }) {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const me = await userFromToken(token);
    // Deleting the row is what signs out: a copied cookie stops working too.
    await endSession(sb, token);
    if (me) {
      await must(sb.from('users').update({ last_seen: 0 }).eq('id', me.id));
      await audit(sb, req, me.id, 'logout', me.id);
    }
    const res = json({ ok: true });
    res.cookies.set({ ...sessionCookie(''), maxAge: 0 });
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
  const [users, tasks, breaks, reports, leaves, teams, announcements, meetings, projects] = await Promise.all([
    must(sb.from('users').select('*').neq('role', 'admin')),
    must(sb.from('tasks').select('*')),
    must(sb.from('breaks').select('*')),
    must(sb.from('reports').select('*')),
    must(sb.from('leaves').select('*')),
    must(sb.from('teams').select('*')),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*')),
    unlessNoProjects(must(sb.from('projects').select('*'))),
  ]);
  return {
    me: pub(me), now, notifs, users: users.map(pub), tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak),
    reports: reports.map(mapReport), leaves: leaves.map(mapLeave), teams: teams.map(mapTeam), projects: projects.map(mapProject),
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
  const tasksQ = must(sb.from('tasks').select('*').eq('assignee', me.id));
  // Projects I'm on directly, through one of my teams, or through a task of mine.
  const projectsQ = Promise.all([teamsQ, tasksQ]).then(async ([teams, tasks]) => {
    const tIds = teams.map((t) => t.id), pIds = [...new Set(tasks.map((t) => t.project_id).filter(Boolean))];
    const lists = await Promise.all([
      must(sb.from('projects').select('*').contains('members', [me.id])),
      tIds.length ? must(sb.from('projects').select('*').overlaps('teams', tIds)) : [],
      pIds.length ? must(sb.from('projects').select('*').in('id', pIds)) : [],
    ]);
    const list = [...new Map(lists.flat().map((p) => [p.id, p])).values()];
    const otherTeams = [...new Set(list.flatMap((p) => p.teams || []))].filter((id) => !tIds.includes(id));
    const ids = [...new Set(list.flatMap((p) => p.members || []))];
    const [pTeams, pUsers] = await Promise.all([
      otherTeams.length ? must(sb.from('teams').select('id,name,color').in('id', otherTeams)) : [],
      ids.length ? must(sb.from('users').select('*').in('id', ids)) : [],
    ]);
    return { list, pTeams, pUsers };
  });
  const projectsSafeQ = unlessNoProjects(projectsQ, { list: [], pTeams: [], pUsers: [] });
  const [teams, users, tasks, breaks, reports, leaves, announcements, meetings, reminders, proj] = await Promise.all([
    teamsQ, usersQ, tasksQ,
    must(sb.from('breaks').select('*').eq('user_id', me.id)),
    must(sb.from('reports').select('*').eq('user_id', me.id)),
    must(sb.from('leaves').select('*').eq('user_id', me.id)),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*').contains('attendees', [me.id])),
    must(sb.from('reminders').select('*').eq('user_id', me.id)),
    projectsSafeQ,
  ]);
  const teamIds = new Set(teams.map((t) => t.id));
  const allUsers = [...new Map([...users, ...proj.pUsers].map((u) => [u.id, u])).values()];
  return {
    me: pub(me), now, notifs, teams: teams.map(mapTeam), users: allUsers.map(pub),
    projects: proj.list.map(mapProject), projectTeams: proj.pTeams.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak), reports: reports.map(mapReport), leaves: leaves.map(mapLeave),
    announcements: announcements.filter((a) => !a.team_id || teamIds.has(a.team_id)).map(mapAnnouncement),
    meetings: meetings.map(mapMeeting), reminders: reminders.map(mapReminder),
  };
}

const MAX_REMINDERS = 50;
async function pendingReminders(sb, userId) {
  const { count, error } = await sb.from('reminders').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('fired', false);
  if (error) throw new Error(error.message);
  return count || 0;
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
      ...(t.pause_at && Number(t.pause_at) <= now && { pause_at: null }), // a hold that already passed is stale
    }).eq('id', t.id));
  },

  // Schedule (or clear, with no `at`) an automatic pause, e.g. "pause at 4:45 when the office closes".
  async 'task/hold'({ sb, me, body, now }) {
    const t = await myTask(sb, me, body.id);
    if (t.status === 'done') fail('Task already finished');
    let at = null;
    if (body.at !== undefined && body.at !== null) {
      at = Number(body.at);
      if (!Number.isFinite(at) || at <= now) fail('Pick a time in the future');
      if (at > now + 864e5) fail('Pick a time within the next 24 hours');
    }
    await must(sb.from('tasks').update({ pause_at: at }).eq('id', t.id));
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
    const t = await must(sb.from('tasks').select('*').eq('id', b.task_id).eq('assignee', me.id).maybeSingle());
    if (t && t.status !== 'done') {
      await must(sb.from('tasks').update({
        status: 'in_progress',
        sessions: [...(t.sessions || []), { s: now, e: null }],
        ...(t.pause_at && Number(t.pause_at) <= now && { pause_at: null }),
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
    if (t.status === 'done') return; // already finished: don't re-notify or move done_at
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
    if ((await pendingReminders(sb, me.id)) >= MAX_REMINDERS) fail(`You can have at most ${MAX_REMINDERS} pending reminders`);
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
    // A new password (or a new sign-in email) ends every session the employee has open.
    if (data.password || data.email !== u.email) await revokeSessions(sb, u.id);
  },

  async 'employee/delete'({ sb, body }) {
    const u = await must(sb.from('users').select('id,role').eq('id', requireId(body.id, 'Employee')).maybeSingle());
    if (!u) fail('Employee not found', 404);
    if (u.role === 'admin') fail('Admin accounts cannot be deleted here');
    await revokeSessions(sb, u.id);
    await removeFromArrays(sb, 'teams', 'members', u.id);
    await removeFromArrays(sb, 'meetings', 'attendees', u.id);
    await unlessNoProjects(removeFromArrays(sb, 'projects', 'members', u.id));
    for (const [table, column] of [['tasks', 'assignee'], ['breaks', 'user_id'], ['reports', 'user_id'], ['leaves', 'user_id'], ['reminders', 'user_id'], ['notifs', 'user_id']]) {
      await must(sb.from(table).delete().eq(column, u.id));
    }
    await must(sb.from('users').delete().eq('id', u.id));
  },

  async 'team/create'({ sb, body, now }) {
    const data = check(SCHEMAS.team, body);
    await must(sb.from('teams').insert({
      id: uid(), name: data.name, color: colorOf(body.color, '#8B7BFF'),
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

  // Partial update: name, color and/or members. Newly added members are told.
  async 'team/update'({ sb, body }) {
    const t = await findTeam(sb, body.id);
    const data = check(SCHEMAS.team, { name: body.name ?? t.name });
    const members = Array.isArray(body.members) ? await employeeIds(sb, idList(body.members)) : t.members || [];
    const added = members.filter((m) => !(t.members || []).includes(m));
    await must(sb.from('teams').update({ name: data.name, color: colorOf(body.color, t.color), members }).eq('id', t.id));
    await notify(sb, added, 'team', `You joined ${data.name}`, 'Check your Team tab to see your teammates.');
  },

  async 'team/delete'({ sb, body }) {
    const id = requireId(body.id, 'Team');
    await unlessNoProjects(removeFromArrays(sb, 'projects', 'teams', id));
    await must(sb.from('teams').delete().eq('id', id));
  },

  async 'project/create'({ sb, body, now }) {
    const data = check(SCHEMAS.project, body);
    const [teams, members] = await Promise.all([existingTeamIds(sb, idList(body.teams)), employeeIds(sb, idList(body.members))]);
    const p = {
      id: uid(), name: data.name, description: data.description, color: colorOf(body.color, '#8B7BFF'),
      status: 'active', due: data.due || null, teams, members, created_at: now,
    };
    await must(sb.from('projects').insert(p));
    await notify(sb, await projectPeople(sb, p), 'project', `You joined project ${p.name}`, 'See it in your Projects tab.');
  },

  // Partial update: only the fields present in the body change.
  async 'project/update'({ sb, body }) {
    const p = await findProject(sb, body.id);
    const data = check(SCHEMAS.project, {
      name: body.name ?? p.name, description: body.description ?? p.description, due: body.due ?? p.due ?? '',
    });
    const next = {
      name: data.name, description: data.description, due: data.due || null,
      color: colorOf(body.color, p.color),
      status: oneOf(body.status, PROJECT_STATUS, p.status),
      teams: Array.isArray(body.teams) ? await existingTeamIds(sb, idList(body.teams)) : p.teams || [],
      members: Array.isArray(body.members) ? await employeeIds(sb, idList(body.members)) : p.members || [],
    };
    const before = new Set(await projectPeople(sb, p));
    await must(sb.from('projects').update(next).eq('id', p.id));
    const added = (await projectPeople(sb, { ...p, ...next })).filter((id) => !before.has(id));
    await notify(sb, added, 'project', `You joined project ${next.name}`, 'See it in your Projects tab.');
  },

  // Tasks are kept; they just stop belonging to a project.
  async 'project/delete'({ sb, body }) {
    const id = requireId(body.id, 'Project');
    await must(sb.from('tasks').update({ project_id: null }).eq('project_id', id));
    await must(sb.from('projects').delete().eq('id', id));
  },

  async 'task/create'({ sb, body, now }) {
    const data = check(SCHEMAS.task, body);
    // Any number of teams and/or individual employees (the old single `assignee`/`teamId` still work).
    const teamIds = idList([...idList(body.teamIds), body.teamId]), people = idList([...idList(body.assignees), body.assignee]);
    if (!teamIds.length && !people.length) fail('Choose at least one employee or team');
    const project = body.projectId ? await findProject(sb, body.projectId) : null;
    const teams = teamIds.length ? await must(sb.from('teams').select('id,name,members').in('id', teamIds)) : [];
    if (teams.length !== teamIds.length) fail('Team not found', 404);
    if (project) {
      const bad = teams.find((t) => !(project.teams || []).includes(t.id));
      if (bad) fail(`${bad.name} is not on project ${project.name}`);
      const ok = new Set(await projectPeople(sb, project));
      if (people.some((id) => !ok.has(id))) fail(`Some employees are not on project ${project.name}`);
    }
    // One task per person; someone picked through a team keeps that team on the task.
    const teamOfUser = new Map();
    for (const t of teams) for (const m of t.members || []) if (!teamOfUser.has(m)) teamOfUser.set(m, t.id);
    const targets = await employeeIds(sb, [...new Set([...people, ...teamOfUser.keys()])]);
    if (!targets.length) fail(teams.length && !people.length ? 'Those teams have no members yet' : 'Employee not found', 400);
    const groupId = uid();
    await must(sb.from('tasks').insert(targets.map((assignee) => ({
      id: uid(), group_id: groupId, team_id: (!people.includes(assignee) && teamOfUser.get(assignee)) || null, ...(project && { project_id: project.id }), title: data.title, description: data.description,
      assignee, priority: oneOf(body.priority, PRIORITIES, 'medium'), due: data.due || null, status: 'todo',
      created_at: now, started_at: null, done_at: null, sessions: [],
    }))));
    await notify(sb, targets, 'task', 'New task assigned', `${data.title}${project ? ' · ' + project.name : ''}${teams.length === 1 && !people.length ? ' · team ' + teams[0].name : ''}`);
  },

  // Partial update of one published task. `allInGroup` also applies the text fields, priority
  // and due date to every copy that was assigned together (one per person).
  async 'task/update'({ sb, body, now }) {
    const t = await must(sb.from('tasks').select('*').eq('id', requireId(body.id, 'Task')).maybeSingle());
    if (!t) fail('Task not found', 404);
    const data = check(SCHEMAS.task, { title: body.title ?? t.title, description: body.description ?? t.description, due: body.due ?? t.due ?? '' });
    const shared = { title: data.title, description: data.description, due: data.due || null, priority: oneOf(body.priority, PRIORITIES, t.priority) };
    const patch = { ...shared };
    let assignee = t.assignee;
    if (body.assignee !== undefined && body.assignee !== t.assignee) {
      if ((t.sessions || []).length) fail('This task already has logged time, so it can’t move to someone else');
      [assignee] = await employeeIds(sb, [requireId(body.assignee, 'Employee')]);
      if (!assignee) fail('Employee not found', 404);
      Object.assign(patch, { assignee, team_id: null });
    }
    const projectId = body.projectId === undefined ? t.project_id : body.projectId || null;
    if (projectId && (projectId !== t.project_id || assignee !== t.assignee)) {
      const project = await findProject(sb, projectId);
      if (!(await projectPeople(sb, project)).includes(assignee)) fail(`That employee is not on project ${project.name}`);
    }
    patch.project_id = projectId;
    if (body.status !== undefined && body.status !== t.status) {
      const status = oneOf(body.status, ['todo', 'paused', 'done'], null) || fail('Choose a valid status');
      // Whatever the new status, a running timer stops now.
      patch.sessions = (t.sessions || []).map((s) => (s.e ? s : { ...s, e: Math.max(s.s, now) }));
      patch.pause_at = null;
      if (status === 'done') Object.assign(patch, { status: 'done', done_at: now });
      else Object.assign(patch, { status: patch.sessions.length ? 'paused' : 'todo', done_at: null });
    }
    await must(sb.from('tasks').update(patch).eq('id', t.id));
    let others = [];
    if (body.allInGroup && t.group_id) {
      others = await must(sb.from('tasks').select('id,assignee').eq('group_id', t.group_id).neq('id', t.id));
      if (others.length) await must(sb.from('tasks').update(shared).in('id', others.map((x) => x.id)));
    }
    if (assignee !== t.assignee) {
      await notify(sb, [assignee], 'task', 'New task assigned', data.title);
      await notify(sb, [t.assignee], 'task', 'Task reassigned', `“${t.title}” was moved to someone else.`);
    }
    const told = [...others.map((x) => x.assignee), ...(assignee === t.assignee ? [assignee] : [])];
    await notify(sb, told, 'task', 'Task updated', data.title);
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

  // Edit a leave request, including one already decided: dates, reason and/or status.
  async 'leave/update'({ sb, body, now }) {
    const l = await must(sb.from('leaves').select('*').eq('id', requireId(body.id, 'Leave request')).maybeSingle());
    if (!l) fail('Leave request not found', 404);
    const data = check(SCHEMAS.leave, { from: body.from ?? l.from_date, to: body.to ?? l.to_date, reason: body.reason ?? l.reason });
    if (data.to < data.from) fail('End date is before start date');
    const status = oneOf(body.status, LEAVE_STATUS, l.status);
    await must(sb.from('leaves').update({
      from_date: data.from, to_date: data.to, reason: data.reason, status,
      decided_at: status === 'pending' ? null : status !== l.status ? now : l.decided_at,
    }).eq('id', l.id));
    if (status !== l.status || data.from !== l.from_date || data.to !== l.to_date) {
      await notify(sb, [l.user_id], 'leave', status !== l.status ? `Leave changed to ${status}` : 'Leave dates changed', `${data.from} → ${data.to}`);
    }
  },

  async 'leave/delete'({ sb, body }) {
    await must(sb.from('leaves').delete().eq('id', requireId(body.id, 'Leave request')));
  },

  async 'announce/create'({ sb, body, now }) {
    const data = check(SCHEMAS.announcement, body);
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    await must(sb.from('announcements').insert({ id: uid(), title: data.title, body: data.body, team_id: team?.id || null, created_at: now }));
    const targets = team ? team.members || [] : (await must(sb.from('users').select('id').eq('role', 'employee'))).map((u) => u.id);
    await notify(sb, targets, 'announce', data.title, data.body.slice(0, 100));
  },

  // Edits the text or audience of a published announcement. Nobody is notified again.
  async 'announce/update'({ sb, body }) {
    const a = await must(sb.from('announcements').select('*').eq('id', requireId(body.id, 'Announcement')).maybeSingle());
    if (!a) fail('Announcement not found', 404);
    const data = check(SCHEMAS.announcement, { title: body.title ?? a.title, body: body.body ?? a.body });
    const teamId = body.teamId === undefined ? a.team_id : body.teamId ? (await findTeam(sb, body.teamId)).id : null;
    await must(sb.from('announcements').update({ title: data.title, body: data.body, team_id: teamId }).eq('id', a.id));
  },

  async 'meeting/create'({ sb, body, now }) {
    const data = check(SCHEMAS.meeting, body);
    const at = meetingTime(body.at, now), duration = meetingDuration(body.duration);
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    const attendees = await employeeIds(sb, [...new Set([...idList(body.attendees), ...(team?.members || [])])]);
    if (!attendees.length) fail('Invite at least one person or team');
    await must(sb.from('meetings').insert({
      id: uid(), title: data.title, description: data.description, meet_at: at, duration, link: data.link,
      team_id: team?.id || null, attendees, created_at: now, soon: false,
    }));
    await notify(sb, attendees, 'meeting', 'Meeting scheduled', `${data.title} · ${meetingWhen(at)}`);
  },

  // Partial update. Changing the team adds its members; the attendee list is otherwise as sent.
  // New attendees get an invite, kept ones an update if the time, link or title changed,
  // and removed ones a cancellation.
  async 'meeting/update'({ sb, body, now }) {
    const m = await must(sb.from('meetings').select('*').eq('id', requireId(body.id, 'Meeting')).maybeSingle());
    if (!m) fail('Meeting not found', 404);
    const data = check(SCHEMAS.meeting, { title: body.title ?? m.title, description: body.description ?? m.description ?? '', link: body.link ?? m.link });
    const before = Number(m.meet_at);
    const at = body.at === undefined || Number(body.at) === before ? before : meetingTime(body.at, now);
    const duration = body.duration === undefined ? m.duration : meetingDuration(body.duration);
    const team = body.teamId === undefined ? null : body.teamId ? await findTeam(sb, body.teamId) : null;
    const teamId = body.teamId === undefined ? m.team_id : team?.id || null;
    const picked = Array.isArray(body.attendees) ? idList(body.attendees) : m.attendees || [];
    const attendees = await employeeIds(sb, [...new Set([...picked, ...(team && team.id !== m.team_id ? team.members || [] : [])])]);
    if (!attendees.length) fail('Invite at least one person or team');
    await must(sb.from('meetings').update({
      title: data.title, description: data.description, link: data.link, meet_at: at, duration, team_id: teamId, attendees,
      ...(at !== before && { soon: false }), // a moved meeting gets a fresh "starting soon" alert
    }).eq('id', m.id));
    const old = new Set(m.attendees || []), added = attendees.filter((id) => !old.has(id));
    const kept = attendees.filter((id) => old.has(id)), removed = [...old].filter((id) => !attendees.includes(id));
    const when = meetingWhen(at);
    await notify(sb, added, 'meeting', 'Meeting scheduled', `${data.title} · ${when}`);
    if (at !== before || duration !== m.duration || data.link !== m.link || data.title !== m.title) await notify(sb, kept, 'meeting', 'Meeting updated', `${data.title} · ${when}`);
    await notify(sb, removed, 'meeting', 'Meeting cancelled for you', `${m.title} · ${meetingWhen(before)}`);
  },

  async 'meeting/delete'({ sb, body }) {
    await must(sb.from('meetings').delete().eq('id', requireId(body.id, 'Meeting')));
  },
};

// ---- Dispatcher ------------------------------------------------------------

const GET_ROUTES = new Set(['state']);

async function handle(req, ctx0) {
  try {
    const route = (await ctx0.params).r.join('/');
    // Only reads may use GET, so links and <img> tags cannot trigger actions.
    if (req.method === 'GET' && !GET_ROUTES.has(route)) fail('Method not allowed', 405);
    if (req.method === 'POST' && GET_ROUTES.has(route)) fail('Method not allowed', 405);
    if (req.method !== 'GET' && req.method !== 'POST') fail('Method not allowed', 405);

    const ctx = { req, sb: db(), now: Date.now() };

    // Own-property lookups only: `constructor`, `__proto__` and friends are not routes.
    const own = (map) => (Object.hasOwn(map, route) ? map[route] : null);
    if (own(publicRoutes)) {
      ctx.body = await readBody(req, PUBLIC_BODY_BYTES);
      return await own(publicRoutes)(ctx);
    }

    // Identify the caller before reading the body, so anonymous requests cannot make the server buffer one.
    ctx.me = await userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
    if (!ctx.me) {
      const wait = rateLimit(`anon:${clientIp(req)}`, 60);
      if (wait) return json({ error: `Too many requests. Try again in ${wait}s.` }, 429, { 'Retry-After': String(wait) });
      fail('Not signed in', 401);
    }

    // A signed-in user gets a generous budget (the 8s state poll uses ~8/min); this only stops runaway scripts.
    const wait = rateLimit(`user:${ctx.me.id}`, 240) || (Object.hasOwn(ACTION_LIMITS, route) && rateLimit(`user:${ctx.me.id}:${route}`, ACTION_LIMITS[route]));
    if (wait) return json({ error: `Too many requests. Try again in ${wait}s.` }, 429, { 'Retry-After': String(wait) });

    const isAdminRoute = !own(userRoutes) && !!own(adminRoutes);
    const handler = own(userRoutes) || (ctx.me.role === 'admin' ? own(adminRoutes) : null);
    if (!handler) {
      if (isAdminRoute) await audit(ctx.sb, req, ctx.me.id, 'forbidden', null, route);
      fail(isAdminRoute ? 'Forbidden' : 'Unknown action', isAdminRoute ? 403 : 404);
    }
    ctx.body = await readBody(req, BIG_BODY_ROUTES.has(route) ? MAX_BODY_BYTES : SMALL_BODY_BYTES);
    const res = await handler(ctx);
    // Every admin change and every profile change is recorded (never passwords or photos).
    if (isAdminRoute || route === 'profile/update') {
      const b = ctx.body, label = [b.email, b.name, b.title].find((v) => typeof v === 'string');
      await audit(ctx.sb, req, ctx.me.id, route, idOf(b.id) || (route === 'profile/update' ? ctx.me.id : null),
        [label, typeof b.password === 'string' && b.password ? 'password changed' : null, b.avatar !== undefined ? 'photo changed' : null].filter(Boolean).join(' · ') || null);
    }
    if (res) return res;
    // Hand back the fresh snapshot so the client needn't make a second request to see the change.
    // The action has already succeeded, so a failure here only drops the snapshot.
    const state = await snapshot(ctx.sb, ctx.me.id, Date.now()).catch((e) => { console.error('snapshot failed', e); return null; });
    return json(state ? { ok: true, state } : { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    // Unique violation: two requests raced past the "already exists" check.
    if (e?.code === '23505') return json({ error: 'That already exists' }, 409);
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
