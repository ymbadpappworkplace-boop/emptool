// Change the admin password without putting it in code.
//   npm run admin:password
//   npm run admin:password -- --email admin@example.com
// Non-interactive: set ADMIN_PASSWORD (or ADMIN_PASSWORD_HASH) in .env.local.
import crypto from 'crypto';
import { stdin, stdout } from 'node:process';
import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const hash = (p) => crypto.createHash('sha256').update(p).digest('hex');

function askHidden(prompt) {
  return new Promise((resolve) => {
    stdout.write(prompt);
    stdin.resume();
    stdin.setRawMode?.(true);
    stdin.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      stdin.setRawMode?.(false);
      stdin.pause();
      stdin.off('data', onData);
    };
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        cleanup(); stdout.write('\n'); resolve(value.trim());
      } else if (ch === '\u0003') {
        cleanup(); stdout.write('\n'); process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        value = value.slice(0, -1);
      } else if (ch >= ' ') {
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const run = async () => {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    console.error('Missing Supabase credentials. Run npm run db:setup first.');
    process.exit(1);
  }

  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = (arg('--email') || process.env.ADMIN_EMAIL || '').trim().toLowerCase();

  let q = sb.from('users').select('id,email,role').eq('role', 'admin');
  if (email) q = q.eq('email', email);
  const { data, error } = await q.order('created_at', { ascending: true }).limit(1);
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (!data.length) {
    console.error('No admin user found. Run npm run db:setup first.');
    process.exit(1);
  }

  const admin = data[0];
  let password = process.env.ADMIN_PASSWORD || '';
  let passwordHash = process.env.ADMIN_PASSWORD_HASH || '';

  if (!passwordHash) {
    if (!password) {
      password = await askHidden(`New password for ${admin.email} (hidden): `);
      const confirm = await askHidden('Confirm new password: ');
      if (password !== confirm) {
        console.error('\nPasswords do not match.');
        process.exit(1);
      }
    }
    if (password.length < 8) {
      console.error('\nUse at least 8 characters.');
      process.exit(1);
    }
    passwordHash = hash(password);
  } else if (!/^[a-f0-9]{64}$/i.test(passwordHash)) {
    console.error('ADMIN_PASSWORD_HASH must be a 64-character SHA-256 hex string.');
    process.exit(1);
  }

  const { error: updateError } = await sb.from('users').update({ password: passwordHash }).eq('id', admin.id);
  if (updateError) {
    console.error(`Could not update the password: ${updateError.message}`);
    process.exit(1);
  }
  console.log(`Password updated for ${admin.email}`);
};

run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
