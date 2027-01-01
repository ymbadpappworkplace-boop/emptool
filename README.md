# FutureGen Flow

```
npm install
npm run dev     # http://localhost:3000
```

The first admin is created by `npm run db:setup`; it asks for the admin email and password. No password is stored in the code. Admin can then create employees from the Employees tab.

Data is stored in **Supabase (Postgres)**. Sessions are stored server-side and keyed with `AUTH_SECRET`, so it must be set in production.

## Supabase setup

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste `supabase/schema.sql`, and run it. This creates the tables, indexes, length limits, RLS lockdown, and service_role grants.
3. Connect the project from this folder:
   ```
   npm run db:setup
   ```
   Paste the **Project URL** and the **secret/service_role** key when prompted. The script writes `.env.local` (including a random `AUTH_SECRET`), checks the connection, and creates the first admin.
   Non-interactive variant:
   ```
   npm run db:setup -- --url https://xxxx.supabase.co --key sb_secret_...
   ```
4. If you have an existing `data/db.json`, import it once:
   ```
   npm run db:import
   ```
   The old JSON file is left untouched.
5. Start the app:
   ```
   npm run dev
   ```

### Upgrading an existing database

`supabase/schema.sql` is idempotent, so you can re-run all of it in the SQL Editor after pulling new code. The current version adds:

- `reports.title` — reports now have a title.
- `projects` table and `tasks.project_id` — the Projects feature. Until this is applied the app runs with no projects, and creating one fails with a database error.
- Length limits enforced by the database (see below). A limit is skipped with a notice if existing rows already exceed it, so old data never blocks the app.
- `sessions` and `audit` tables — server-side sessions and the security audit log. Until it is applied, sign-in falls back to signed cookies that logout cannot revoke (the server log warns about it), so re-run the schema when you deploy this version. Everyone has to sign in again once after the upgrade.

### Admin password

The admin password is never stored in the repo. It is entered during `npm run db:setup`, hashed with salted **scrypt**, and saved in the `users` table.

To change or reset it:
```
npm run admin:password
```

For automation, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (or `ADMIN_PASSWORD_HASH`) in `.env.local` before running `db:setup` / `admin:password`. Remove `ADMIN_PASSWORD` afterwards.

### DGM account

There is one DGM (Deputy General Manager) account, with its own sign-in like the admin's. It is not created or edited in the admin page. Create it, or later change its email, name or password, with:
```
npm run dgm:setup -- --email dgm@futuregen.com
```
The script asks for the password at a hidden prompt (at least 8 characters and not a weak or common password; use 12 or more, since the DGM manages other people's work), hashes it with scrypt and signs the DGM out everywhere when an existing account changes. `--name` sets the display name. For automation, set `DGM_EMAIL`, `DGM_NAME` and `DGM_PASSWORD` (or `DGM_PASSWORD_HASH`) for that one command, and don't leave `DGM_PASSWORD` in a file. Re-run `supabase/schema.sql` first: it allows the `dgm` role and makes sure only one DGM can exist.

### Profiles & photos

- Every user has **My profile** in the sidebar (employees and admins).
- Users can change their name and upload a profile photo. Photos are resized in the browser to 256px and stored in `users.avatar` as a small data URL (no Storage bucket needed).
- Admins can open **Employees → Details** to edit an employee's name, email, password and photo. The DGM edits their own name and photo; their email and password change only through `npm run dgm:setup`.

### Roles

- **Admin** (`/admin`): manages people, teams, projects, tasks, leave, announcements and meetings.
- **Employee** (`/dashboard`): their own tasks, timer, reports, leave, reminders and team.
- **DGM, Deputy General Manager** (`/dgm`): one dedicated account (see *DGM account* above) that signs in on the same login page. Next to the admin, the DGM:
  - **Assigns and manages tasks:** creates tasks for people or teams, and edits, reassigns or deletes anyone's tasks.
  - **Approves leave:** decides, edits and deletes leave requests, seeing the person's tasks due while they'd be away and who else is off.
  - **Runs meetings and announcements:** schedules, edits and cancels meetings; publishes, edits and deletes announcements.
  - **Command center:** who is working right now, company hours for the last 7 days, the task pipeline, top contributors, at-risk tasks, pending leave, live activity and who's away.
  - **People:** a progress card for every employee, with a drawer showing their day, open tasks and recent reports, and a button to assign them a task. Exports to CSV.
  - **Portfolio:** every project's pipeline, hours and people.
  - **My work** and **My impact:** the DGM's own tasks and timer (assigned by the admin), a 12-week contribution map, weekly hours, time by project, on-time delivery and milestones.
  - **Notes** and **Files:** private to the DGM. Plus reminders, daily reports and leave requests like an employee.

  People, teams and projects stay with the admin, and so do the DGM's own tasks and leave: the DGM cannot assign, edit or approve them. Every DGM management action is in the audit log. Notes and files need the current `supabase/schema.sql`; until you re-run it they stay switched off.

## Validation

All forms share one set of rules in `lib/validation.js`. The browser uses them for instant feedback (counters and inline errors), and the API checks the same rules again before writing anything.

| Field | Limit |
| --- | --- |
| Person name, team name, project name | 40 characters |
| Email | 40 characters, valid format, stored lowercase |
| Password | 8–64 characters (12 minimum for the admin, set by the CLI). Common passwords, one repeated character, and passwords containing the account's email name or name are refused (`lib/password-policy.mjs`) |
| Report title / announcement title / task title / meeting title | 150 characters |
| Report details / announcement message / task description / project description / meeting description / leave reason | 750 characters |
| Reminder | 150 characters |
| Meeting link | must be `http://` or `https://` |
| Task supervisors | up to 10 employees per task (checked by the API only) |
| DGM note | title 150 characters, text 5000 characters; up to 200 notes |
| DGM file | name 150 characters, 2 MB per file, up to 40 files and 50 MB in total (checked by the API) |

To change a limit, edit `LIMITS` in `lib/validation.js` (and the matching line in `supabase/schema.sql`).

Form UI lives in `components/`:

- `form.js` — `useForm` hook, `TextInput`, `TextArea` (grows with its content, no manual resize handle), `SelectField`, `FormCard`, `MemberPicker`.
- `admin-forms.js`, `employee-forms.js`, `profile-editor.js` — the actual forms, built from those pieces.

## Security

- **Passwords:** salted scrypt (N=2^14, r=8, p=5, the OWASP-recommended equivalent of N=2^17 that needs only 16 MB per hash) with constant-time comparison. Older hashes, including legacy SHA-256 and the earlier p=1 setting, still work and are upgraded automatically on the next login. Hash parameters read back from the database are bounds-checked. Weak passwords are refused (see Validation).
- **Sessions:** stored server-side in the `sessions` table. The cookie holds 256 random bits, and the table stores only an HMAC of it keyed with `AUTH_SECRET`, so a leaked table or backup can't be replayed. Logout deletes the session, so a copied cookie stops working too. Changing an employee's password or email, deleting them, or running `npm run admin:password` ends all of that user's sessions. Each sign-in gets a new session id. A user can have at most 10 sessions, after which the oldest ends. Cookies are httpOnly, `SameSite=Strict`, `Secure` in production (named `__Host-sid` there, so a sibling subdomain can't plant one), and expire after 7 days. The server refuses to start without an `AUTH_SECRET` of at least 32 characters in production.
- **Throttling:** 5 failed logins per IP + email and 20 per email (from any IP, so a forged `X-Forwarded-For` header doesn't help) in 15 minutes. Login is also capped at 30 requests per IP and 300 in total per minute, so forged addresses can't turn scrypt into a CPU exhaustion attack. Signed-in users get 240 requests per minute, plus lower per-action budgets for actions that create rows or notify others (`ACTION_LIMITS` in the API route). Unauthenticated API calls are limited to 60 per IP per minute and the health check to 30. Counters are in memory, so on serverless hosting they are per instance. Put a shared limiter (for example Vercel WAF or Upstash) in front of the API if you need a strict global limit. Note the per-email limit means someone can lock a known email out of signing in for up to 15 minutes.
- **Lockout alerts:** when a real account hits the per-email limit, every admin gets a "Possible password guessing" notification.
- **Audit log:** sign-ins (successful, failed and locked), sign-outs, refused admin actions, and every admin or profile change are written to the `audit` table with the actor, target and client IP. Passwords and photos are never logged. Rows are kept for 180 days. Read it in the Supabase Table Editor.
- **CSRF:** every action is a POST that must come from the same origin (`Origin` and `Sec-Fetch-Site` are checked) with a JSON body. Only the read-only `state` call accepts GET, and the `SameSite=Strict` cookie is never sent cross-site.
- **Authorisation:** admin actions are checked on the server, and employees can only act on their own tasks, breaks, reports, reminders and leave requests. The DGM can read everyone's progress and may use a fixed list of admin actions (tasks, leave decisions, meetings and announcements), never on their own tasks or leave; people, teams and projects are admin-only. Stored files are served only to their owner, as downloads; only raster images are previewed, never SVG.
- **Input:** every field is validated and length-limited on the server, and reminders are capped at 50 pending per user. Links only accept http(s). Profile photos must be PNG, JPEG, WebP or GIF data URLs whose bytes really start with that format's signature. Request bodies are capped while they are read: 4 KB for sign-in, 600 KB for the two photo routes, about 2.8 MB for a DGM file upload, and 64 KB for everything else. The caller is identified before any body is read.
- **CSV export** escapes values that start with `=`, `+`, `-` or `@` so spreadsheets do not run them as formulas.
- **Content-Security-Policy:** pages get a strict, per-request nonce policy from `proxy.js` with `'strict-dynamic'` and no `'unsafe-inline'` for scripts, so injected markup cannot run even if a bug lets it through. Pages therefore render per request (`await connection()` in `app/layout.js`). API responses get `default-src 'none'`.
- **Headers:** `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, HSTS, COOP/CORP `same-origin`, `Origin-Agent-Cluster`, a tight `Permissions-Policy`, and `X-Robots-Tag: noindex` (`next.config.js`). API responses are `Cache-Control: no-store`.
- **Database:** RLS is on with no policies, and `anon`/`authenticated` have no table privileges at all. Re-run `supabase/schema.sql` to apply this and the new enum checks.
- **Housekeeping:** notifications older than 30 days, spent reminders older than 7 days, expired sessions and audit rows older than 180 days are deleted by the periodic sweep.
- **Dependencies:** Next.js 16.5.1 (`npm audit` reports 0 vulnerabilities). The image optimizer is disabled because the app doesn't use it. Run `npm audit` regularly.
- **Errors:** in production the API returns a generic message for unexpected errors. Details are only shown in development.

## Notes

- Only the server-side API route (`app/api/[...r]/route.js`) talks to Supabase, through `lib/db.js`. The service-role key must stay in `.env.local` / your hosting provider's server env vars.
- Tables are locked down with RLS; the service-role key bypasses RLS. Add explicit policies if you later query Supabase from the browser with the anon key.
- Supabase/PostgREST returns at most 1000 rows per request by default. If the workspace grows past that, raise **Project Settings → API → Max rows** or paginate the `state` query.

## Deploying to Vercel

1. Push the code to GitHub — Vercel only deploys what is committed.
2. In **Vercel → Project → Settings → Environment Variables**, add for Production (and Preview):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `AUTH_SECRET` (at least 32 random characters)
   - `HEALTH_TOKEN` (optional, see below)
3. **Redeploy** after adding the variables (Vercel does not pick them up in existing deployments).
4. Run `supabase/schema.sql` in the Supabase project that the Vercel env vars point to.
5. Check `https://your-app.vercel.app/api/health`. In production it only returns `{ "ok": true|false }`. For full diagnostics (which env vars are present, the key type, and whether the `users` table is reachable — never the secret values), set `HEALTH_TOKEN` and send it as a header:
   ```
   curl -H "x-health-token: $HEALTH_TOKEN" https://your-app.vercel.app/api/health
   ```

If login fails on Vercel, the usual causes are: env vars missing or misspelled, the anon key used instead of the service-role key, `AUTH_SECRET` missing or too short, the schema not applied, or the deployment not being redeployed after the env change. The Vercel function logs show the underlying error.

## Features

Teams · team tasks · announcements · meetings · reminders · notification centre (+ browser alerts) · idle detection (10 min without mouse or keyboard use, anywhere on the computer in Chrome/Edge, then a 2-minute "Still working?" prompt) · kanban board · CSV export · weekly chart · profiles with photos.
