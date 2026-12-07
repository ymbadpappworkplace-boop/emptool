import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

// Never returns secret values — only whether they are configured and what kind
// of Supabase key is in use.
function keyKind(key) {
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      return payload.role || 'jwt';
    } catch { return 'jwt'; }
  }
  return 'unknown';
}

export async function GET() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY;
  const out = {
    env: {
      SUPABASE_URL: !!url,
      SUPABASE_SERVICE_ROLE_KEY: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_SECRET_KEY: !!process.env.SUPABASE_SECRET_KEY,
      AUTH_SECRET: !!process.env.AUTH_SECRET,
      urlLooksValid: /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url || ''),
      keyKind: keyKind(key),
    },
    database: null,
  };
  try {
    const sb = db();
    const { data, error } = await sb.from('users').select('id,role').limit(5);
    if (error) out.database = { ok: false, error: error.message, code: error.code };
    else out.database = { ok: true, users: data.length, hasAdmin: data.some((u) => u.role === 'admin') };
  } catch (e) {
    out.database = { ok: false, error: e.message };
  }
  return NextResponse.json(out, { status: out.database?.ok ? 200 : 500 });
}
