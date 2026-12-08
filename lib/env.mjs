// Environment helpers shared by the server and the CLI scripts.
// Never log or return the values these read — only whether they are set.

export function supabaseCredentials(env = process.env) {
  return {
    url: env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '',
    key: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_KEY || '',
  };
}

export const SUPABASE_URL_RE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i;

// Identifies which kind of Supabase key is configured without exposing it.
export function keyKind(key) {
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role || 'jwt';
    } catch {
      return 'jwt';
    }
  }
  return 'unknown';
}
