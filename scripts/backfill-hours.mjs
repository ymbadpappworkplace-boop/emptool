// Record time people worked outside the tracker (on projects, offline) as tracked work.
//   npm run hours:backfill -- --users "Nadeeshan Devinda,Isurindu Wickramasinghe"            (dry run: shows the plan)
//   npm run hours:backfill -- --users "Nadeeshan Devinda,Isurindu Wickramasinghe" --apply    (writes it)
// Options:
//   --users    names or emails, comma separated (required)
//   --days     how many calendar days back from yesterday to cover (default 20)
//   --hours    hours per day: "8", or a range "7-8" (a fixed amount per person and day, in 5-minute steps)
//   --start    when the day's work starts, HH:MM local time (default 09:00)
//   --project  link the work to this project (name or id)
// Only Monday to Friday counts, and approved leave days are skipped. Time already tracked that day counts
// toward the target, so a day that already has enough gets nothing, and running it again adds nothing.
// The time goes into one clearly named done task per person ("Offline project work"), which shows in every
// view (worked today, week chart, reports, CSV) and can be removed by deleting that task. Each person's
// backfill is written to the audit log. Dates use this machine's time zone (set TZ to change it).
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { supabaseCredentials } from '../lib/env.mjs';
import { arg, exitWith } from './cli.mjs';

const TITLE = 'Offline project work';
const MIN = 60e3, HOUR = 60 * MIN, STEP = 5 * MIN;
const apply = process.argv.includes('--apply');
const uid = () => crypto.randomBytes(8).toString('hex');
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hm = (ms) => `${Math.floor(ms / HOUR)}h ${String(Math.round((ms % HOUR) / MIN)).padStart(2, '0')}m`;
const clock = (t) => new Date(t).toTimeString().slice(0, 5);

const parseHours = (v) => {
  const m = /^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/.exec(v.trim());
  const lo = m && Number(m[1]), hi = m && Number(m[2] ?? m[1]);
  if (!m || lo <= 0 || hi < lo || hi > 12) exitWith('--hours must be like 8 or 7-8 (at most 12).');
  return [lo * HOUR, hi * HOUR];
};

// A range picks the same amount for a given person and day on every run, so re-running never tops up again.
const targetFor = ([lo, hi], userId, day) => {
  if (lo === hi) return lo;
  const r = crypto.createHash('sha256').update(userId + day).digest().readUInt32BE(0) / 2 ** 32;
  return lo + Math.round((r * (hi - lo)) / STEP) * STEP;
};

const run = async () => {
  const { url, key } = supabaseCredentials();
  if (!url || !key) exitWith('Missing Supabase credentials. Run npm run db:setup first.');
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const q = async (p) => { const { data, error } = await p; if (error) exitWith(error.message); return data; };

  const wanted = (arg('--users') || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!wanted.length) exitWith('Give the people with --users "Name One,Name Two" (names or emails).');
  const days = Number(arg('--days') || 20);
  if (!Number.isInteger(days) || days < 1 || days > 90) exitWith('--days must be a whole number from 1 to 90.');
  const range = parseHours(arg('--hours') || '8');
  const sm = /^(\d{1,2}):(\d{2})$/.exec(arg('--start') || '09:00');
  if (!sm || +sm[1] > 23 || +sm[2] > 59) exitWith('--start must be HH:MM, e.g. 09:00.');

  const staff = await q(sb.from('users').select('id,name,email,role').in('role', ['employee', 'dgm']));
  const people = wanted.map((w) => {
    const hits = staff.filter((u) => u.email.toLowerCase() === w.toLowerCase() || u.name.trim().toLowerCase() === w.toLowerCase());
    if (hits.length !== 1) exitWith(hits.length ? `"${w}" matches ${hits.length} people; use their email instead.` : `No employee named "${w}". Check the spelling or use their email.`);
    return hits[0];
  });

  let project = null;
  const pArg = arg('--project');
  if (pArg) {
    const all = await q(sb.from('projects').select('id,name'));
    const hits = all.filter((p) => p.id === pArg || p.name.trim().toLowerCase() === pArg.trim().toLowerCase());
    if (hits.length !== 1) exitWith(hits.length ? `"${pArg}" matches ${hits.length} projects; use its id.` : `No project named "${pArg}".`);
    project = hits[0];
  }

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dayList = Array.from({ length: days }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() - days + i); return d; });
  const now = Date.now();
  console.log(`${apply ? 'Backfilling' : 'Dry run (add --apply to write)'}: ${ymd(dayList[0])} to ${ymd(dayList.at(-1))}, weekdays, ${arg('--hours') || '8'}h a day, from ${sm[1].padStart(2, '0')}:${sm[2]}${project ? `, project "${project.name}"` : ''}.\n`);

  for (const u of people) {
    const [tasks, leaves] = await Promise.all([
      q(sb.from('tasks').select('*').eq('assignee', u.id)),
      q(sb.from('leaves').select('from_date,to_date').eq('user_id', u.id).eq('status', 'approved')),
    ]);
    const tracked = tasks.flatMap((t) => t.sessions || []).map((x) => ({ s: Number(x.s), e: Number(x.e || now) }));
    const added = [];
    console.log(`${u.name} <${u.email}>`);
    for (const d of dayList) {
      const day = ymd(d), a = d.getTime(), b = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      if (d.getDay() === 0 || d.getDay() === 6) continue;
      if (leaves.some((l) => l.from_date <= day && day <= l.to_date)) { console.log(`  ${day}  on leave, skipped`); continue; }
      const inDay = tracked.filter((x) => x.e > a && x.s < b).map((x) => ({ s: Math.max(x.s, a), e: Math.min(x.e, b) }));
      const worked = inDay.reduce((n, x) => n + x.e - x.s, 0);
      const need = Math.floor((targetFor(range, u.id, day) - worked) / STEP) * STEP;
      if (need <= 0) { console.log(`  ${day}  already ${hm(worked)}, nothing to add`); continue; }
      // Start at --start; if that would overlap tracked time, start after the day's last tracked session.
      let s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), +sm[1], +sm[2]).getTime();
      if (inDay.some((x) => x.s < s + need && x.e > s)) s = Math.ceil(Math.max(...inDay.map((x) => x.e)) / MIN) * MIN;
      if (s + need > b) { console.log(`  ${day}  no free ${hm(need)} left in the day, skipped`); continue; }
      added.push({ s, e: s + need });
      console.log(`  ${day}  ${clock(s)}–${clock(s + need)}  +${hm(need)}${worked ? `  (had ${hm(worked)})` : ''}`);
    }
    const total = added.reduce((n, x) => n + x.e - x.s, 0);
    console.log(`  total: +${hm(total)} on ${added.length} day(s)\n`);
    if (!apply || !added.length) continue;

    // Reuse this person's backfill task (same project) so repeated runs don't pile up tasks.
    const mine = tasks.find((t) => t.title === TITLE && (t.project_id ?? null) === (project?.id ?? null));
    if (mine) {
      const sessions = [...(mine.sessions || []), ...added].sort((x, y) => x.s - y.s);
      await q(sb.from('tasks').update({ sessions, started_at: Math.min(Number(mine.started_at || Infinity), sessions[0].s), done_at: Math.max(Number(mine.done_at || 0), sessions.at(-1).e) }).eq('id', mine.id));
    } else {
      await q(sb.from('tasks').insert({
        id: uid(), title: TITLE, assignee: u.id, priority: 'medium', status: 'done',
        description: 'Time worked on projects outside FutureGen Flow, recorded by an admin (npm run hours:backfill).',
        created_at: added[0].s, started_at: added[0].s, done_at: added.at(-1).e, sessions: added,
        ...(project && { project_id: project.id }),
      }));
    }
    const { error } = await sb.from('audit').insert({ id: uid(), at: now, actor: null, action: 'hours/backfill', target: u.id, ip: null, detail: `+${hm(total)} on ${added.length} day(s), ${ymd(dayList[0])}..${ymd(dayList.at(-1))}${project ? `, project ${project.id}` : ''}` });
    if (error && !/audit/.test(error.message)) console.warn(`  audit log not written: ${error.message}`);
    console.log(`  saved to "${TITLE}"${project ? ` (${project.name})` : ''}.\n`);
  }
  if (!apply) console.log('Nothing was written. Re-run with --apply to save this.');
};

run().catch((e) => exitWith(e.message));
