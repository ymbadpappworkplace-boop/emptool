# CLAUDE.md

FutureGen Flow: an employee time/task tracker. Next.js 14 (App Router, plain JS, no TypeScript) with React 18 and Supabase Postgres. There are two roles, `admin` and `employee`. README.md covers setup, deployment and security in detail, so read it only when you need those.

## Commands
- `npm run dev`: dev server on :3000. `npm run build`: production build. There are **no tests and no linter**; `npm run build` is the only check.
- `npm run db:setup` writes `.env.local` and creates the first admin. `npm run db:import` imports the legacy `data/db.json`. `npm run admin:password` resets the admin password.
- Shell is Windows PowerShell. In PowerShell, quote the path `app/api/[...r]/route.js` with `-LiteralPath`, because brackets are wildcards there.

## Architecture (read these first, don't scan the whole repo)
- `app/api/[...r]/route.js` (~540 lines) holds **the entire backend**. It is a single catch-all dispatcher with three route maps:
  - `publicRoutes`: `login`, `logout`
  - `userRoutes` (any signed-in user): `state` (the only GET), `notif/read|remove|clear`, `task/start|break|idle|resume|done`, `idle/convert`, `report/create`, `leave/create`, `reminder/create|delete`, `profile/update`
  - `adminRoutes`: `employee/create|update|delete`, `team/create|members|delete`, `task/create|delete`, `leave/decide`, `announce/create|delete`, `meeting/create|delete`
  - Each handler gets `{ req, sb, me, body, now }`. It returns `json(...)` or nothing, in which case the response is `{ok:true, state}`: the fresh `snapshot()`, so a click costs one round trip. It throws using `fail(msg, status)`.
  - `state` also runs `sweep()` (throttled to once per 15s per server), which fires due reminders, sends meeting-soon notifications and auto-pauses idle users. It then returns `snapshot()`, the full role-scoped data (`adminState` / `employeeState`).
- `app/api/health/route.js`: the health check.
- `lib/db.js`: the server-only Supabase client `db()`, the `must()` helper (awaits a query and throws on error), `uid()`, and the `map*` functions that turn snake_case DB rows into camelCase objects. **Add a mapper here when you add a column.**
- `lib/auth.js`: HMAC session cookie `sid` (7 days, signature includes the password hash) and in-memory login throttling.
- `lib/password.mjs`: scrypt hashing. `lib/env.mjs`: env/credential helpers, shared with the scripts.
- `lib/validation.js`: `LIMITS`, `FIELDS` and `SCHEMAS`, plus `normalize`, `fieldError`, `validate`, `firstError` and `isSafeUrl`. Both client and server use these. The server checks a body with `check(SCHEMAS.x, body)` (defined in route.js); the client validates with `useForm(SCHEMAS.x, initial)`.
- `scripts/*.mjs`: the Node CLI scripts behind the `db:*`/`admin:*` commands. `scripts/cli.mjs` holds shared helpers and its own copy of `EMAIL_MAX`/`PASSWORD_MIN`/`PASSWORD_MAX`.
- `lib/client.js` (`'use client'`): `api(path, body)` (POST if a body is given, otherwise GET) and `useApp(role)`, which polls `state` every 8s and provides `{ s, act, toasts, logout, flash }`. `act` applies the `state` an action returns, ignores snapshots older than the last one applied (by server `now`), drops duplicate in-flight requests, and keeps one identity across renders. Pages re-render every 1–5s (`useTick`), so don't define components inside a page body: they remount on every tick and swallow clicks. Use render functions (`taskCard(t)`) instead. Also `useIdle`, time/format helpers, `toCsv`, `Avatar`, `Icon` (inline SVG path map `P`), `Shell` (sidebar layout plus notifications) and `DayBar`.
- Pages: `app/page.js` (login), `app/admin/page.js`, `app/dashboard/page.js` (employee). Each page is a single client component with tabs.
- `components/form.js` has the shared form primitives: `useForm`, `TextInput`, `TextArea`, `SelectField`, `FormCard`, `MemberPicker`. The actual forms are in `admin-forms.js`, `employee-forms.js` and `profile-editor.js`.
- `app/globals.css`: all styles (dark theme, short class names such as `.side`, `.nav`, `.toast`). There is no CSS framework.
- `supabase/schema.sql`: the idempotent schema. Re-running it is the way to migrate.

## Conventions
- The import alias `@/*` points to the repo root.
- IDs are `uid()` text (16 hex characters). Timestamps are **epoch ms stored as `bigint`**; map them with `Number()`. Dates such as leave `from_date` and `to_date` are `YYYY-MM-DD` text.
- A task's time worked is in `tasks.sessions` jsonb `[{s, e|null}]`. Breaks have type `break | lunch | idle`. Task status is `todo | in_progress | paused | done`.
- Team membership is the array `teams.members text[]`, and meeting attendees are `meetings.attendees text[]`. Use `.contains()` for these and `removeFromArrays()` when deleting a user.
- Notify users with `notify(sb, ids, kind, title, body)`. The kinds match `KIND` in `lib/client.js`.
- The client code style is compact: dense one-line JSX and helpers. Follow the existing style and don't reformat files.

## Rules when changing things
- **A new field or limit** goes in `lib/validation.js` `LIMITS`/`SCHEMAS` **and** in the length-limit block of `supabase/schema.sql`, and the matching row in the README validation table needs updating. When you change the email or password limits, also change the copies in `scripts/cli.mjs`.
- **A new column** needs an idempotent `alter table ... add column if not exists` in schema.sql, plus an update to the `map*` function in `lib/db.js`.
- **A new action** is a handler in the right route map. All actions are POST; only routes listed in `GET_ROUTES` accept GET. Employees must be scoped to their own rows (for example `myTask()`, `.eq('user_id', me.id)`).
- Never import `lib/db.js` or `lib/auth.js` from client components (they use the service-role key). Never prefix secrets with `NEXT_PUBLIC_`.
- Links must pass `isSafeUrl`/`safeUrl` (http(s) only). Avatars are image data URLs no larger than 400KB (`AVATAR_RE`).
- Don't print or commit `.env.local` values.
