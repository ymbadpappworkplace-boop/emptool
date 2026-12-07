// Interactive one-time Supabase connection helper.
//   npm run db:setup
// or non-interactive:
//   npm run db:setup -- --url https://xxx.supabase.co --key sb_secret_xxx
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { createClient } from '@supabase/supabase-js';

const envFile = path.join(process.cwd(), '.env.local');
const hash = (p) => crypto.createHash('sha256').update(p).digest('hex');

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

function keyKind(key) {
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role || 'jwt';
    } catch { return 'jwt'; }
  }
  return 'unknown';
}

function readEnv() {
  const out = {};
  if (!fs.existsSync(envFile)) return out;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function writeEnv(values) {
  let lines = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(values)) {
    const i = lines.findIndex((l) => l.trim().startsWith(k + '='));
    if (i >= 0) lines[i] = `${k}=${v}`;
    else lines.push(`${k}=${v}`);
  }
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  fs.writeFileSync(envFile, lines.join('\n') + '\n');
}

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
  const existing = readEnv();
  let url = arg('--url') || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || existing.SUPABASE_URL || existing.NEXT_PUBLIC_SUPABASE_URL || '';
  let key = arg('--key') || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || existing.SUPABASE_SERVICE_ROLE_KEY || existing.SUPABASE_SECRET_KEY || '';
  let authSecret = existing.AUTH_SECRET || process.env.AUTH_SECRET || '';

  if (!url || !key) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    if (!url) {
      url = (await rl.question('Supabase project URL (https://xxxx.supabase.co): ')).trim();
    }
    rl.close();
    if (!key) {
      key = await askHidden('Service role key (input hidden): ');
    }
  }

  url = url.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
    console.error('\nThat does not look like a Supabase project URL. Expected https://xxxx.supabase.co (no /rest/v1).');
    process.exit(1);
  }

  const kind = keyKind(key);
  if (kind === 'publishable' || kind === 'anon') {
    console.error('\nThat is the anon/publishable key. The app needs the service_role key (Project Settings → API → service_role).');
    process.exit(1);
  }
  if (!['service_role', 'secret', 'unknown'].includes(kind)) {
    console.error(`\nUnrecognised Supabase key type: ${kind}`);
    process.exit(1);
  }

  if (!authSecret) authSecret = crypto.randomBytes(32).toString('hex');
  writeEnv({
    SUPABASE_URL: url,
    SUPABASE_SERVICE_ROLE_KEY: key,
    AUTH_SECRET: authSecret,
  });
  console.log('\nSaved .env.local');

  console.log('Checking the database…');
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.from('users').select('id,role,email').limit(5);

  if (error) {
    const msg = error.message || '';
    if (error.code === '42501' || /permission denied for table/i.test(msg)) {
      console.error('\nThe tables exist, but the service_role has no permissions on them.');
      console.error('Open Supabase → SQL Editor → New query, run this, then run `npm run db:setup` again:\n');
      console.error('grant usage on schema public to service_role;');
      console.error('grant select, insert, update, delete on all tables in schema public to service_role;');
      console.error('grant usage, select on all sequences in schema public to service_role;');
      console.error('alter default privileges in schema public grant select, insert, update, delete on tables to service_role;');
      console.error('alter default privileges in schema public grant usage, select on sequences to service_role;');
    } else if (/could not find the table|schema cache|does not exist/i.test(msg)) {
      console.error('\nThe tables are missing. Open Supabase → SQL Editor → New query,');
      console.error('paste the contents of supabase/schema.sql, and click Run. Then run this again.');
    } else if (/invalid api key|jwt|unauthorized/i.test(msg)) {
      console.error(`\nSupabase rejected the key: ${msg}`);
      console.error('Double-check that you copied the secret key (sb_secret_...) or the legacy service_role key.');
    } else {
      console.error(`\nCould not reach the database: ${msg}`);
    }
    process.exit(1);
  }

  const existingAdmin = data.find((u) => u.role === 'admin');
  if (!existingAdmin) {
    let adminEmail = (process.env.ADMIN_EMAIL || existing.ADMIN_EMAIL || '').trim();
    let adminPassword = process.env.ADMIN_PASSWORD || existing.ADMIN_PASSWORD || '';
    let adminPasswordHash = process.env.ADMIN_PASSWORD_HASH || existing.ADMIN_PASSWORD_HASH || '';

    if (!adminEmail) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      adminEmail = (await rl.question('Admin email [admin@futuregen.com]: ')).trim() || 'admin@futuregen.com';
      rl.close();
    }

    if (!adminPasswordHash) {
      if (!adminPassword) {
        adminPassword = await askHidden('Admin password (hidden): ');
        const confirm = await askHidden('Confirm admin password: ');
        if (adminPassword !== confirm) {
          console.error('\nPasswords do not match.');
          process.exit(1);
        }
      }
      if (adminPassword.length < 8) {
        console.error('\nUse at least 8 characters for the admin password.');
        process.exit(1);
      }
      adminPasswordHash = hash(adminPassword);
    } else if (!/^[a-f0-9]{64}$/i.test(adminPasswordHash)) {
      console.error('\nADMIN_PASSWORD_HASH must be a 64-character SHA-256 hex string.');
      process.exit(1);
    }

    const { error: seedError } = await sb.from('users').insert({
      id: crypto.randomBytes(5).toString('hex'),
      name: 'Admin',
      email: adminEmail.toLowerCase(),
      password: adminPasswordHash,
      role: 'admin',
      last_seen: 0,
      created_at: Date.now(),
    });
    if (seedError) {
      console.error(`\nCould not create the admin user: ${seedError.message}`);
      process.exit(1);
    }
    console.log(`Created admin: ${adminEmail}`);
  } else {
    console.log(`Admin user found: ${existingAdmin.email}`);
  }

  console.log('\nSupabase is connected.');
  if (fs.existsSync(path.join(process.cwd(), 'data', 'db.json'))) {
    console.log('Existing data found — import it with: npm run db:import');
  }
  console.log('Start the app with: npm run dev');
};

run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
