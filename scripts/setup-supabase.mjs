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
import { keyKind, supabaseCredentials, SUPABASE_URL_RE } from '../lib/env.mjs';
import { arg, askHidden, checkEmail, exitWith, resolvePasswordHash } from './cli.mjs';

const envFile = path.join(process.cwd(), '.env.local');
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

const run = async () => {
  const existing = readEnv();
  const fromEnv = supabaseCredentials(process.env);
  const fromFile = supabaseCredentials(existing);
  let url = arg('--url') || fromEnv.url || fromFile.url;
  let key = arg('--key') || fromEnv.key || fromFile.key;
  let authSecret = existing.AUTH_SECRET || process.env.AUTH_SECRET || '';
  if (authSecret.length < 32) authSecret = '';

  if (!url || !key) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    if (!url) {
      url = (await rl.question('Supabase project URL (https://xxxx.supabase.co): ')).trim();
    }
    rl.close();
    if (!key) {
      key = (await askHidden('Service role key (input hidden): ')).trim();
    }
  }

  url = url.trim().replace(/\/+$/, '');
  if (!SUPABASE_URL_RE.test(url)) exitWith('That does not look like a Supabase project URL. Expected https://xxxx.supabase.co (no /rest/v1).');

  const kind = keyKind(key);
  if (kind === 'publishable' || kind === 'anon') exitWith('That is the anon/publishable key. The app needs the service_role key (Project Settings → API → service_role).');
  if (!['service_role', 'secret', 'unknown'].includes(kind)) exitWith(`Unrecognised Supabase key type: ${kind}`);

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
    if (!adminEmail) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      adminEmail = (await rl.question('Admin email [admin@futuregen.com]: ')).trim() || 'admin@futuregen.com';
      rl.close();
    }
    adminEmail = checkEmail(adminEmail);

    const password = await resolvePasswordHash({
      password: process.env.ADMIN_PASSWORD || existing.ADMIN_PASSWORD,
      passwordHash: process.env.ADMIN_PASSWORD_HASH || existing.ADMIN_PASSWORD_HASH,
      prompt: 'Admin password (hidden): ',
      email: adminEmail,
    });

    const { error: seedError } = await sb.from('users').insert({
      id: crypto.randomBytes(8).toString('hex'),
      name: 'Admin',
      email: adminEmail,
      password,
      role: 'admin',
      last_seen: 0,
      created_at: Date.now(),
    });
    if (seedError) exitWith(`Could not create the admin user: ${seedError.message}`);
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

run().catch((e) => exitWith(e.message));
