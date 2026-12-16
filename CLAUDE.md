# CLAUDE.md

FutureGen Flow: an employee time/task tracker. Next.js 14 (App Router, plain JS, no TypeScript) with React 18 and Supabase Postgres. There are two roles, `admin` and `employee`. README.md covers setup, deployment and security in detail, so read it only when you need those.

## Commands
- `npm run dev`: dev server on :3000. `npm run build`: production build. There are **no tests and no linter**; `npm run build` is the only check.
- `npm run db:setup` writes `.env.local` and creates the first admin. `npm run db:import` imports the legacy `data/db.json`. `npm run admin:password` resets the admin password.
- Shell is Windows PowerShell. In PowerShell, quote the path `app/api/[...r]/route.js` with `-LiteralPath`, because brackets are wildcards there.

## Architecture (read these first, don't scan the whole repo)
- `app/api/[...r]/route.js` (~540 lines) holds **the entire backend**. It is a single catch-all dispatcher with three route maps:
  - `publicRoutes`: `login`, `logout`
  - `userRoutes` (any signed-in user): `state` (the only GET), `notif/read|remove|clear`, `task/start|break|idle|resume|hold|done`, `idle/convert`, `report/create`, `leave/create`, `reminder/create|delete`, `profile/update`
  - `adminRoutes`: `employee/create|update|delete`, `team/create|update|members|delete`, `project/create|update|delete`, `task/create|update|delete`, `leave/decide|update|delete`, `announce/create|update|delete`, `meeting/create|update|delete`. The `*/update` routes are partial (only fields present in the body change). In the admin page, every published item opens in one detail drawer (`ed` state: view, then edit), and the edit forms are the create forms in `admin-forms.js` given an item.
  - Routes are looked up with `Object.hasOwn`, and signed-in users are rate-limited (`rateLimit` in `lib/auth.js`), with lower per-route budgets in `ACTION_LIMITS` for actions that create rows or notify people. The caller is authenticated before the body is read; body caps are 4 KB public, 64 KB default, 600 KB for `BIG_BODY_ROUTES`. Each handler gets `{ req, sb, me, body, now }`. It returns `json(...)` or nothing, in which case the response is `{ok:true, state}`: the fresh `snapshot()`, so a click costs one round trip. It throws using `fail(msg, status)`.
  - `state` also runs `sweep()` (throttled to once per 15s per server), which fires due reminders, sends meeting-soon notifications and auto-pauses idle users. It then returns `snapshot()`, the full role-scoped data (`adminState` / `employeeState`).
- `app/api/health/route.js`: the health check.
- `lib/db.js`: the server-only Supabase client `db()`, the `must()` helper (awaits a query and throws on error), `uid()`, and the `map*` functions that turn snake_case DB rows into camelCase objects. **Add a mapper here when you add a column.**
- `lib/auth.js`: server-side sessions in the `sessions` table (`createSession`, `userFromToken`, `endSession`, `revokeSessions`). The cookie `sid` (`__Host-sid` in production, `SameSite=Strict`, 7 days) holds a random token; the table stores only its HMAC keyed with `AUTH_SECRET`. `userFromToken` returns only `id,name,email,role`. If the `sessions` table is missing, it falls back to a stateless cookie `s.<id>.<exp>.<hmac>` whose HMAC covers the user's password hash, email and role. Also in-memory throttling (`rateLimit`, login failures) and `clientIp`. **Call `revokeSessions` whenever a password or sign-in email changes.**
- `lib/password.mjs`: scrypt hashing (N=2^14, r=8, p=5; older params rehash on login). `lib/password-policy.mjs`: `passwordProblem` weak-password check, shared by validation.js (browser + API) and the CLI. `lib/env.mjs`: env/credential helpers, shared with the scripts.
- `proxy.js`: per-request nonce CSP for pages (`'strict-dynamic'`, no inline scripts). `app/layout.js` calls `await connection()` so pages render per request and get the nonce. Never add inline `<script>` or `'unsafe-inline'` to script-src. The API's CSP and other headers are in `next.config.js`.
- Security audit log: `audit(sb, req, actor, action, target, detail)` in route.js writes to the `audit` table. The dispatcher already logs every admin route and `profile/update`; never log passwords or photos.
- `lib/validation.js`: `LIMITS`, `FIELDS` and `SCHEMAS`, plus `normalize`, `fieldError`, `validate`, `firstError` and `isSafeUrl`. Both client and server use these. The server checks a body with `check(SCHEMAS.x, body)` (defined in route.js); the client validates with `useForm(SCHEMAS.x, initial)`.
- `scripts/*.mjs`: the Node CLI scripts behind the `db:*`/`admin:*` commands. `scripts/cli.mjs` holds shared helpers and its own copy of `EMAIL_MAX`/`PASSWORD_MIN`/`PASSWORD_MAX`.
- `lib/client.js` (`'use client'`): `api(path, body)` (POST if a body is given, otherwise GET) and `useApp(role)`, which polls `state` every 8s and provides `{ s, act, toasts, logout, flash }`. `act` applies the `state` an action returns, ignores snapshots older than the last one applied (by server `now`), drops duplicate in-flight requests, and keeps one identity across renders. `toasts` is `{ list, close }`. Each toast's `key` comes from a counter (never spread a notification's `id` over it), and each `<Toast>` runs its own timer, which pauses on hover or while the tab is hidden. Pages re-render every 1–5s (`useTick`), so don't define components inside a page body: they remount on every tick and swallow clicks. Use render functions (`taskCard(t)`) instead. Also `useIdle`, time/format helpers, `toCsv`, `Avatar`, `Icon` (inline SVG path map `P`), `Shell` (sidebar layout plus notifications) and `DayBar`.
- Pages: `app/page.js` (login), `app/admin/page.js`, `app/dashboard/page.js` (employee). Each page is a single client component with tabs.
- `components/form.js` has the shared form primitives: `useForm`, `TextInput`, `TextArea`, `SelectField`, `FormCard`, `MemberPicker`. The actual forms are in `admin-forms.js`, `employee-forms.js` and `profile-editor.js`.
- `app/globals.css`: all styles (dark theme, short class names such as `.side`, `.nav`, `.toast`). There is no CSS framework.
- `supabase/schema.sql`: the idempotent schema. Re-running it is the way to migrate.

## Conventions
- The import alias `@/*` points to the repo root.
- IDs are `uid()` text (16 hex characters). Timestamps are **epoch ms stored as `bigint`**; map them with `Number()`. Dates such as leave `from_date` and `to_date` are `YYYY-MM-DD` text.
- A task's time worked is in `tasks.sessions` jsonb `[{s, e|null}]`. Breaks have type `break | lunch | idle`. `tasks.pause_at` (epoch ms, nullable) is a scheduled pause set by `task/hold`; `sweep()` pauses the task at that time and closes its session at exactly `pause_at`. Task status is `todo | in_progress | paused | done`.
- Team membership is the array `teams.members text[]`, and meeting attendees are `meetings.attendees text[]`. Use `.contains()` for these and `removeFromArrays()` when deleting a user.
- Projects (`projects`): `teams text[]` plus individual `members text[]`, and status `active | on_hold | done`. Tasks link to a project through the nullable `tasks.project_id`. A project's people are its members plus the members of its teams (`projectPeople()`, which exists in both route.js and admin-forms.js). `task/create` with a `projectId` only accepts that project's teams or people. Deleting a project keeps its tasks and only unlinks them. Deleting a user or team removes them from `projects.members|teams`.
- Notify users with `notify(sb, ids, kind, title, body)`. The kinds match `KIND` in `lib/client.js` (`security` is used for lockout alerts to admins).
- The client code style is compact: dense one-line JSX and helpers. Follow the existing style and don't reformat files.

## Rules when changing things
- **A new field or limit** goes in `lib/validation.js` `LIMITS`/`SCHEMAS` **and** in the length-limit block of `supabase/schema.sql`, and the matching row in the README validation table needs updating. When you change the email or password limits, also change the copies in `scripts/cli.mjs`.
- **A new column** needs an idempotent `alter table ... add column if not exists` in schema.sql, plus an update to the `map*` function in `lib/db.js`.
- **A new action** is a handler in the right route map. All actions are POST; only routes listed in `GET_ROUTES` accept GET. Employees must be scoped to their own rows (for example `myTask()`, `.eq('user_id', me.id)`).
- Never import `lib/db.js` or `lib/auth.js` from client components (they use the service-role key). Never prefix secrets with `NEXT_PUBLIC_`.
- Links must pass `isSafeUrl`/`safeUrl` (http(s) only). Avatars are image data URLs no larger than 400KB (`AVATAR_RE`).
- Don't print or commit `.env.local` values.
