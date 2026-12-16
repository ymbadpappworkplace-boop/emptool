// Create or update the one DGM (Deputy General Manager) account, without putting its password in code.
//   npm run dgm:setup
//   npm run dgm:setup -- --email dgm@example.com --name "Nimal Silva"
// Non-interactive: set DGM_EMAIL and DGM_PASSWORD (or DGM_PASSWORD_HASH) in the environment.
// Run it again to change the DGM's email, name or password: their open sessions are signed out.
import crypto from 'crypto';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { createClient } from '@supabase/supabase-js';
import { supabaseCredentials } from '../lib/env.mjs';
import { arg, checkEmail, exitWith, resolvePasswordHash, PASSWORD_MIN } from './cli.mjs';

const NAME_MAX = 60;

const run = async () => {
  const { url, key } = supabaseCredentials();
  if (!url || !key) exitWith('Missing Supabase credentials. Run npm run db:setup first.');
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: dgms, error } = await sb.from('users').select('id,email,name').eq('role', 'dgm').order('created_at', { ascending: true });
  if (error) exitWith(error.message);
  const current = dgms[0];

  let email = (arg('--email') || process.env.DGM_EMAIL || '').trim();
  if (!email) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    const fallback = current?.email || 'dgm@futuregen.com';
    email = (await rl.question(`DGM email [${fallback}]: `)).trim() || fallback;
    rl.close();
  }
  email = checkEmail(email);
  const name = (arg('--name') || process.env.DGM_NAME || current?.name || 'DGM').trim().slice(0, NAME_MAX);

  // The email must not belong to anyone else: the admin, an employee, or (in an old database) a second DGM.
  const { data: owner, error: ownerError } = await sb.from('users').select('id,role').eq('email', email).maybeSingle();
  if (ownerError) exitWith(ownerError.message);
  const target = dgms.find((u) => u.id === owner?.id) || current;
  if (owner && owner.id !== target?.id) exitWith(`${email} already belongs to ${owner.role === 'admin' ? 'the admin' : owner.role === 'dgm' ? 'another DGM' : 'an employee'}. Use another email.`);

  const password = await resolvePasswordHash({
    password: process.env.DGM_PASSWORD,
    passwordHash: process.env.DGM_PASSWORD_HASH,
    prompt: `${target ? 'New password' : 'Password'} for ${email} (hidden): `,
    email, name: 'DGM', min: PASSWORD_MIN, hashVar: 'DGM_PASSWORD_HASH',
  });

  const roleHint = (e) => (e.code === '23514' || /users_role_check/.test(e.message) ? 'The database does not know the DGM role yet: re-run supabase/schema.sql in Supabase, then try again.' : e.message);
  if (target) {
    const { error: e } = await sb.from('users').update({ email, name, password }).eq('id', target.id);
    if (e) exitWith(`Could not update the DGM: ${roleHint(e)}`);
    // A new password or email must end every session the DGM has open.
    const { error: se } = await sb.from('sessions').delete().eq('user_id', target.id);
    if (se && !/sessions/.test(se.message)) exitWith(`DGM updated, but sessions could not be ended: ${se.message}`);
    console.log(`DGM updated: ${email}. Existing sessions for this account are now signed out.`);
  } else {
    const { error: e } = await sb.from('users').insert({
      id: crypto.randomBytes(8).toString('hex'), name, email, password, role: 'dgm', last_seen: 0, created_at: Date.now(),
    });
    if (e) exitWith(`Could not create the DGM: ${roleHint(e)}`);
    console.log(`Created DGM: ${email}. They sign in on the normal login page and land on /dgm.`);
  }
  if (dgms.length > 1) console.log(`Note: ${dgms.length - 1} older DGM account(s) also exist. Only one is expected; remove the extra ones in Supabase.`);
};

run().catch((e) => exitWith(e.message));
