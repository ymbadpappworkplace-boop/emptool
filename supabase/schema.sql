-- FutureGen Flow — Supabase / Postgres schema
-- Run this in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- The app talks to these tables with the service-role key from the server only.

-- Users -------------------------------------------------------------------
create table if not exists public.users (
  id          text primary key,
  name        text not null,
  email       text not null unique,
  password    text not null,                      -- sha256(password) hex
  role        text not null default 'employee' check (role in ('admin', 'employee')),
  avatar      text,                               -- data:image/... URL, or null
  last_seen   bigint not null default 0,
  created_at  bigint not null
);

-- Existing projects: add the avatar column if this schema was run before.
alter table public.users add column if not exists avatar text;

-- Tasks -------------------------------------------------------------------
create table if not exists public.tasks (
  id           text primary key,
  group_id     text,
  team_id      text,
  title        text not null,
  description  text not null default '',
  assignee     text not null,
  priority     text not null default 'medium',
  due          text,
  status       text not null default 'todo' check (status in ('todo', 'in_progress', 'paused', 'done')),
  created_at   bigint not null,
  started_at   bigint,
  done_at      bigint,
  sessions     jsonb not null default '[]'::jsonb     -- [{ s: number, e: number | null }]
);

-- Breaks ------------------------------------------------------------------
create table if not exists public.breaks (
  id       text primary key,
  user_id  text not null,
  type     text not null,                            -- break | lunch | idle
  task_id  text,
  s        bigint not null,
  e        bigint
);

-- Daily reports -----------------------------------------------------------
create table if not exists public.reports (
  id          text primary key,
  user_id     text not null,
  task_id     text,
  body        text not null,
  created_at  bigint not null
);

-- Leave requests ----------------------------------------------------------
create table if not exists public.leaves (
  id          text primary key,
  user_id     text not null,
  reason      text not null,
  from_date   text not null,
  to_date     text not null,
  status      text not null default 'pending',
  created_at  bigint not null,
  decided_at  bigint
);

-- Teams -------------------------------------------------------------------
create table if not exists public.teams (
  id          text primary key,
  name        text not null,
  color       text not null default '#8B7BFF',
  members     text[] not null default '{}',
  created_at  bigint not null
);

-- Reminders ---------------------------------------------------------------
create table if not exists public.reminders (
  id         text primary key,
  user_id    text not null,
  text       text not null,
  remind_at  bigint not null,
  fired      boolean not null default false
);

-- Announcements -----------------------------------------------------------
create table if not exists public.announcements (
  id          text primary key,
  title       text not null,
  body        text not null default '',
  team_id     text,
  created_at  bigint not null
);

-- Meetings ----------------------------------------------------------------
create table if not exists public.meetings (
  id          text primary key,
  title       text not null,
  meet_at     bigint not null,
  duration    integer not null default 30,
  link        text not null default '',
  team_id     text,
  attendees   text[] not null default '{}',
  created_at  bigint not null,
  soon        boolean not null default false
);

-- Notifications -----------------------------------------------------------
create table if not exists public.notifs (
  id          text primary key,
  user_id     text not null,
  kind        text not null,
  title       text not null,
  body        text,
  created_at  bigint not null,
  read        boolean not null default false
);

-- Indexes -----------------------------------------------------------------
create index if not exists tasks_assignee_idx on public.tasks (assignee);
create index if not exists tasks_status_idx on public.tasks (status);
create index if not exists breaks_user_idx on public.breaks (user_id);
create index if not exists breaks_open_idx on public.breaks (user_id) where e is null;
create index if not exists reports_user_idx on public.reports (user_id);
create index if not exists leaves_user_idx on public.leaves (user_id);
create index if not exists notifs_user_idx on public.notifs (user_id, created_at desc);
create index if not exists reminders_due_idx on public.reminders (fired, remind_at);
create index if not exists meetings_due_idx on public.meetings (soon, meet_at);
create index if not exists teams_members_idx on public.teams using gin (members);
create index if not exists meetings_attendees_idx on public.meetings using gin (attendees);

-- Lock the tables down. The app uses the service-role key, which bypasses RLS.
-- Add explicit policies later if you want browser/anon access.
alter table public.users         enable row level security;
alter table public.tasks         enable row level security;
alter table public.breaks        enable row level security;
alter table public.reports       enable row level security;
alter table public.leaves        enable row level security;
alter table public.teams         enable row level security;
alter table public.reminders     enable row level security;
alter table public.announcements enable row level security;
alter table public.meetings      enable row level security;
alter table public.notifs        enable row level security;

-- Permissions -------------------------------------------------------------
-- Some Supabase projects do not apply the default grants to service_role.
-- Without these, server requests fail with "permission denied for table ...".
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

-- The first admin is created by `npm run db:setup`, which prompts for the
-- email and password. No admin or password is hardcoded here.
