// Session cookies and login throttling (server only).
import crypto from 'crypto';
import { db, must } from '@/lib/db';

export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_S = 7 * 24 * 60 * 60;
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

// The signature covers the stored password hash, so changing a password
// signs out every existing session for that user.
const sign = (id, exp, passwordHash) =>
  crypto.createHmac('sha256', secret()).update(`${id}.${exp}.${passwordHash}`).digest('base64url');

export function makeToken(user) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_S;
  return `${user.id}.${exp}.${sign(user.id, exp, user.password)}`;
}

export async function userFromToken(token) {
  if (typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length < 3) return null;
  const sig = parts.pop();
  const exp = Number(parts.pop());
  const id = parts.join('.');
  if (!id || !Number.isFinite(exp) || exp * 1000 < Date.now()) return null;

  const user = await must(db().from('users').select('*').eq('id', id).maybeSingle());
  if (!user) return null;
  const want = Buffer.from(sign(id, exp, user.password));
  const got = Buffer.from(sig);
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? user : null;
}

export const sessionCookie = (value) => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: SESSION_TTL_S,
});

// ---- Login throttling ------------------------------------------------------
// In-memory and per server instance: it slows down password guessing but is not
// a global limit. Put a shared store (e.g. Redis) behind this if you scale out.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const failures = new Map();

export function loginBlocked(key) {
  const entry = failures.get(key);
  if (!entry) return 0;
  if (Date.now() - entry.first > WINDOW_MS) {
    failures.delete(key);
    return 0;
  }
  return entry.count >= MAX_FAILURES ? Math.ceil((entry.first + WINDOW_MS - Date.now()) / 60000) : 0;
}

export function recordLoginFailure(key) {
  const now = Date.now();
  const entry = failures.get(key);
  if (!entry || now - entry.first > WINDOW_MS) failures.set(key, { first: now, count: 1 });
  else entry.count += 1;
  if (failures.size > 10_000) failures.delete(failures.keys().next().value);
}

export const clearLoginFailures = (key) => failures.delete(key);
