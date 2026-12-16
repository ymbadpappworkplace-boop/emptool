-- FutureGen Flow — Supabase / Postgres schema
-- Run this in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- The app talks to these tables with the service-role key from the server only.

-- Users -------------------------------------------------------------------
create table if not exists public.users (
  id          text primary key,
  name        text not null,
  email       text not null unique,
  password    text not null,                      -- scrypt$N$r$p$salt$hash (legacy sha256 hex is upgraded on login)
  role        text not null default 'employee' check (role in ('admin', 'employee', 'dgm')),
  avatar      text,                               -- data:image/... URL, or null
  last_seen   bigint not null default 0,
  created_at  bigint not null
);

-- Existing projects: add the avatar column if this schema was run before.
alter table public.users add column if not exists avatar text;
-- Existing projects: allow the DGM (Deputy General Manager) role.
alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check check (role in ('admin', 'employee', 'dgm'));
-- There is exactly one DGM account (created with npm run dgm:setup). Skipped, with a notice,
-- if an older database already holds several: remove the extras, then re-run this file.
do $$ begin
  create unique index if not exists users_one_dgm on public.users (role) where role = 'dgm';
exception when unique_violation then
  raise notice 'More than one DGM account exists; users_one_dgm was not created.';
end $$;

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
  title       text not null default '',
  body        text not null,
  created_at  bigint not null
);

-- Existing projects: reports gained a title.
alter table public.reports add column if not exists title text not null default '';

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

-- Projects ----------------------------------------------------------------
-- A project groups whole teams and/or individual employees. Tasks can belong
-- to one project (tasks.project_id).
create table if not exists public.projects (
  id           text primary key,
  name         text not null,
  description  text not null default '',
  color        text not null default '#8B7BFF',
  status       text not null default 'active' check (status in ('active', 'on_hold', 'done')),
  due          text,
  teams        text[] not null default '{}',
  members      text[] not null default '{}',
  created_at   bigint not null
);

alter table public.tasks add column if not exists project_id text;
-- Scheduled pause ("hold"): epoch ms at which a running task pauses itself.
alter table public.tasks add column if not exists pause_at bigint;
-- Supervisors: employees who follow a task (read-only) on top of its assignee.
alter table public.tasks add column if not exists supervisors text[] not null default '{}';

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

-- Existing projects: meetings gained a description (agenda, notes).
alter table public.meetings add column if not exists description text not null default '';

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

-- DGM notes ----------------------------------------------------------------
-- Private notes on the DGM dashboard. Only their owner reads or changes them.
create table if not exists public.notes (
  id          text primary key,
  user_id     text not null,
  title       text not null default '',
  body        text not null,
  color       text not null default '#8B7BFF',
  pinned      boolean not null default false,
  created_at  bigint not null,
  updated_at  bigint not null
);

-- DGM files ----------------------------------------------------------------
-- Private files on the DGM dashboard (at most 2 MB each), stored as base64.
create table if not exists public.files (
  id          text primary key,
  user_id     text not null,
  name        text not null,
  type        text not null default 'application/octet-stream',
  size        bigint not null,
  data        text not null,
  created_at  bigint not null
);

-- Sessions ----------------------------------------------------------------
-- Server-side sign-in sessions. `id` is an HMAC (keyed with AUTH_SECRET) of the random
-- cookie value, never the cookie itself. Deleting a row signs that browser out; deleting
-- a user removes all of their sessions.
create table if not exists public.sessions (
  id          text primary key,
  user_id     text not null references public.users (id) on delete cascade,
  created_at  bigint not null,
  expires_at  bigint not null
);

-- Audit log ---------------------------------------------------------------
-- Security events: sign-ins (ok / fail / locked), sign-outs, refused admin
-- actions, and every admin or profile change. Kept for 180 days. Never holds
-- passwords or photos. Read it in the Supabase Table Editor.
create table if not exists public.audit (
  id      text primary key,
  at      bigint not null,
  actor   text,
  action  text not null,
  target  text,
  ip      text,
  detail  text
);

-- Indexes -----------------------------------------------------------------
create index if not exists sessions_user_idx on public.sessions (user_id, created_at desc);
create index if not exists sessions_expiry_idx on public.sessions (expires_at);
create index if not exists audit_at_idx on public.audit (at desc);
create index if not exists audit_actor_idx on public.audit (actor, at desc);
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
create index if not exists projects_teams_idx on public.projects using gin (teams);
create index if not exists projects_members_idx on public.projects using gin (members);
create index if not exists tasks_project_idx on public.tasks (project_id);
create index if not exists tasks_supervisors_idx on public.tasks using gin (supervisors);
create index if not exists notes_user_idx on public.notes (user_id, updated_at desc);
create index if not exists files_user_idx on public.files (user_id, created_at desc);
create index if not exists reports_created_idx on public.reports (created_at);
create index if not exists breaks_s_idx on public.breaks (s);

-- Length limits ------------------------------------------------------------
-- The app validates these before writing; the database enforces them too, as
-- a last line of defence. Safe to re-run. A limit is skipped (with a notice)
-- if existing rows already break it, so old data never blocks updates.
do $$
declare
  lim      record;
  too_long boolean;
begin
  for lim in
    select * from (values
      ('users',         'name',        40),
      ('users',         'email',       40),
      ('users',         'avatar',      400000),
      ('teams',         'name',        40),
      ('projects',      'name',        40),
      ('projects',      'description', 750),
      ('tasks',         'title',       150),
      ('tasks',         'description', 750),
      ('reports',       'title',       150),
      ('reports',       'body',        750),
      ('announcements', 'title',       150),
      ('announcements', 'body',        750),
      ('leaves',        'reason',      750),
      ('reminders',     'text',        150),
      ('meetings',      'title',       150),
      ('meetings',      'description', 750),
      ('meetings',      'link',        2048),
      ('notes',         'title',       150),
      ('notes',         'body',        5000),
      ('files',         'name',        150),
      ('files',         'type',        100),
      ('files',         'data',        2800000)
    ) as t(tbl, col, max_len)
  loop
    if exists (
      select 1 from pg_constraint
      where conname = lim.tbl || '_' || lim.col || '_len'
        and conrelid = ('public.' || lim.tbl)::regclass
    ) then
      continue;
    end if;
    execute format('select exists (select 1 from public.%I where char_length(%I) > %s)', lim.tbl, lim.col, lim.max_len)
      into too_long;
    if too_long then
      raise notice 'Skipped %.% limit (%): existing rows are longer.', lim.tbl, lim.col, lim.max_len;
    else
      execute format('alter table public.%I add constraint %I check (char_length(%I) <= %s)',
        lim.tbl, lim.tbl || '_' || lim.col || '_len', lim.col, lim.max_len);
    end if;
  end loop;
end $$;

-- Lock the tables down. The app uses the service-role key, which bypasses RLS.
-- Add explicit policies later if you want browser/anon access.
alter table public.users         enable row level security;
alter table public.tasks         enable row level security;
alter table public.breaks        enable row level security;
alter table public.reports       enable row level security;
alter table public.leaves        enable row level security;
alter table public.teams         enable row level security;
alter table public.projects      enable row level security;
alter table public.reminders     enable row level security;
alter table public.announcements enable row level security;
alter table public.meetings      enable row level security;
alter table public.notifs        enable row level security;
alter table public.sessions      enable row level security;
alter table public.audit         enable row level security;
alter table public.notes         enable row level security;
alter table public.files         enable row level security;

-- Value checks -------------------------------------------------------------
-- NOT VALID: enforced for every new or changed row, without failing on old rows.
do $$
declare c record;
begin
  for c in
    select * from (values
      ('tasks',  'tasks_priority_chk',  'priority in (''low'', ''medium'', ''high'')'),
      ('leaves', 'leaves_status_chk',   'status in (''pending'', ''approved'', ''rejected'')'),
      ('breaks', 'breaks_type_chk',     'type in (''break'', ''lunch'', ''idle'')')
    ) as t(tbl, name, expr)
  loop
    if not exists (select 1 from pg_constraint where conname = c.name and conrelid = ('public.' || c.tbl)::regclass) then
      execute format('alter table public.%I add constraint %I check (%s) not valid', c.tbl, c.name, c.expr);
    end if;
  end loop;
end $$;

-- Permissions -------------------------------------------------------------
-- Browser-facing roles get nothing: RLS already denies them (no policies), and
-- this removes the table privileges too, so a future mistake can't expose data.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- Some Supabase projects do not apply the default grants to service_role.
-- Without these, server requests fail with "permission denied for table ...".
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

-- Make the Supabase API see new tables/columns right away (avoids
-- "Could not find the table ... in the schema cache" after a migration).
notify pgrst, 'reload schema';

-- The first admin is created by `npm run db:setup`, which prompts for the
-- email and password. No admin or password is hardcoded here.
