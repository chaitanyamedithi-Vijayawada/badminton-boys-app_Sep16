-- Self-service PIN reset by emailed code, and 4- or 6-digit PINs.
-- Additive: safe to apply before the app and pin-auth changes ship.

-- 1. How many digits the player's PIN has (4 or 6), so the keypad knows when
--    the PIN is complete. Null = an older PIN, which is always 4 digits.
--    Readable on the login screen; only pin-auth (service role) writes it,
--    since anon/authenticated get no UPDATE grant on this column.
alter table public.players add column if not exists pin_length smallint
  check (pin_length in (4, 6));
grant select (pin_length) on public.players to anon, authenticated;

-- 2. One-time reset codes. Server-only: the browser can't read or write it.
--    code_hash is null when the player has no email (we still count the
--    request so the rate limit doesn't reveal who has an email on file).
create table if not exists public.pin_reset_codes (
  player_id    uuid primary key references public.players(id) on delete cascade,
  code_hash    text,
  expires_at   timestamptz,
  attempts     integer not null default 0,
  send_count   integer not null default 0,
  window_start timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
alter table public.pin_reset_codes enable row level security;
revoke all on public.pin_reset_codes from anon, authenticated;

-- 3. Uses up one guess on a player's reset code, in a single statement, so
--    many guesses sent at once can't get past the 5-try limit. Returns the
--    code's hash, or null when there is no live code or no tries are left.
create or replace function public.take_pin_reset_attempt(p_player uuid) returns text
language sql security definer set search_path = '' as $$
  update public.pin_reset_codes
     set attempts = attempts + 1
   where player_id = p_player
     and code_hash is not null
     and expires_at > now()
     and attempts < 5
  returning code_hash;
$$;
revoke execute on function public.take_pin_reset_attempt(uuid) from public, anon, authenticated;
grant execute on function public.take_pin_reset_attempt(uuid) to service_role;
