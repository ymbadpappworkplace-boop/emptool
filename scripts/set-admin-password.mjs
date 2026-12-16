// Change the admin password without putting it in code.
//   npm run admin:password
//   npm run admin:password -- --email admin@example.com
// Non-interactive: set ADMIN_PASSWORD (or ADMIN_PASSWORD_HASH) in .env.local.
import { createClient } from '@supabase/supabase-js';
import { supabaseCredentials } from '../lib/env.mjs';
import { arg, exitWith, resolvePasswordHash } from './cli.mjs';

const run = async () => {
  const { url, key } = supabaseCredentials();
  if (!url || !key) exitWith('Missing Supabase credentials. Run npm run db:setup first.');

  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = (arg('--email') || process.env.ADMIN_EMAIL || '').trim().toLowerCase();

  let q = sb.from('users').select('id,email,role').eq('role', 'admin');
  if (email) q = q.eq('email', email);
  const { data, error } = await q.order('created_at', { ascending: true }).limit(1);
  if (error) exitWith(error.message);
  if (!data.length) exitWith('No admin user found. Run npm run db:setup first.');

  const admin = data[0];
  const password = await resolvePasswordHash({
    password: process.env.ADMIN_PASSWORD,
    passwordHash: process.env.ADMIN_PASSWORD_HASH,
    prompt: `New password for ${admin.email} (hidden): `,
    email: admin.email,
  });

  const { error: updateError } = await sb.from('users').update({ password }).eq('id', admin.id);
  if (updateError) exitWith(`Could not update the password: ${updateError.message}`);
  // Sessions live in their own table: end them all, so a stolen cookie stops working too.
  const { error: sessionError } = await sb.from('sessions').delete().eq('user_id', admin.id);
  if (sessionError && !/sessions/.test(sessionError.message)) exitWith(`Password changed, but sessions could not be ended: ${sessionError.message}`);
  console.log(`Password updated for ${admin.email}. Existing sessions for this account are now signed out.`);
};

run().catch((e) => exitWith(e.message));
