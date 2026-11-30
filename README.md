# CourtCrew

A free, installable web app (PWA) that runs a badminton club: weekly RSVPs,
waitlists, match scheduling, a shared wallet for court costs, admin finance
tools, push notifications and a tournament winners board.

Nothing about a particular club or person is written in the code. Each club
fills in its own details in the app.

## Set up a new club

1. **Supabase.** Create a project, then apply the files in `supabase/migrations/`
   in order (SQL Editor, or `supabase db push`). Deploy the functions in
   `supabase/functions/` (`supabase functions deploy <name>`), with the
   `verify_jwt` settings recorded in `supabase/config.toml`.
2. **Function secrets** (Supabase → Edge Functions → Secrets):
   - `RESEND_API_KEY`, for email.
   - `ONESIGNAL_APP_ID` and `ONESIGNAL_REST_API_KEY`, for push (optional).
3. **Web app.** Copy `.env.example` to `.env` (or set the same variables on
   your host): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and optionally
   `VITE_ONESIGNAL_APP_ID` and `VITE_SENTRY_DSN`. Then `npm install` and
   `npm run build`.
4. **First player and first admin.** Open the app, add yourself as a player
   and set a PIN. Then make yourself the first admin, once, in the SQL Editor:

   ```sql
   insert into public.admin_players (player_id)
   select id from public.players where name = 'Your Name';
   ```

   From then on admins add or remove admins in the Admin tab.
5. **Club details.** In the Admin tab, fill in **Club Details** (club name,
   town, web address, email sender), the **Payment Recipient** and the
   **Fund Holder**. Set the web address before anyone sets up Face ID: passkeys
   are tied to it.

## Develop

```bash
npm install
npm run dev
npm run typecheck
npm test
```

Database rule tests: `supabase/rls/tests/run.sh` against a local Postgres.
