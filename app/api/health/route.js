import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { supabaseCredentials, keyKind, SUPABASE_URL_RE } from '@/lib/env.mjs';

export const dynamic = 'force-dynamic';

// Public callers only learn whether the app is up. Configuration details are
// shown in development, or in production when the request carries the
// `x-health-token` header matching HEALTH_TOKEN. Secret values are never returned.
function canSeeDetails(req) {
  if (process.env.NODE_ENV !== 'production') return true;
  const expected = process.env.HEALTH_TOKEN;
  const given = req.headers.get('x-health-token') || '';
  if (!expected || given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function GET(req) {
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
  if (!canSeeDetails(req)) return NextResponse.json({ ok: database.ok }, { status });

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
  }, { status });
}
