import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { rateLimit, clientIp } from '@/lib/auth';
import { supabaseCredentials, keyKind, SUPABASE_URL_RE } from '@/lib/env.mjs';

export const dynamic = 'force-dynamic';

// Public callers only learn whether the app is up. Configuration details are
// shown in development, or in production when the request carries the
// `x-health-token` header matching HEALTH_TOKEN. Secret values are never returned.
function canSeeDetails(req) {
  if (process.env.NODE_ENV !== 'production') return true;
  const expected = process.env.HEALTH_TOKEN;
  if (!expected || expected.length < 16) return false;
  // Compare digests, so neither the length nor the content of the token leaks through timing.
  const hash = (v) => crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(hash(req.headers.get('x-health-token') || ''), hash(expected));
}

export async function GET(req) {
  // Each check queries the database, so anonymous callers get a small budget.
  const wait = rateLimit(`health:${clientIp(req)}`, 30);
  if (wait) return NextResponse.json({ ok: false, error: 'Too many requests' }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(wait) } });
  let database;
  try {
    const { data, error } = await db().from('users').select('id,role').limit(5);
    database = error
      ? { ok: false, error: error.message, code: error.code }
      : { ok: true, hasAdmin: data.some((u) => u.role === 'admin') };
  } catch (e) {
    database = { ok: false, error: e.message };
  }

  const status = database.ok ? 200 : 500;
  const noStore = { 'Cache-Control': 'no-store' };
  if (!canSeeDetails(req)) return NextResponse.json({ ok: database.ok }, { status, headers: noStore });

  const { url, key } = supabaseCredentials();
  return NextResponse.json({
    ok: database.ok,
    env: {
      SUPABASE_URL: !!url,
      SUPABASE_SERVICE_ROLE_KEY: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_SECRET_KEY: !!process.env.SUPABASE_SECRET_KEY,
      AUTH_SECRET: (process.env.AUTH_SECRET || '').length >= 32,
      urlLooksValid: SUPABASE_URL_RE.test(url),
      keyKind: keyKind(key),
    },
    database,
  }, { status, headers: noStore });
}
