import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  db, must, uid, pub, mapTask, mapBreak, mapReport, mapLeave, mapTeam, mapProject,
  mapAnnouncement, mapMeeting, mapReminder, mapNotif, mapNote, mapFile,
} from '@/lib/db';
import {
  SESSION_COOKIE, createSession, userFromToken, endSession, revokeSessions, sessionCookie,
  loginBlocked, recordLoginFailure, clearLoginFailures, rateLimit, clientIp,
} from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/password.mjs';
import { SCHEMAS, FIELDS, LIMITS, STAFF_ROLES, validate, firstError, normalize } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const IDLE_MS = 10 * 60 * 1000;
// Seen within this long counts as online (`isOnline` in lib/client.js uses the same window).
const ONLINE_MS = 30_000;
// Bodies are capped while they are read. Only the two routes that carry a photo get room for one;
// sign-in gets the least, because anyone can send it.
const MAX_BODY_BYTES = 600_000;
const SMALL_BODY_BYTES = 64_000;
const PUBLIC_BODY_BYTES = 4_000;
const BIG_BODY_ROUTES = new Set(['profile/update', 'employee/update']);
// A DGM file upload: LIMITS.fileBytes of base64 (4/3 of it) plus the name and type.
const FILE_BODY_BYTES = Math.ceil(LIMITS.fileBytes / 3) * 4 + 4_000;
// Per-user, per-minute budgets for actions that create rows or notify others, on top of the
// general request budget, so one account cannot flood the database or everyone's inbox.
const ACTION_LIMITS = {
  'report/create': 10, 'leave/create': 10, 'reminder/create': 20, 'profile/update': 10, 'task/idle': 6,
  'employee/create': 30, 'employee/update': 30, 'task/create': 30, 'announce/create': 10, 'meeting/create': 20,
  'team/create': 20, 'project/create': 20,
  'task/update': 60, 'meeting/update': 30, 'announce/update': 20, 'leave/update': 30, 'team/update': 30,
  'note/create': 30, 'note/update': 60, 'file/upload': 10, 'file/get': 30,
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

// Keeps only ids that belong to existing staff: employees and DGMs (everyone but admins).
async function employeeIds(sb, ids) {
  if (!ids.length) return [];
  const rows = await must(sb.from('users').select('id').in('id', ids).in('role', STAFF_ROLES));
  return rows.map((u) => u.id);
}

async function countRows(builder) {
  const { count, error } = await builder;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return count || 0;
}

// A task's supervisors: existing employees, at most LIMITS.supervisors.
async function supervisorIds(sb, v) {
  const ids = idList(v);
  if (ids.length > LIMITS.supervisors) fail(`A task can have at most ${LIMITS.supervisors} supervisors`);
  const ok = await employeeIds(sb, ids);
  if (ok.length !== ids.length) fail('Supervisor not found', 404);
  return ok;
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

// A task's sessions with the open one closed at `at`.
const closeAt = (sessions, at) => (sessions || []).map((s) => (!s.e ? { ...s, e: Math.max(s.s, at) } : s));
// The caller's running tasks (normally one). The task handlers read these first, then make all their writes at once:
// every click costs a few round trips instead of a chain of them.
const runningTasks = (sb, userId) => must(sb.from('tasks').select('id,title,sessions').eq('assignee', userId).eq('status', 'in_progress'));
const pauseTasks = (sb, tasks, at) => tasks.map((t) => must(sb.from('tasks').update({ status: 'paused', sessions: closeAt(t.sessions, at) }).eq('id', t.id)));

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
// Any other table added by a later schema.sql (notes, files): missing means empty.
const unlessNoTable = (promise, fallback = []) => promise.catch((e) => {
  if (!NO_TABLE_RE.test(e?.message || '')) throw e;
  return fallback;
});
// Same for a column added by a later schema.sql (such as tasks.supervisors).
const NO_COLUMN_RE = /column \S+ does not exist|could not find the '?\w+'? column/i;
const unlessNoColumn = (promise, fallback = []) => promise.catch((e) => {
  if (!NO_COLUMN_RE.test(e?.message || '')) throw e;
  return fallback;
});

// ---- Schema drift ------------------------------------------------------------
// Columns added by later versions of schema.sql. Until it is re-run, the feature needing the
// column is switched off (its form field is disabled) instead of every save failing.
const NEW_COLUMNS = {
  'tasks.supervisors': { feature: 'Task supervisors' },
  'meetings.description': { feature: 'Meeting descriptions' },
  // Whole tables, probed through their id column.
  'notes.id': { feature: 'Notes' },
  'files.id': { feature: 'Files' },
};
let schemaSeen = null; // { at, missing }: kept for good once nothing is missing, re-checked every 30s until then
async function missingColumns(sb) {
  if (schemaSeen && (!schemaSeen.missing.length || Date.now() - schemaSeen.at < 30e3)) return schemaSeen.missing;
  const missing = (await Promise.all(Object.keys(NEW_COLUMNS).map(async (name) => {
    const [table, column] = name.split('.');
    const { error } = await sb.from(table).select(column).limit(0);
    return error && (NO_COLUMN_RE.test(error.message) || NO_TABLE_RE.test(error.message)) ? name : null;
  }))).filter(Boolean);
  schemaSeen = { at: Date.now(), missing };
  return missing;
}
const hasColumn = async (sb, name) => !(await missingColumns(sb)).includes(name);
const needColumn = (name) => fail(`${NEW_COLUMNS[name].feature} need a database update (${name} is missing): re-run supabase/schema.sql in Supabase.`, 409);
const requireColumn = async (sb, name) => { if (!(await hasColumn(sb, name))) needColumn(name); };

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
  const running = await runningTasks(sb, u.id), t = running[0];
  if (!t) return false;
  await Promise.all([
    ...pauseTasks(sb, running, since),
    must(sb.from('breaks').insert({ id: uid(), user_id: u.id, type: 'idle', task_id: t.id, s: since, e: null })),
    adminIds(sb).then((ids) => notify(sb, ids, 'idle', `${u.name} went idle`, `No activity for ${Math.round((now - since) / 60000)} min while working on “${t.title}”. Timer paused.`)),
    notify(sb, [u.id], 'idle', 'Timer paused — you were idle', 'No activity for 10+ minutes without a break. Resume when you’re back.'),
  ]);
  return true;
}

// The last time a user provably did something, from the audit log (0 if unknown or no audit table).
// login/fail is not theirs (anyone can type their email), so it doesn't count.
const ACTIVITY = ['login/ok', 'logout', 'profile/update'];
async function lastActivity(sb, userId) {
  const row = await must(sb.from('audit').select('at').eq('actor', userId).in('action', ACTIVITY).order('at', { ascending: false }).limit(1).maybeSingle())
    .catch((e) => { if (NO_TABLE_RE.test(e?.message || '')) return null; throw e; });
  return row ? Number(row.at) : 0;
}

// last_seen 0 means signed out (older versions zeroed it on logout) or imported. Such a user can't be
// working, yet a timer or break left open when they signed out ran on forever: they showed as
// "Working" with hours piling up, and the idle sweep never stopped it (it needs a last_seen).
// Close those at the user's last recorded activity (their sign-out), or count nothing if there's no
// record, and restore last_seen from the log so they read "Last seen …", not "Never signed in".
const settledUsers = new Set(); // checked on this server and nothing to fix; skipped until something is left open again
async function settleSignedOut(sb, now) {
  const ids = (await must(sb.from('users').select('id').in('role', STAFF_ROLES).eq('last_seen', 0))).map((u) => u.id);
  if (!ids.length) return;
  const [tasks, breaks] = await Promise.all([
    must(sb.from('tasks').select('id,assignee,sessions').in('assignee', ids).eq('status', 'in_progress')),
    must(sb.from('breaks').select('id,user_id,s').in('user_id', ids).is('e', null)),
  ]);
  const open = (id) => tasks.some((t) => t.assignee === id) || breaks.some((b) => b.user_id === id);
  await Promise.all(ids.filter((id) => open(id) || !settledUsers.has(id)).map(async (id) => {
    const last = Math.min(now, await lastActivity(sb, id));
    const stop = (s) => Math.max(s, last); // never before the session or break began
    await Promise.all([
      ...tasks.filter((t) => t.assignee === id).map((t) => must(sb.from('tasks')
        .update({ status: 'paused', sessions: (t.sessions || []).map((s) => (s.e ? s : { ...s, e: stop(s.s) })) })
        .eq('id', t.id).eq('status', 'in_progress'))),
      ...breaks.filter((b) => b.user_id === id).map((b) => must(sb.from('breaks').update({ e: stop(Number(b.s)) }).eq('id', b.id).is('e', null))),
      // Only while still 0: a sign-in meanwhile has set the real time.
      last && must(sb.from('users').update({ last_seen: Math.min(last, now - ONLINE_MS) }).eq('id', id).eq('last_seen', 0)),
    ]);
    settledUsers.add(id);
  }));
}

// A break (lunch, break, idle) is closed by "I'm back". Someone who went home without signing out
// never presses it, so their break, and "Idle today", kept growing all night. Once they've been gone
// AWAY_MS (longer than any real lunch, even with the laptop asleep), end it when they were last seen.
const AWAY_MS = 3 * 36e5;
async function closeAbandonedBreaks(sb, staleUsers, now) {
  const seen = new Map(staleUsers.filter((u) => Number(u.last_seen) < now - AWAY_MS).map((u) => [u.id, Number(u.last_seen)]));
  if (!seen.size) return;
  const open = await must(sb.from('breaks').select('id,user_id,s').in('user_id', [...seen.keys()]).is('e', null));
  await Promise.all(open.map((b) => must(sb.from('breaks').update({ e: Math.max(Number(b.s), seen.get(b.user_id)) }).eq('id', b.id).is('e', null))));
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
    must(sb.from('users').select('*').in('role', STAFF_ROLES).gt('last_seen', 0).lt('last_seen', now - IDLE_MS)),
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
    settleSignedOut(sb, now),
    closeAbandonedBreaks(sb, users, now),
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

  async logout({ sb, req, now }) {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const me = await userFromToken(token);
    // Deleting the row is what signs out: a copied cookie stops working too.
    await endSession(sb, token);
    if (me) {
      // Signing out ends the working day: the timer and any break stop now, so nobody shows as
      // "Working" (with hours ticking up) after they've left. last_seen keeps the real time, just
      // outside the online window, so they show offline at once as "Last seen", not "Never signed in".
      const running = await runningTasks(sb, me.id);
      await Promise.all([
        ...pauseTasks(sb, running, now),
        closeBreaks(sb, me.id, now),
        must(sb.from('users').update({ last_seen: now - ONLINE_MS }).eq('id', me.id)),
        audit(sb, req, me.id, 'logout', me.id),
      ]);
    }
    const res = json({ ok: true });
    res.cookies.set({ ...sessionCookie(''), maxAge: 0 });
    return res;
  },
};

// ---- Signed-in routes (any role) -------------------------------------------

// The full role-scoped snapshot the client renders from. Returned by `state` and,
// so a click costs one round trip instead of two, by every signed-in action.
// `role` is the session's: the role's queries then start alongside the user row instead of after it
// (and are redone only if the row says the role has changed meanwhile).
const stateFor = (role) => (role === 'admin' ? adminState : role === 'dgm' ? dgmState : employeeState);
async function snapshot(sb, meId, now, role) {
  const [me, notifs, early] = await Promise.all([
    must(sb.from('users').select('*').eq('id', meId).maybeSingle()),
    must(sb.from('notifs').select('*').eq('user_id', meId).order('created_at', { ascending: false }).limit(40)),
    role ? stateFor(role)(sb, { id: meId }, now) : null,
  ]);
  if (!me) fail('Not signed in', 401);
  const data = role && stateFor(role) === stateFor(me.role) ? early : await stateFor(me.role)(sb, me, now);
  return { ...data, me: pub(me), now, notifs: notifs.map(mapNotif) };
}

// The DGM sees every employee's progress, manages tasks, leave, announcements and meetings
// (so gets all of them, leave reasons included), plus their own notes and files.
// History is windowed (breaks 6 weeks, reports 90 days) so the snapshot stays small.
// The builders below get `me` with at least its id; `snapshot` adds me, now and notifs.
const BREAK_DAYS = 42, DGM_REPORT_DAYS = 90;
const recentBreaks = (q, now) => q.or(`s.gte.${now - BREAK_DAYS * 864e5},e.is.null`);
async function dgmState(sb, me, now) {
  const DAY = 864e5;
  const [users, tasks, breaks, reports, leaves, teams, announcements, meetings, reminders, projects, notes, files, missing] = await Promise.all([
    must(sb.from('users').select('*').neq('role', 'admin')),
    must(sb.from('tasks').select('*')),
    must(recentBreaks(sb.from('breaks').select('*'), now)),
    must(sb.from('reports').select('*').gte('created_at', now - DGM_REPORT_DAYS * DAY)),
    must(sb.from('leaves').select('*')),
    must(sb.from('teams').select('*')),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*')),
    must(sb.from('reminders').select('*').eq('user_id', me.id)),
    unlessNoProjects(must(sb.from('projects').select('*'))),
    unlessNoTable(must(sb.from('notes').select('*').eq('user_id', me.id).order('updated_at', { ascending: false }))),
    unlessNoTable(must(sb.from('files').select('id,user_id,name,type,size,created_at').eq('user_id', me.id).order('created_at', { ascending: false }))),
    missingColumns(sb),
  ]);
  return {
    schemaMissing: missing,
    users: users.map(pub), tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak),
    reports: reports.map(mapReport), teams: teams.map(mapTeam), projects: projects.map(mapProject),
    leaves: leaves.map(mapLeave),
    announcements: announcements.map(mapAnnouncement), meetings: meetings.map(mapMeeting), reminders: reminders.map(mapReminder),
    supervising: tasks.filter((t) => (t.supervisors || []).includes(me.id)).map(mapTask),
    notes: notes.map(mapNote), files: files.map(mapFile),
  };
}

async function adminState(sb) {
  const [users, tasks, breaks, reports, leaves, teams, announcements, meetings, projects, missing] = await Promise.all([
    must(sb.from('users').select('*').neq('role', 'admin')),
    must(sb.from('tasks').select('*')),
    must(sb.from('breaks').select('*')),
    must(sb.from('reports').select('*')),
    must(sb.from('leaves').select('*')),
    must(sb.from('teams').select('*')),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*')),
    unlessNoProjects(must(sb.from('projects').select('*'))),
    missingColumns(sb),
  ]);
  return {
    schemaMissing: missing,
    users: users.map(pub), tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak),
    reports: reports.map(mapReport), leaves: leaves.map(mapLeave), teams: teams.map(mapTeam), projects: projects.map(mapProject),
    announcements: announcements.map(mapAnnouncement), meetings: meetings.map(mapMeeting), reminders: [],
  };
}

async function employeeState(sb, me, now) {
  // Teammates depend on the teams query; everything else runs alongside it.
  const teamsQ = must(sb.from('teams').select('*').contains('members', [me.id]));
  const usersQ = teamsQ.then((teams) => {
    const ids = [...new Set(teams.flatMap((t) => t.members || []))];
    return ids.length ? must(sb.from('users').select('*').in('id', ids)) : [];
  });
  const tasksQ = must(sb.from('tasks').select('*').eq('assignee', me.id));
  // Tasks I supervise (read-only), with the people doing them.
  const supQ = hasColumn(sb, 'tasks.supervisors').then((ok) => (ok ? unlessNoColumn(must(sb.from('tasks').select('*').contains('supervisors', [me.id]))) : []));
  const supUsersQ = supQ.then((list) => {
    const ids = [...new Set(list.map((t) => t.assignee))];
    return ids.length ? must(sb.from('users').select('*').in('id', ids)) : [];
  });
  // Projects I'm on directly, through one of my teams, or through a task I do or supervise.
  const projectsQ = Promise.all([teamsQ, tasksQ, supQ]).then(async ([teams, tasks, sup]) => {
    const tIds = teams.map((t) => t.id), pIds = [...new Set([...tasks, ...sup].map((t) => t.project_id).filter(Boolean))];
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
  const [teams, users, tasks, breaks, reports, leaves, announcements, meetings, reminders, proj, supervising, supUsers] = await Promise.all([
    teamsQ, usersQ, tasksQ,
    must(recentBreaks(sb.from('breaks').select('*').eq('user_id', me.id), now)),
    must(sb.from('reports').select('*').eq('user_id', me.id)),
    must(sb.from('leaves').select('*').eq('user_id', me.id)),
    must(sb.from('announcements').select('*')),
    must(sb.from('meetings').select('*').contains('attendees', [me.id])),
    must(sb.from('reminders').select('*').eq('user_id', me.id)),
    projectsSafeQ, supQ, supUsersQ,
  ]);
  const teamIds = new Set(teams.map((t) => t.id));
  const allUsers = [...new Map([...users, ...proj.pUsers, ...supUsers].map((u) => [u.id, u])).values()];
  return {
    teams: teams.map(mapTeam), users: allUsers.map(pub),
    projects: proj.list.map(mapProject), projectTeams: proj.pTeams.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    tasks: tasks.map(mapTask), breaks: breaks.map(mapBreak), reports: reports.map(mapReport), leaves: leaves.map(mapLeave),
    announcements: announcements.filter((a) => !a.team_id || teamIds.has(a.team_id)).map(mapAnnouncement),
    meetings: meetings.map(mapMeeting), reminders: reminders.map(mapReminder), supervising: supervising.map(mapTask),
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
    await Promise.all([must(sb.from('users').update({ last_seen: now }).eq('id', me.id)), sweep(sb, now)]);
    return json(await snapshot(sb, me.id, now, me.role));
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
    const [t, running] = await Promise.all([myTask(sb, me, body.id), runningTasks(sb, me.id)]);
    if (t.status === 'done') fail('Task already finished');
    await Promise.all([
      closeBreaks(sb, me.id, now),
      ...pauseTasks(sb, running.filter((r) => r.id !== t.id), now),
      must(sb.from('tasks').update({
        status: 'in_progress',
        started_at: t.started_at || now,
        sessions: [...closeAt(t.sessions, now), { s: now, e: null }],
        ...(t.pause_at && Number(t.pause_at) <= now && { pause_at: null }), // a hold that already passed is stale
      }).eq('id', t.id)),
    ]);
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
    const running = await runningTasks(sb, me.id);
    if (!running.length) fail('Start a task first');
    await Promise.all([
      ...pauseTasks(sb, running, now),
      must(sb.from('breaks').insert({ id: uid(), user_id: me.id, type: oneOf(body.type, ['lunch', 'break'], 'break'), task_id: running[0].id, s: now, e: null })),
    ]);
  },

  async 'task/idle'({ sb, me, body, now }) {
    const since = Math.min(now, Math.max(Number(body.since) || now, now - 6 * 36e5));
    await applyIdle(sb, me, since, now);
  },

  async 'task/resume'({ sb, me, now }) {
    const b = await must(sb.from('breaks').select('*').eq('user_id', me.id).is('e', null).order('s', { ascending: true }).limit(1).maybeSingle());
    if (!b) fail('You are not on a break');
    const [, t] = await Promise.all([
      must(sb.from('breaks').update({ e: now }).eq('id', b.id)),
      b.task_id ? must(sb.from('tasks').select('id,status,sessions,pause_at').eq('id', b.task_id).eq('assignee', me.id).maybeSingle()) : null,
    ]);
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
    await Promise.all([
      must(sb.from('tasks').update({ sessions: closeAt(t.sessions, now), status: 'done', done_at: now }).eq('id', t.id)),
      closeBreaks(sb, me.id, now),
      adminIds(sb).then((ids) => notify(sb, [...ids, ...(t.supervisors || [])], 'task', `${me.name} finished a task`, t.title)),
    ]);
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
      if (me.role !== 'admin' && me.role !== 'dgm') fail('Only an admin can change your name', 403);
      patch.name = check(SCHEMAS.profile, body).name;
    }
    const avatar = avatarValue(body.avatar);
    if (avatar !== undefined) patch.avatar = avatar;
    if (!Object.keys(patch).length) fail('Nothing to update');
    await must(sb.from('users').update(patch).eq('id', me.id));
  },
};

// ---- DGM-only routes: private notes and files ------------------------------
// Every query is scoped to the DGM's own rows (user_id = me.id).

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const MIME_RE = /^[\w.+-]+\/[\w.+-]+$/;
const myNote = async (sb, me, id) => (await must(sb.from('notes').select('*').eq('id', requireId(id, 'Note')).eq('user_id', me.id).maybeSingle())) || fail('Note not found', 404);

const dgmRoutes = {
  async 'note/create'({ sb, me, body, now }) {
    await requireColumn(sb, 'notes.id');
    const data = check(SCHEMAS.note, body);
    if ((await countRows(sb.from('notes').select('id', { count: 'exact', head: true }).eq('user_id', me.id))) >= LIMITS.notes) fail(`You can keep at most ${LIMITS.notes} notes`);
    await must(sb.from('notes').insert({
      id: uid(), user_id: me.id, title: data.title || '', body: data.body, color: colorOf(body.color, '#8B7BFF'),
      pinned: body.pinned === true, created_at: now, updated_at: now,
    }));
  },

  async 'note/update'({ sb, me, body, now }) {
    await requireColumn(sb, 'notes.id');
    const n = await myNote(sb, me, body.id);
    const patch = { updated_at: now };
    if (body.title !== undefined || body.body !== undefined) {
      const data = check(SCHEMAS.note, { title: body.title ?? n.title, body: body.body ?? n.body });
      patch.title = data.title || '';
      patch.body = data.body;
    }
    if (body.color !== undefined) patch.color = colorOf(body.color, n.color);
    if (body.pinned !== undefined) patch.pinned = body.pinned === true;
    await must(sb.from('notes').update(patch).eq('id', n.id).eq('user_id', me.id));
  },

  async 'note/delete'({ sb, me, body }) {
    await requireColumn(sb, 'notes.id');
    await must(sb.from('notes').delete().eq('id', requireId(body.id, 'Note')).eq('user_id', me.id));
  },

  // Body: { name, type, data } where data is plain base64 (no data: prefix).
  async 'file/upload'({ sb, me, body, now }) {
    await requireColumn(sb, 'files.id');
    const name = check(SCHEMAS.file, { name: typeof body.name === 'string' ? body.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') : '' }).name;
    const data = typeof body.data === 'string' ? body.data : '';
    if (!data || data.length % 4 || !B64_RE.test(data)) fail('That file could not be read');
    const size = (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    if (size > LIMITS.fileBytes) fail(`Files can be at most ${Math.round(LIMITS.fileBytes / 1048576)} MB`);
    const type = typeof body.type === 'string' && body.type.length <= 100 && MIME_RE.test(body.type) ? body.type.toLowerCase() : 'application/octet-stream';
    const mine = await must(sb.from('files').select('size').eq('user_id', me.id));
    if (mine.length >= LIMITS.files) fail(`You can keep at most ${LIMITS.files} files`);
    if (mine.reduce((sum, f) => sum + Number(f.size), 0) + size > LIMITS.fileStorage) fail(`Your files can use at most ${Math.round(LIMITS.fileStorage / 1048576)} MB in total`);
    await must(sb.from('files').insert({ id: uid(), user_id: me.id, name, type, size, data, created_at: now }));
  },

  async 'file/get'({ sb, me, body }) {
    await requireColumn(sb, 'files.id');
    const f = await must(sb.from('files').select('*').eq('id', requireId(body.id, 'File')).eq('user_id', me.id).maybeSingle());
    if (!f) fail('File not found', 404);
    return json({ file: { ...mapFile(f), data: f.data } });
  },

  async 'file/delete'({ sb, me, body }) {
    await requireColumn(sb, 'files.id');
    await must(sb.from('files').delete().eq('id', requireId(body.id, 'File')).eq('user_id', me.id));
  },
};

// ---- Admin-only routes -----------------------------------------------------

// ---- Admin routes (the DGM may use the ones in DGM_POWERS) -----------------

// The one DGM account is created and changed from the command line, like the admin.
const DGM_MANAGED = 'The DGM account is managed with npm run dgm:setup';
// The DGM runs everyone else's tasks, leave, announcements and meetings. People, teams and
// projects stay with the admin, and so do the DGM's own tasks and leave.
const DGM_POWERS = new Set([
  'task/create', 'task/update', 'task/delete', 'leave/decide', 'leave/update', 'leave/delete',
  'announce/create', 'announce/update', 'announce/delete', 'meeting/create', 'meeting/update', 'meeting/delete',
]);
const notMine = (me, userId, what) => { if (me.role === 'dgm' && userId && userId === me.id) fail(`Your own ${what} is handled by the admin`, 403); };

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
    if (u.role === 'dgm') fail(DGM_MANAGED, 403);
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
    if (u.role === 'dgm') fail(DGM_MANAGED, 403);
    await revokeSessions(sb, u.id);
    await removeFromArrays(sb, 'teams', 'members', u.id);
    await removeFromArrays(sb, 'meetings', 'attendees', u.id);
    await unlessNoProjects(removeFromArrays(sb, 'projects', 'members', u.id));
    await unlessNoColumn(removeFromArrays(sb, 'tasks', 'supervisors', u.id));
    for (const [table, column] of [['tasks', 'assignee'], ['breaks', 'user_id'], ['reports', 'user_id'], ['leaves', 'user_id'], ['reminders', 'user_id'], ['notifs', 'user_id']]) {
      await must(sb.from(table).delete().eq(column, u.id));
    }
    for (const table of ['notes', 'files']) await unlessNoTable(must(sb.from(table).delete().eq('user_id', u.id)));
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

  async 'task/create'({ sb, me, body, now }) {
    const data = check(SCHEMAS.task, body);
    // Any number of teams and/or individual employees (the old single `assignee`/`teamId` still work).
    const teamIds = idList([...idList(body.teamIds), body.teamId]), people = idList([...idList(body.assignees), body.assignee]);
    if (!teamIds.length && !people.length) fail('Choose at least one employee or team');
    notMine(me, people.includes(me.id) && me.id, 'tasks');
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
    if (me.role === 'dgm') teamOfUser.delete(me.id); // a DGM assigning to their own team skips their own copy
    const targets = await employeeIds(sb, [...new Set([...people, ...teamOfUser.keys()])]);
    if (!targets.length) fail(teams.length && !people.length ? 'Those teams have no members yet' : 'Employee not found', 400);
    const sup = await supervisorIds(sb, body.supervisors);
    if (sup.length && !(await hasColumn(sb, 'tasks.supervisors'))) needColumn('tasks.supervisors');
    const groupId = uid();
    await must(sb.from('tasks').insert(targets.map((assignee) => ({
      id: uid(), group_id: groupId, team_id: (!people.includes(assignee) && teamOfUser.get(assignee)) || null, ...(project && { project_id: project.id }), title: data.title, description: data.description,
      assignee, priority: oneOf(body.priority, PRIORITIES, 'medium'), due: data.due || null, status: 'todo',
      created_at: now, started_at: null, done_at: null, sessions: [],
      ...(sup.length && { supervisors: sup.filter((id) => id !== assignee) }), // nobody supervises their own copy
    }))));
    const where = `${data.title}${project ? ' · ' + project.name : ''}`;
    await notify(sb, targets, 'task', 'New task assigned', `${where}${teams.length === 1 && !people.length ? ' · team ' + teams[0].name : ''}`);
    await notify(sb, sup.filter((id) => targets.some((a) => a !== id)), 'task', 'You’re supervising a task', `${where} · ${targets.length} ${targets.length === 1 ? 'person' : 'people'}`);
  },

  // Partial update of one published task. `allInGroup` also applies the text fields, priority
  // and due date to every copy that was assigned together (one per person).
  async 'task/update'({ sb, me, body, now }) {
    const t = await must(sb.from('tasks').select('*').eq('id', requireId(body.id, 'Task')).maybeSingle());
    if (!t) fail('Task not found', 404);
    notMine(me, t.assignee, 'tasks');
    notMine(me, body.assignee, 'tasks');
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
    // Supervisors: replaced when sent; the assignee never supervises their own task.
    let sup = body.supervisors === undefined ? null : await supervisorIds(sb, body.supervisors);
    // Without the column, an empty list just means "no change"; real supervisors need the update.
    if (sup && !(await hasColumn(sb, 'tasks.supervisors'))) { if (sup.length) needColumn('tasks.supervisors'); sup = null; }
    if (sup || (assignee !== t.assignee && t.supervisors?.includes(assignee))) patch.supervisors = (sup || t.supervisors).filter((id) => id !== assignee);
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
      others = (await must(sb.from('tasks').select('id,assignee').eq('group_id', t.group_id).neq('id', t.id))).filter((x) => me.role !== 'dgm' || x.assignee !== me.id); // the DGM's own copy stays the admin's
      if (others.length) await must(sb.from('tasks').update({ ...shared, ...(sup && { supervisors: sup }) }).in('id', others.map((x) => x.id)));
      // Someone doing a copy of the task doesn't supervise their own copy.
      if (sup) for (const o of others.filter((x) => sup.includes(x.assignee))) await must(sb.from('tasks').update({ supervisors: sup.filter((id) => id !== o.assignee) }).eq('id', o.id));
    }
    if (sup) {
      const before = t.supervisors || [];
      await notify(sb, sup.filter((id) => id !== assignee && !before.includes(id)), 'task', 'You’re supervising a task', data.title);
      await notify(sb, before.filter((id) => !sup.includes(id)), 'task', 'No longer supervising', data.title);
    }
    if (assignee !== t.assignee) {
      await notify(sb, [assignee], 'task', 'New task assigned', data.title);
      await notify(sb, [t.assignee], 'task', 'Task reassigned', `“${t.title}” was moved to someone else.`);
    }
    const told = [...others.map((x) => x.assignee), ...(assignee === t.assignee ? [assignee] : [])];
    await notify(sb, told, 'task', 'Task updated', data.title);
  },

  async 'task/delete'({ sb, me, body }) {
    const id = requireId(body.id, 'Task');
    if (me.role === 'dgm') notMine(me, (await must(sb.from('tasks').select('assignee').eq('id', id).maybeSingle()))?.assignee, 'tasks');
    await must(sb.from('tasks').delete().eq('id', id));
  },

  async 'leave/decide'({ sb, me, body, now }) {
    const l = await must(sb.from('leaves').select('*').eq('id', requireId(body.id, 'Leave request')).maybeSingle());
    if (!l) fail('Leave request not found', 404);
    notMine(me, l.user_id, 'leave');
    const status = body.status === 'approved' ? 'approved' : 'rejected';
    await must(sb.from('leaves').update({ status, decided_at: now }).eq('id', l.id));
    await notify(sb, [l.user_id], 'leave', `Leave ${status}`, `${l.from_date} → ${l.to_date}`);
  },

  // Edit a leave request, including one already decided: dates, reason and/or status.
  async 'leave/update'({ sb, me, body, now }) {
    const l = await must(sb.from('leaves').select('*').eq('id', requireId(body.id, 'Leave request')).maybeSingle());
    if (!l) fail('Leave request not found', 404);
    notMine(me, l.user_id, 'leave');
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

  async 'leave/delete'({ sb, me, body }) {
    const id = requireId(body.id, 'Leave request');
    if (me.role === 'dgm') notMine(me, (await must(sb.from('leaves').select('user_id').eq('id', id).maybeSingle()))?.user_id, 'leave');
    await must(sb.from('leaves').delete().eq('id', id));
  },

  async 'announce/create'({ sb, me, body, now }) {
    const data = check(SCHEMAS.announcement, body);
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    await must(sb.from('announcements').insert({ id: uid(), title: data.title, body: data.body, team_id: team?.id || null, created_at: now }));
    const targets = team ? team.members || [] : (await must(sb.from('users').select('id').in('role', STAFF_ROLES))).map((u) => u.id);
    await notify(sb, targets.filter((id) => id !== me.id), 'announce', data.title, data.body.slice(0, 100));
  },

  async 'announce/delete'({ sb, body }) {
    await must(sb.from('announcements').delete().eq('id', requireId(body.id, 'Announcement')));
  },

  // Edits the text or audience of a published announcement. Nobody is notified again.
  async 'announce/update'({ sb, body }) {
    const a = await must(sb.from('announcements').select('*').eq('id', requireId(body.id, 'Announcement')).maybeSingle());
    if (!a) fail('Announcement not found', 404);
    const data = check(SCHEMAS.announcement, { title: body.title ?? a.title, body: body.body ?? a.body });
    const teamId = body.teamId === undefined ? a.team_id : body.teamId ? (await findTeam(sb, body.teamId)).id : null;
    await must(sb.from('announcements').update({ title: data.title, body: data.body, team_id: teamId }).eq('id', a.id));
  },

  async 'meeting/create'({ sb, me, body, now }) {
    const data = check(SCHEMAS.meeting, body);
    const at = meetingTime(body.at, now), duration = meetingDuration(body.duration);
    const team = body.teamId ? await findTeam(sb, body.teamId) : null;
    const attendees = await employeeIds(sb, [...new Set([...idList(body.attendees), ...(team?.members || [])])]);
    if (!attendees.length) fail('Invite at least one person or team');
    const desc = await hasColumn(sb, 'meetings.description');
    if (!desc && data.description) needColumn('meetings.description');
    await must(sb.from('meetings').insert({
      id: uid(), title: data.title, ...(desc && { description: data.description }), meet_at: at, duration, link: data.link,
      team_id: team?.id || null, attendees, created_at: now, soon: false,
    }));
    await notify(sb, attendees.filter((id) => id !== me.id), 'meeting', 'Meeting scheduled', `${data.title} · ${meetingWhen(at)}`);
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
    const desc = await hasColumn(sb, 'meetings.description');
    if (!desc && data.description) needColumn('meetings.description');
    await must(sb.from('meetings').update({
      title: data.title, ...(desc && { description: data.description }), link: data.link, meet_at: at, duration, team_id: teamId, attendees,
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
    const restricted = isAdminRoute || (!own(userRoutes) && !!own(dgmRoutes));
    const role = ctx.me.role;
    const handler = own(userRoutes) || (role === 'admin' && own(adminRoutes))
      || (role === 'dgm' && (own(dgmRoutes) || (DGM_POWERS.has(route) && own(adminRoutes)))) || null;
    if (!handler) {
      if (restricted) await audit(ctx.sb, req, ctx.me.id, 'forbidden', null, route);
      fail(restricted ? 'Forbidden' : 'Unknown action', restricted ? 403 : 404);
    }
    ctx.body = await readBody(req, route === 'file/upload' ? FILE_BODY_BYTES : BIG_BODY_ROUTES.has(route) ? MAX_BODY_BYTES : SMALL_BODY_BYTES);
    const res = await handler(ctx);
    // Every admin change (the DGM's included) and every profile change is recorded (never passwords or photos).
    // audit() never throws, so it is written alongside the snapshot below.
    let logged = null;
    if (isAdminRoute || route === 'profile/update') {
      const b = ctx.body, label = [b.email, b.name, b.title].find((v) => typeof v === 'string');
      logged = audit(ctx.sb, req, ctx.me.id, route, idOf(b.id) || (route === 'profile/update' ? ctx.me.id : null),
        [label, typeof b.password === 'string' && b.password ? 'password changed' : null, b.avatar !== undefined ? 'photo changed' : null].filter(Boolean).join(' · ') || null);
    }
    if (res) { await logged; return res; }
    // Hand back the fresh snapshot so the client needn't make a second request to see the change.
    // The action has already succeeded, so a failure here only drops the snapshot.
    const [state] = await Promise.all([snapshot(ctx.sb, ctx.me.id, Date.now(), ctx.me.role).catch((e) => { console.error('snapshot failed', e); return null; }), logged]);
    return json(state ? { ok: true, state } : { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    // Unique violation: two requests raced past the "already exists" check.
    if (e?.code === '23505') return json({ error: 'That already exists' }, 409);
    // The users.role check predates the DGM role until schema.sql is re-run.
    if (e?.code === '23514' && /users_role_check/.test(e?.message || '')) return json({ error: 'The DGM role needs a database update: re-run supabase/schema.sql in Supabase, then try again.' }, 409);
    console.error(e);
    const msg = e?.message || '';
    if (/Could not find the '\w+' column|column \w+\.\w+ does not exist|schema cache/i.test(msg)) {
      schemaSeen = null; // look again on the next request, so the affected fields switch off
      const m = msg.match(/column (\w+\.\w+) does not exist/i), m2 = msg.match(/Could not find the '(\w+)' column of '(\w+)'/i);
      const col = m ? m[1] : m2 ? `${m2[2]}.${m2[1]}` : null;
      return json({ error: `The database is missing ${col ? 'the column ' + col : 'a recent change'}. Re-run supabase/schema.sql in the Supabase project this app uses, then try again.` }, 500);
    }
    // Details go to the server log; the browser only sees them in development.
    const detail = process.env.NODE_ENV === 'production' ? '' : ` (${msg})`;
    return json({ error: `Something went wrong on the server.${detail}` }, 500);
  }
}

export { handle as GET, handle as POST };
