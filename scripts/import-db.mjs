// One-time import of the old data/db.json file into Supabase.
// Usage: npm run db:import   (reads .env.local)
import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local first.');
  process.exit(1);
}

const file = path.join(process.cwd(), 'data', 'db.json');
if (!fs.existsSync(file)) {
  console.log('No data/db.json found — nothing to import.');
  process.exit(0);
}

const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const chunks = (arr, n) => arr.reduce((out, x, i) => (i % n ? out[out.length - 1].push(x) : out.push([x]), out), []);

async function up(table, rows) {
  if (!rows.length) return console.log(`${table}: 0 rows`);
  for (const part of chunks(rows, 500)) {
    const { error } = await sb.from(table).upsert(part, { onConflict: 'id' });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  console.log(`${table}: ${rows.length} rows`);
}

const run = async () => {
  // Admins are created/managed by `npm run db:setup` and `npm run admin:password`.
  // Skipping them here prevents an old db.json from restoring a known password.
  await up('users', (d.users || []).filter((u) => u.role !== 'admin').map((u) => ({
    id: u.id, name: u.name, email: String(u.email).toLowerCase(), password: u.password,
    role: u.role, last_seen: u.lastSeen || 0, created_at: u.createdAt,
  })));

  await up('tasks', (d.tasks || []).map((t) => ({
    id: t.id, group_id: t.groupId || null, team_id: t.teamId || null, title: t.title,
    description: t.description || '', assignee: t.assignee, priority: t.priority || 'medium',
    due: t.due || null, status: t.status || 'todo', created_at: t.createdAt,
    started_at: t.startedAt ?? null, done_at: t.doneAt ?? null, sessions: t.sessions || [],
  })));

  await up('breaks', (d.breaks || []).map((b) => ({
    id: b.id, user_id: b.userId, type: b.type, task_id: b.taskId || null, s: b.s, e: b.e ?? null,
  })));

  await up('reports', (d.reports || []).map((r) => ({
    id: r.id, user_id: r.userId, task_id: r.taskId || null, body: r.text, created_at: r.createdAt,
  })));

  await up('leaves', (d.leaves || []).map((l) => ({
    id: l.id, user_id: l.userId, reason: l.reason, from_date: l.from, to_date: l.to,
    status: l.status, created_at: l.createdAt, decided_at: l.decidedAt ?? null,
  })));

  await up('teams', (d.teams || []).map((t) => ({
    id: t.id, name: t.name, color: t.color || '#8B7BFF', members: t.members || [], created_at: t.createdAt,
  })));

  await up('reminders', (d.reminders || []).map((r) => ({
    id: r.id, user_id: r.userId, text: r.text, remind_at: r.at, fired: !!r.fired,
  })));

  await up('announcements', (d.announcements || []).map((a) => ({
    id: a.id, title: a.title, body: a.body || '', team_id: a.teamId || null, created_at: a.createdAt,
  })));

  await up('meetings', (d.meetings || []).map((m) => ({
    id: m.id, title: m.title, meet_at: m.at, duration: m.duration || 30, link: m.link || '',
    team_id: m.teamId || null, attendees: m.attendees || [], created_at: m.createdAt, soon: !!m.soon,
  })));

  await up('notifs', (d.notifs || []).map((n) => ({
    id: n.id, user_id: n.userId, kind: n.kind, title: n.title, body: n.body || '',
    created_at: n.createdAt, read: !!n.read,
  })));

  console.log('Done.');
};

run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
