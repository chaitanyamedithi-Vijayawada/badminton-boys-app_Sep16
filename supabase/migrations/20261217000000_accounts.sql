-- Multi-club, step 4b: one account per person, signed in by email code.
--
-- An account is one Supabase Auth user. New people sign in with a 6-digit
-- code sent to their email (account-auth function); on that device they can
-- then use a PIN or Face ID as before. The same account holds a player row in
-- every club the person joins, so one sign-in covers all their clubs.
-- Existing players are matched by the email already on their player row the
-- first time they use an email code, so they keep their history.
--
-- Also makes the remaining login pieces club-aware:
--   * admin unlocks are per club (an admin of two clubs unlocks each),
--   * Face ID keys belong to a player row (id), not a name,
--   * the logged-out screen lists only one club's names, and only when the
--     device already knows that club (login_names). Anon can no longer read
--     the players table at all.
--
-- Apply together with 20261216000000, after the new app and functions are
-- live. Undo: supabase/rls/accounts_undo.sql

begin;

-- 1. Accounts by email (server-only) -----------------------------------------
create table if not exists public.account_emails (
  email      text primary key check (email = lower(btrim(email)) and position('@' in email) > 1),
  user_id    uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.account_emails enable row level security;
revoke all on public.account_emails from anon, authenticated;

-- Sign-in codes: hashed, 15 minutes, 5 tries, 3 sends an hour per email.
create table if not exists public.account_codes (
  email        text primary key,
  code_hash    text,
  expires_at   timestamptz,
  attempts     integer not null default 0,
  send_count   integer not null default 0,
  window_start timestamptz not null default now()
);
alter table public.account_codes enable row level security;
revoke all on public.account_codes from anon, authenticated;

-- Uses one try; returns the hash only while the code is live.
create or replace function public.take_account_code_attempt(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_hash text;
begin
  update public.account_codes set attempts = attempts + 1
   where email = lower(btrim(p_email)) and code_hash is not null
     and expires_at > now() and attempts < 5
  returning code_hash into v_hash;
  return v_hash;
end $$;
revoke all on function public.take_account_code_attempt(text) from public, anon, authenticated;

-- 2. Admin unlocks per club -------------------------------------------------
alter table public.admin_unlocks drop constraint if exists admin_unlocks_pkey;
alter table public.admin_unlocks add primary key (user_id, club_id);

-- 3. Face ID keys belong to a player row --------------------------------------
alter table public.player_passkeys add column if not exists player_id uuid
  references public.players(id) on delete cascade;
update public.player_passkeys k set player_id = p.id
  from public.players p
 where k.player_id is null and p.name = k.player_name
   and p.club_id = (select id from public.clubs order by created_at limit 1);
create index if not exists player_passkeys_player_id_idx on public.player_passkeys (player_id);
-- Challenges are keyed by the player's id from now on (stored as text in the
-- old column; rows live two minutes, so nothing needs moving).

-- 4. Logged-out name list, one club at a time ------------------------------------
drop policy if exists "login screen names" on public.players;
revoke select on public.players from anon;

create or replace function public.login_names(p_club uuid)
returns table (id uuid, name text, emoji text, avatar_url text, archived boolean, has_pin boolean, pin_length smallint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.emoji, p.avatar_url, p.archived, p.has_pin, p.pin_length
  from public.players p
  where p.club_id = p_club and coalesce(p.archived, false) = false
  order by p.name
$$;
revoke all on function public.login_names(uuid) from public;
grant execute on function public.login_names(uuid) to anon, authenticated;

-- The club's name for the logged-out screen (same "you know the id" rule).
create or replace function public.club_name_of(p_club uuid) returns text
language sql stable security definer set search_path = '' as $$
  select name from public.clubs where id = p_club
$$;
revoke all on function public.club_name_of(uuid) from public;
grant execute on function public.club_name_of(uuid) to anon, authenticated;

commit;
