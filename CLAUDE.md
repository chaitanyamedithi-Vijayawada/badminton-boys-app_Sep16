# CourtCrew (Badminton Boys club app)

A PWA that runs a ~28-player badminton club in Langley/Surrey, BC: weekly
RSVPs, waitlists, match scheduling, a shared wallet for court costs, admin
finance tools, push notifications and a tournament winners board.

- **App name:** CourtCrew. **Club name:** Badminton Boys (still used in emails,
  PDFs and session names).
- **Live:** https://badmintonboys.net
- **Owner / developer:** the repo owner. Club admins change over time; they are
  managed in the Admin tab, never named in code.

## Stack

- React 18 + TypeScript + Vite + Tailwind, installable PWA (vite-plugin-pwa).
- Supabase (Postgres + Edge Functions on Deno). Project ref: `xiewyjefyuwumnznbftr`.
- OneSignal web push (app id `d4b596d7-2437-46e4-b883-cf06b43bc590`).
- Resend for email, Sentry for errors.
- Hosting: **Netlify serves badmintonboys.net today** (DNS is at Netlify).
  Vercel project `badmintonboys` also builds every branch; branch builds are the
  test links. The domain has not been moved to Vercel yet.

## Commands

```bash
cp .env.example .env   # then paste the anon key from Supabase → Project Settings → API
npm install
npm run dev        # local dev
npm run typecheck  # 3 pre-existing errors are expected; don't add new ones
npm run build
npm test           # vitest, all tests must pass
```

## Layout

- `src/tabs/` one file per bottom-nav tab (Home, Players, Fees, History,
  Admin, Cup = TournamentTab, Stretch = ExercisesTab, Match).
- `src/context/AppContext.tsx` shared state, data loading, login.
- `src/lib/` pure logic: `sessionMath`, `waitlist`, `matchScheduler`,
  `tournament`, `cutoff`, `notifications`, `passkeys`, `avatar`.
- `supabase/functions/` all deployed edge functions (synced Nov 2026), plus
  `account` (Dec 2026: native push registration + Delete my account).
  `supabase/config.toml` records each one's `verify_jwt` setting; keep it in
  step when deploying. Deploy with
  `supabase functions deploy <name> --project-ref xiewyjefyuwumnznbftr`.
  `copy-warmups` is retired (returns 410). Cron jobs call `session-reminders`,
  `waitlist-notify`, `finalize-extra-sessions` and `finalize-regular-sessions`.
- `supabase/migrations/` recent migrations (older schema was made by hand).

## How we work

- Inspect first, plan, then change. Ask the owner before anything that touches
  money, deletes data, or messages the whole club.
- Feature work goes on a `feature/*` branch, gets checked on its Vercel preview
  link, and is merged to `main` only after the owner approves. Small layout
  fixes can go straight to `main`.
- Pushing `main` deploys to production automatically.
- Commit messages: conventional style (`feat(scope): ...`, `fix: ...`).

## Things to be careful with

- **Money.** Balances are the sum of the `transactions` table per player.
  Types: `top_up`, `match_charge`, `misc_charge`, `adjustment`. Fix data with a
  new correcting row, not by editing old ones, unless removing a true duplicate.
  Court hours remaining = sum of `court_payments.hours_purchased` minus
  `completed_sessions.courts_count * session_hours`.
- **Play days are a setting.** Weekly sessions live in `settings.play_days`
  (JSON, edited in Admin → Play days) and `settings.club_timezone`; with
  nothing saved the club keeps Sat 7–9 AM + Wed 6–8 PM in Vancouver time. All
  date logic is in `src/lib/schedule.ts`, copied word for word to
  `supabase/functions/_shared/schedule.ts` (a test checks they match). The
  `day` column holds the session id: the weekday name, or `saturday-2` /
  `saturday-3` for extra sessions on the same weekday. Week keys stay "the
  Saturday ending the Sun–Sat week". Never hardcode weekdays.
- **Club Fund** (Wallet → Club Fund, `src/lib/clubFund.ts`): money in = real
  top-ups (reversal/opening rows skipped); money out = `court_payments` +
  `misc_charges` (category `birdies`/`other`). `paid_by` NULL means the fund
  holder (`settings.fund_manager`) paid; a member who pays gets a linked
  `adjustment` credit. Fund holder position = money in − what they paid.
  Birdie/other costs split across active players except the `settings.treasurer`
  account. Other members' balances are shown to admins only.
  "Running low" is one rule everywhere (`src/lib/lowBalance.ts`, same as the
  reminder emails): `settings.low_balance_threshold` (default $10), archived
  players, fund holder and treasurer left out. `min_vote_balance` is separate:
  it blocks RSVPs.
- **Courts per session.** `src/lib/waitlist.ts` (copied to `_shared`) decides
  courts, waitlist and who is charged. Courts open as players join, but never
  past the courts booked for that play day (`settings.courts_booked_<day>`, 0 =
  no limit; days not saved yet use the older single `courts_booked`); "Approve Court N" on Home
  saves `courts_confirmed_<week>_<day>` (total courts) for that session only.
  Guests queue by their own `added_at` inside `guests.friends` (a host's guests
  share one row); older ones use the row's `created_at`.
  Deploy `finalize-regular-sessions` and `waitlist-notify` with any change.
- **Extra-session charges have no `session_id`**; they're matched by note:
  `Extra Session — <title> · <date>`.
- **Confirm/reject of payments and transfers** must only act on rows still
  `pending` (prevents double credit). A trigger also makes confirmed/rejected
  rows final (`request_status_is_final`).
- **RSVP window (server).** Trigger `zz_rsvps_enforce_window` on `rsvps` (per group): for
  players, voting closes 24 h before the session, Going players can't drop out
  after the Play days cancel-by, and `voting_locked_<day>` blocks changes.
  Unlocked admins and service-role jobs are exempt. Keep it in step with
  `src/lib/schedule.ts` / `cutoff.ts`.
- **Notification links** must point to `https://badmintonboys.net`, never a
  `*.netlify.app` / `*.vercel.app` address (send-notification rewrites them).
  Combining several `player_name` tag filters with OR in one push did not
  deliver; send one push per player, or use the `is_admin` tag for admins.
  A push to one player can carry `kind` (`reminder`, `cancel_by`, `waitlist`,
  `low_balance`, `payment`, see `src/lib/alertPrefs.ts`, copied to `_shared`);
  send-notification skips it if that player turned the alert off
  (`players.notify_prefs`, Profile → Notifications → Choose alerts).
  `session-reminders` sends the day-before reminder and the cancel-by alert
  (2 h before the cutoff).
- **Face ID login = passkeys** (`passkey-auth` function, `player_passkeys`
  table, server-only). The relying party is `badmintonboys.net`; changing the
  domain would orphan everyone's passkeys.
  Admins can also unlock admin mode with Face ID (`admin-*` actions in
  passkey-auth): turned on per device with the admin PIN, which marks that
  passkey `admin_unlock`; changing the admin PIN clears every mark. The admin
  PIN check itself lives in `_shared/security.ts` (`checkAdminPin`).
- **Login sessions.** pin-auth / passkey-auth return a real Supabase Auth
  session (one auth user per player, linked in `player_auth`). The single
  client in `src/lib/supabase.ts` (storage key `cc-auth`) carries it on every
  database, storage and function call; logged out it falls back to anon.
- **Table rules (RLS).** Logged-in players (`authenticated`) read club data
  and write only their own RSVPs/attendance/guests/sign-ups, profile fields
  (trigger `players_limit_self_update`) and pending payment/transfer requests.
  Unlocked admins (`is_unlocked_admin()`) manage everything. Phase A
  (migration `20261130000000`) adds these next to the old anon rules; phase B
  (`supabase/rls/phase_b_switch.sql`, undo `phase_b_undo.sql`) removes anon
  access. Test changes with `supabase/rls/tests/run.sh` on a local Postgres.
- **Scheduled jobs** send `x-cron-secret` from Vault (`cron_secret`); the
  functions check it with `is_cron_secret()` via `refuseUnlessTrusted`.
- **Admins** are listed server-side in `admin_players`, the only source of
  truth. Unlocked admins add/remove them in the Admin tab via the
  `set_player_admin` RPC (keeps at least one; removal ends their unlock);
  a trigger mirrors the list into `players.role`, which the app reads as
  `adminNames`. Never hardcode admin names; the fund holder and payment
  recipient are settings (`fund_manager`, `payment_recipient_*`). Admin mode needs an admin login AND the admin PIN; unlocking writes
  `admin_unlocks` (12 h). `_shared/security.ts` has `getCaller` /
  `isTrustedAdmin` for functions.
- **PINs** are PBKDF2-hashed (`pbkdf2$...`); old SHA-256 hashes still verify
  and are upgraded on the next login. PIN checks are rate-limited everywhere.
- **Forgot PIN.** Players reset their own PIN with a 6-digit code emailed by
  `pin-auth` (`reset-request` / `reset-confirm`; codes hashed in the
  server-only `pin_reset_codes`, 15 min, 5 tries, 3 codes an hour). A player
  with no PIN but an email on file must use a code for their first PIN too
  (`setup-start`). PINs are 4 or 6 digits; `players.pin_length` tells the
  keypad which (null = 4).
- **Guest demo mode.** "Try the demo" on the welcome screen sets
  `localStorage['cc-demo']`; `src/lib/supabase.ts` then builds a stand-in
  client (`src/lib/demo/client.ts`) over fictional in-memory data
  (`src/lib/demo/seed.ts`). No real client, no fetches to Supabase, no
  OneSignal (index.html). New query-builder methods used by the app must be
  added to the stand-in client too (tests in `__tests__/demo.test.ts`).
- **Function-to-function calls** use the service role key; send-notification
  and send-email refuse the anon key.
- **Anon access is off** (phase B, live Dec 4 2026). Logged out, the app can
  only call `login_names(club)`, `club_name_of(club)` and `club_by_invite(code)`.
  Don't add new anon rules.

## Groups (multi-club, live Dec 4 2026)

- The UI says **"group"**; code and tables say `club`. Every club table has
  `club_id` (club #1 = Badminton Boys, `00000000-0000-0000-0000-000000000001`,
  plan `pro`). Settings, names, RSVP/attendance keys and admin unlocks are
  unique per club. RLS limits members and admins to their own clubs
  (`my_memberships()`, `my_club_ids()`, `is_unlocked_admin(club)`).
- App: `src/lib/clubScope.ts` (copied to `_shared`) scopes every query to the
  current club and sends `X-Club-Id` to functions; logged out it uses the last
  club this device used. Functions read the club from that header
  (`getCaller`, `loginClubId`); cron jobs loop over all clubs.
- Accounts: one auth user per person across clubs (`player_auth` per club,
  `account_emails`). Email-code sign-in is `account-auth`; after it, Home
  offers a PIN and Face ID (`QuickSignInOffer`, pin-auth `set-own`).
- Onboarding RPCs: `create_club`, `join_club(code, name)`, `club_invite`,
  `new_invite_code`. Free plan = `free_player_cap()` (8) active players;
  RSVPs open at `min_players_to_play()` (4). Paid plan will be "Group Pro".
- Push: OneSignal login = auth user id, tags `club_<id>` / `admin_<id>`.
- Migrations 20261211–20261217 (+ `20261217100000` fix); undo scripts and
  tests in `supabase/rls/`. Pre-release backup: schema `backup_20261204`.
- Supabase MCP writes ask an approval that doesn't reach the owner in project
  threads: hand SQL to the owner for the SQL editor. Function deploys run on
  the owner's PC (`npx.cmd supabase functions deploy --project-ref ...`).

## iOS + Android apps (Capacitor 8)

- `capacitor.config.ts`, native projects in `ios/` (Swift Package Manager, no
  CocoaPods) and `android/` (API 36, Play's minimum for new apps). The app opens the live site (`server.url`), so web deploys reach
  it at once; `CAP_BUNDLED=1 npx cap sync` ships `dist/` instead (breaks passkeys).
- Native-only code lives in `src/lib/native.ts` / `nativePush.ts` and must be a
  no-op on the web. The web OneSignal SDK is skipped inside the app; native
  push tokens are linked to the player by the `account` function with the same
  login id and tags as the web SDK.
- Builds run on Codemagic (`codemagic.yaml`, manual triggers: iOS → TestFlight,
  Android → Play closed testing). Owner steps: `docs/ios/SETUP.md`,
  `docs/android/SETUP.md`; listings: `docs/ios/APP_STORE_LISTING.md`,
  `docs/android/PLAY_LISTING.md`. Android push needs `google-services.json`.
- Invite links `https://badmintonboys.net/join/<code>` open the app
  (applinks entitlement, Android intent filter, `joinPathFrom` in native.ts).
- Multi-club shipped Dec 4 2026, so public review is no longer blocked by it.

## Open to-dos

- Move badmintonboys.net DNS to Vercel (flip redirect so `www` → apex).
- About half the players have no working push subscription (installed from the
  old netlify.app address); they need to reinstall from badmintonboys.net.
- `.github/workflows/main.yml` deploys an unused GitHub Pages copy and fails
  intermittently; candidate for removal.
- The live tournament screen in the Cup tab is hidden behind
  `SHOW_LIVE_TOURNAMENT` in `TournamentTab.tsx`.
