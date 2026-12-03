-- Per-player choice of push alerts (Profile → Notifications → Choose alerts).
-- JSON like {"reminder": false}; a missing key means the alert is on.
-- send-notification reads it when a push names its alert kind.
-- Players can already edit their own row (players_limit_self_update only
-- blocks name, skill, role, archived, pin), so no new rule is needed.
alter table public.players
  add column if not exists notify_prefs jsonb not null default '{}'::jsonb;

-- players uses column-level grants, so a new column needs its own. Logged-in
-- players only; no new anon access.
grant select (notify_prefs), update (notify_prefs) on public.players to authenticated;
