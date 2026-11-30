-- Face ID / fingerprint unlock for admin mode.
--
-- An admin turns it on once per device by entering the admin PIN and then
-- Face ID; the passkey that signed is marked admin_unlock = true. After that,
-- passkey-auth unlocks admin mode (admin_unlocks, same 12 h as the PIN) when
-- one of the caller's marked passkeys signs a fresh challenge AND the caller
-- is still in admin_players. Changing the admin PIN clears every mark.
--
-- Additive and server-only: both tables already have RLS on with no policies.

alter table public.player_passkeys
  add column if not exists admin_unlock boolean not null default false;

alter table public.passkey_challenges
  drop constraint if exists passkey_challenges_kind_check;
alter table public.passkey_challenges
  add constraint passkey_challenges_kind_check
  check (kind in ('register', 'login', 'admin_enable', 'admin_unlock'));
