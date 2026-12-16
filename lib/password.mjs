// Password hashing with salted scrypt. Shared by the API and the CLI scripts.
//
// Stored format: scrypt$N$r$p$<salt base64>$<hash base64>
// Older accounts may still hold an unsalted SHA-256 hex digest. Those still
// verify, and verifyPassword() reports `needsRehash` so the login route can
// upgrade them transparently.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
// OWASP's scrypt option "N=2^14, r=8, p=5": the same work as N=2^17 with only 16 MB of memory
// per hash, which suits serverless hosts. Older hashes (p=1) are upgraded on the next login.
const PARAMS = { N: 16384, r: 8, p: 5 };
const KEY_LEN = 64;
// Bounds for parameters read back from the database, so a tampered row cannot make
// a login burn unbounded CPU or memory.
const sane = ({ N, r, p }) => Number.isInteger(N) && N >= 1024 && N <= 2 ** 17 && (N & (N - 1)) === 0
  && Number.isInteger(r) && r >= 1 && r <= 16 && Number.isInteger(p) && p >= 1 && p <= 16;
const MAXMEM = 256 * 1024 * 1024;
const LEGACY_SHA256 = /^[a-f0-9]{64}$/i;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, KEY_LEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

function safeEqual(a, b) {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return { ok: false, needsRehash: false };

  if (stored.startsWith('scrypt$')) {
    const [, N, r, p, salt, expected] = stored.split('$');
    const want = Buffer.from(expected || '', 'base64');
    const params = { N: Number(N), r: Number(r), p: Number(p) };
    if (!sane(params) || want.length < 32 || want.length > 128) return { ok: false, needsRehash: false };
    const got = await scrypt(String(password), Buffer.from(salt || '', 'base64'), want.length, { ...params, maxmem: MAXMEM });
    const stale = params.N !== PARAMS.N || params.r !== PARAMS.r || params.p !== PARAMS.p;
    const ok = safeEqual(got, want);
    return { ok, needsRehash: ok && stale };
  }

  if (LEGACY_SHA256.test(stored)) {
    const got = crypto.createHash('sha256').update(String(password)).digest();
    const ok = safeEqual(got, Buffer.from(stored, 'hex'));
    return { ok, needsRehash: ok };
  }

  return { ok: false, needsRehash: false };
}

// Accepts either a scrypt string or a legacy SHA-256 hex digest (for ADMIN_PASSWORD_HASH).
export const isPasswordHash = (v) => typeof v === 'string' && (v.startsWith('scrypt$') || LEGACY_SHA256.test(v));
