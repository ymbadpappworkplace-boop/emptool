<<<<<<< HEAD
# FutureGen Flow

```
npm install
npm run dev     # http://localhost:3000
```

The first admin is created by `npm run db:setup`; it asks for the admin email and password. No password is stored in the code. Admin can then create employees from the Employees tab.

Data is stored in **Supabase (Postgres)**. Session cookies are still signed by the app, so keep `AUTH_SECRET` set in production.

## Supabase setup

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste `supabase/schema.sql`, and run it. This creates the tables, indexes, RLS lockdown, and service_role grants.
3. Connect the project from this folder:
   ```
   npm run db:setup
   ```
   Paste the **Project URL** and the **secret/service_role** key when prompted. The script writes `.env.local`, checks the connection, and creates the first admin (it asks for the admin email and password).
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

### Admin password

The admin password is never stored in the repo. It is entered once during `npm run db:setup`, hashed with SHA-256, and saved in the `users` table.

To change or reset it:
```
npm run admin:password
```

For automation, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (or `ADMIN_PASSWORD_HASH`) in `.env.local` before running `db:setup` / `admin:password`. Remove `ADMIN_PASSWORD` afterwards.

### Profiles & photos

- Every user has **My profile** in the sidebar (employees and admins).
- Users can change their name and upload a profile photo. Photos are resized in the browser to 256px and stored in `users.avatar` as a small data URL (no Storage bucket needed).
- Admins can open **Employees → Details** to edit an employee's name, email, password, and photo.
- If you added Supabase before this feature, run this once in the SQL Editor (or re-run `supabase/schema.sql`, which is idempotent):
  ```sql
  alter table public.users add column if not exists avatar text;
  ```


### Notes

- Only the server-side API route (`app/api/[...r]/route.js`) talks to Supabase, through `lib/db.js`. The service-role key must stay in `.env.local` / your hosting provider's server env vars.
- Tables are locked down with RLS; the service-role key bypasses RLS. Add explicit policies if you later query Supabase from the browser with the anon key.
- Supabase/PostgREST returns at most 1000 rows per request by default. If the workspace grows past that, raise **Project Settings → API → Max rows** or paginate the `state` query.

## Deploying to Vercel

1. Push the code to GitHub — Vercel only deploys what is committed. The old JSON-file version cannot work on Vercel because the deployment filesystem is read-only.
2. In **Vercel → Project → Settings → Environment Variables**, add for Production (and Preview):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `AUTH_SECRET`
3. **Redeploy** after adding the variables (Vercel does not pick them up in existing deployments).
4. Run `supabase/schema.sql` in the Supabase project that the Vercel env vars point to.
5. Check `https://your-app.vercel.app/api/health` — it reports which env vars are present, the key type, and whether the `users` table is reachable (without exposing any secret values).

If login fails on Vercel, the page shows the API error message. The usual causes are: env vars missing/typo'd, the anon key used instead of the service-role key, the schema not applied, or the deployment not being redeployed after the env change.


## v2 features
Teams · team tasks · announcements · meetings · reminders · notification centre (+ browser alerts) · idle detection (10 min) · kanban board · CSV export · weekly chart.
=======

>>>>>>> ac1b04a0efef1520c237ff68d2c5d2d4bc27bd38
