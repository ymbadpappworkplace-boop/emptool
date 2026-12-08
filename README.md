# FutureGen Flow

```
npm install
npm run dev     # http://localhost:3000
```

The first admin is created by `npm run db:setup`; it asks for the admin email and password. No password is stored in the code. Admin can then create employees from the Employees tab.

Data is stored in **Supabase (Postgres)**. Session cookies are signed by the app, so `AUTH_SECRET` must be set in production.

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
- Length limits enforced by the database (see below). A limit is skipped with a notice if existing rows already exceed it, so old data never blocks the app.

### Admin password

The admin password is never stored in the repo. It is entered during `npm run db:setup`, hashed with salted **scrypt**, and saved in the `users` table.

To change or reset it:
```
npm run admin:password
```

For automation, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (or `ADMIN_PASSWORD_HASH`) in `.env.local` before running `db:setup` / `admin:password`. Remove `ADMIN_PASSWORD` afterwards.

### Profiles & photos

- Every user has **My profile** in the sidebar (employees and admins).
- Users can change their name and upload a profile photo. Photos are resized in the browser to 256px and stored in `users.avatar` as a small data URL (no Storage bucket needed).
- Admins can open **Employees → Details** to edit an employee's name, email, password, and photo.

## Validation

All forms share one set of rules in `lib/validation.js`. The browser uses them for instant feedback (counters and inline errors), and the API checks the same rules again before writing anything.

| Field | Limit |
| --- | --- |
| Person name, team name | 40 characters |
| Email | 40 characters, valid format, stored lowercase |
| Password | 8–128 characters |
| Report title / announcement title / task title / meeting title | 150 characters |
| Report details / announcement message / task description / leave reason | 750 characters |
| Reminder | 150 characters |
| Meeting link | must be `http://` or `https://` |

To change a limit, edit `LIMITS` in `lib/validation.js` (and the matching line in `supabase/schema.sql`).

Form UI lives in `components/`:

- `form.js` — `useForm` hook, `TextInput`, `TextArea` (grows with its content, no manual resize handle), `SelectField`, `FormCard`, `MemberPicker`.
- `admin-forms.js`, `employee-forms.js`, `profile-editor.js` — the actual forms, built from those pieces.

## Security

- **Passwords:** salted scrypt with constant-time comparison. Old SHA-256 hashes still work and are upgraded automatically on the next login.
- **Sessions:** HMAC-signed, httpOnly, `SameSite=Lax`, `Secure` in production, and they expire after 7 days. A session is tied to the user's current password, so changing a password signs out that user's other sessions. The server refuses to start without an `AUTH_SECRET` of at least 32 characters in production.
- **Login throttling:** 5 failed attempts per IP and email in 15 minutes. The counter is kept in memory, so on serverless hosting it is per instance. Put a shared limiter (for example Vercel WAF or Upstash) in front of the login route if you need a strict limit.
- **CSRF:** every action is a POST that must come from the same origin with a JSON body. Only the read-only `state` call accepts GET.
- **Authorisation:** admin actions are checked on the server, and employees can only act on their own tasks, reports, reminders and leave requests.
- **Input:** every field is validated and length-limited on the server, request bodies are capped in size, links only accept http(s), and profile photos must be image data URLs.
- **CSV export** escapes values that start with `=`, `+`, `-` or `@` so spreadsheets do not run them as formulas.
- **Headers:** `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, HSTS, and a CSP that blocks framing and plugins (`next.config.js`).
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

Teams · team tasks · announcements · meetings · reminders · notification centre (+ browser alerts) · idle detection (10 min) · kanban board · CSV export · weekly chart · profiles with photos.
