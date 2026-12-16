import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { supabaseCredentials } from '@/lib/env.mjs';

export const uid = () => crypto.randomBytes(8).toString('hex');

let client;
// Server-side Supabase client. Uses the service-role key, so never import this
// module from a client component.
export function db() {
  if (client) return client;
  const { url, key } = supabaseCredentials();
  if (!url || !key) {
    throw new Error(
      'Missing Supabase server credentials. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) in .env.local / Vercel. The publishable/anon key cannot be used for server-side reads and writes.'
    );
  }
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

// Await a PostgREST builder and throw on error instead of returning { data, error }.
export async function must(builder) {
  const { data, error } = await builder;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}

export const pub = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  avatar: u.avatar || null,
  lastSeen: Number(u.last_seen),
  createdAt: Number(u.created_at),
});

export const mapTask = (t) => ({
  id: t.id,
  groupId: t.group_id,
  teamId: t.team_id,
  projectId: t.project_id ?? null,
  title: t.title,
  description: t.description,
  assignee: t.assignee,
  priority: t.priority,
  due: t.due ?? null,
  status: t.status,
  createdAt: Number(t.created_at),
  startedAt: t.started_at === null ? null : Number(t.started_at),
  doneAt: t.done_at === null ? null : Number(t.done_at),
  pauseAt: t.pause_at == null ? null : Number(t.pause_at),
  supervisors: t.supervisors || [],
  sessions: t.sessions || [],
});

export const mapBreak = (b) => ({
  id: b.id,
  userId: b.user_id,
  type: b.type,
  taskId: b.task_id,
  s: Number(b.s),
  e: b.e === null ? null : Number(b.e),
});

export const mapReport = (r) => ({
  id: r.id,
  userId: r.user_id,
  taskId: r.task_id,
  title: r.title || '',
  text: r.body,
  createdAt: Number(r.created_at),
});

export const mapLeave = (l) => ({
  id: l.id,
  userId: l.user_id,
  reason: l.reason,
  from: l.from_date,
  to: l.to_date,
  status: l.status,
  createdAt: Number(l.created_at),
  decidedAt: l.decided_at === null ? null : Number(l.decided_at),
});

export const mapTeam = (t) => ({
  id: t.id,
  name: t.name,
  color: t.color,
  members: t.members || [],
  createdAt: Number(t.created_at),
});

export const mapProject = (p) => ({
  id: p.id,
  name: p.name,
  description: p.description || '',
  color: p.color,
  status: p.status,
  due: p.due ?? null,
  teams: p.teams || [],
  members: p.members || [],
  createdAt: Number(p.created_at),
});

export const mapAnnouncement = (a) => ({
  id: a.id,
  title: a.title,
  body: a.body,
  teamId: a.team_id,
  createdAt: Number(a.created_at),
});

export const mapMeeting = (m) => ({
  id: m.id,
  title: m.title,
  description: m.description || '',
  at: Number(m.meet_at),
  duration: m.duration,
  link: m.link,
  teamId: m.team_id,
  attendees: m.attendees || [],
  createdAt: Number(m.created_at),
  soon: m.soon,
});

export const mapReminder = (r) => ({
  id: r.id,
  userId: r.user_id,
  text: r.text,
  at: Number(r.remind_at),
  fired: r.fired,
});

export const mapNote = (n) => ({
  id: n.id,
  title: n.title || '',
  body: n.body,
  color: n.color,
  pinned: !!n.pinned,
  createdAt: Number(n.created_at),
  updatedAt: Number(n.updated_at),
});

// File metadata only: the contents (`data`) are sent by `file/get` when the file is opened.
export const mapFile = (f) => ({
  id: f.id,
  name: f.name,
  type: f.type,
  size: Number(f.size),
  createdAt: Number(f.created_at),
});

export const mapNotif = (n) => ({
  id: n.id,
  userId: n.user_id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  createdAt: Number(n.created_at),
  read: n.read,
});
