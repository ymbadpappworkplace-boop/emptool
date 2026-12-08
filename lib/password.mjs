// Password hashing with salted scrypt. Shared by the API and the CLI scripts.
//
// Stored format: scrypt$N$r$p$<salt base64>$<hash base64>
// Older accounts may still hold an unsalted SHA-256 hex digest. Those still
// verify, and verifyPassword() reports `needsRehash` so the login route can
// upgrade them transparently.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;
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
    const got = await scrypt(String(password), Buffer.from(salt || '', 'base64'), want.length || KEY_LEN, params);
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
