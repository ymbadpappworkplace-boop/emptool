// Session cookies and login throttling (server only).
import crypto from 'crypto';
import { db, must } from '@/lib/db';

// In production the cookie uses the `__Host-` prefix: browsers then only accept it when it is
// Secure, has Path=/ and no Domain, so a sibling subdomain cannot plant or overwrite a session.
export const SESSION_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-sid' : 'sid';
export const SESSION_TTL_S = 7 * 24 * 60 * 60;
const MAX_SESSIONS = 10; // per user; signing in on an 11th device ends the oldest session
const DEV_SECRET = 'futuregen-dev-secret-change-me';

function secret() {
  const s = process.env.AUTH_SECRET;
  if (s && s.length >= 32 && s !== DEV_SECRET) return s;
  if (process.env.NODE_ENV === 'production') {
    // A guessable secret would let anyone forge a session for any user.
    throw new Error('AUTH_SECRET must be set to a random string of at least 32 characters.');
  }
  return s || DEV_SECRET;
}

// ---- Sessions --------------------------------------------------------------
// Server-side and revocable. The cookie holds 256 random bits; the `sessions` table stores only
// an HMAC of it keyed with AUTH_SECRET, so a leaked table (or backup) cannot be replayed as
// cookies, and a leaked AUTH_SECRET alone cannot mint a session. Logout deletes the row, and a
// password change or account deletion deletes all of the user's rows.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const sessionId = (token) => crypto.createHmac('sha256', secret()).update(token).digest('hex');

// Fallback while the `sessions` table is missing (schema.sql not re-run yet): a signed,
// stateless cookie `s.<userId>.<expiry>.<hmac>`. The HMAC covers the user's password hash, email
// and role, so changing any of them (or deleting the user) still signs that person out. Logout
// only clears the cookie, though, so re-run schema.sql to get fully revocable sessions; once the
// table exists new sign-ins use it automatically.
const STATELESS_RE = /^s\.([A-Za-z0-9_-]{1,64})\.(\d{13})\.([A-Za-z0-9_-]{43})$/;
const noTable = (e) => e?.code === 'PGRST205' || e?.code === '42P01' || /could not find the table|relation .* does not exist/i.test(e?.message || '');
let warned = false;
function tableMissing(e) {
  if (!noTable(e)) throw e;
  if (!warned) { warned = true; console.warn('[auth] The sessions table is missing, so sign-in uses signed cookies that logout cannot revoke. Re-run supabase/schema.sql in the Supabase SQL Editor.'); }
}
const statelessSig = (u, exp) => crypto.createHmac('sha256', secret()).update(['stateless', u.id, exp, u.password, u.email, u.role].join('\n')).digest('base64url');

export async function createSession(sb, userId, now = Date.now()) {
  const token = crypto.randomBytes(32).toString('base64url');
  try {
    await must(sb.from('sessions').insert({ id: sessionId(token), user_id: userId, created_at: now, expires_at: now + SESSION_TTL_S * 1000 }));
  } catch (e) {
    tableMissing(e);
    const u = await must(sb.from('users').select('id,password,email,role').eq('id', userId).single());
    const exp = now + SESSION_TTL_S * 1000;
    return `s.${u.id}.${exp}.${statelessSig(u, exp)}`;
  }
  const extra = await must(sb.from('sessions').select('id').eq('user_id', userId).order('created_at', { ascending: false }).range(MAX_SESSIONS, MAX_SESSIONS + 100));
  if (extra.length) await must(sb.from('sessions').delete().in('id', extra.map((s) => s.id)));
  return token;
}

// The signed-in user (id, name, email, role only: never the password hash), or null.
export async function userFromToken(token) {
  if (typeof token !== 'string') return null;
  if (TOKEN_RE.test(token)) {
    const row = await must(db().from('sessions').select('expires_at, user:users(id,name,email,role)').eq('id', sessionId(token)).maybeSingle()).catch((e) => tableMissing(e));
    return row && row.user && Number(row.expires_at) > Date.now() ? row.user : null;
  }
  const m = STATELESS_RE.exec(token);
  const exp = m && Number(m[2]);
  if (!m || exp <= Date.now() || exp > Date.now() + SESSION_TTL_S * 1000) return null;
  const u = await must(db().from('users').select('id,name,email,role,password').eq('id', m[1]).maybeSingle());
  if (!u) return null;
  const a = Buffer.from(m[3]), b = Buffer.from(statelessSig(u, exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? { id: u.id, name: u.name, email: u.email, role: u.role } : null;
}

export async function endSession(sb, token) {
  if (typeof token === 'string' && TOKEN_RE.test(token)) await must(sb.from('sessions').delete().eq('id', sessionId(token))).catch(tableMissing);
}

// Signs a user out everywhere (password change, account removal).
export const revokeSessions = (sb, userId) => must(sb.from('sessions').delete().eq('user_id', userId)).catch(tableMissing);

// Strict: the cookie is never sent on cross-site requests, not even top-level navigations.
// Pages load their data with same-origin fetches, so following a link into the app still works.
export const sessionCookie = (value) => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: SESSION_TTL_S,
});

// ---- Throttling ------------------------------------------------------------
// In-memory and per server instance: it slows down guessing and abuse but is not a
// global limit. Put a shared store (e.g. Redis) behind this if you scale out.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;        // per IP + email
const MAX_FAILURES_EMAIL = 20; // per email from any IP: rotating IPs or a spoofed
                               // X-Forwarded-For header cannot buy unlimited guesses
const failures = new Map();

// Pass the IP+email key first and the email-only key second.
export function loginBlocked(...keys) {
  let wait = 0;
  keys.forEach((key, i) => {
    const entry = failures.get(key);
    if (!entry) return;
    if (Date.now() - entry.first > WINDOW_MS) return void failures.delete(key);
    if (entry.count >= (i === 0 ? MAX_FAILURES : MAX_FAILURES_EMAIL)) wait = Math.max(wait, Math.ceil((entry.first + WINDOW_MS - Date.now()) / 60000));
  });
  return wait;
}

// Returns true when this failure just locked the email key (the last one passed), so the
// caller can raise an alert once per lockout rather than on every attempt.
export function recordLoginFailure(...keys) {
  const now = Date.now();
  let locked = false;
  keys.forEach((key, i) => {
    let entry = failures.get(key);
    if (!entry || now - entry.first > WINDOW_MS) failures.set(key, (entry = { first: now, count: 0 }));
    entry.count += 1;
    if (i === keys.length - 1 && entry.count === MAX_FAILURES_EMAIL) locked = true;
  });
  while (failures.size > 10_000) failures.delete(failures.keys().next().value);
  return locked;
}

export const clearLoginFailures = (...keys) => keys.forEach((k) => failures.delete(k));

// Fixed-window request limiter: returns the seconds to wait once `key` has made more
// than `max` requests in `windowMs`, otherwise 0.
const buckets = new Map();
export function rateLimit(key, max, windowMs = 60_000) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now >= b.reset) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
    if (buckets.size > 20_000) for (const [k, v] of buckets) if (now >= v.reset) buckets.delete(k);
  }
  b.count += 1;
  return b.count > max ? Math.ceil((b.reset - now) / 1000) : 0;
}

// Best-effort client address for throttling and the audit log. Hosts such as Vercel set
// x-real-ip / x-forwarded-for themselves; without such a proxy they can be forged, which is
// why login is also throttled per email and in total.
export function clientIp(req) {
  const fwd = req.headers.get('x-forwarded-for');
  return (req.headers.get('x-real-ip') || (fwd && fwd.split(',')[0]) || 'local').trim().slice(0, 64);
}
