-- Per-player table rules, phase A (additive).
--
-- Adds rules for logged-in players (the `authenticated` role, i.e. a session
-- from pin-auth / passkey-auth). The existing `anon` rules stay in place, so
-- older app builds and players who haven't logged in again keep working.
-- Phase B (supabase/rls/phase_b_switch.sql) later removes the anon rules.
--
--   Logged-in player: reads what the app shows; writes only their own RSVPs,
--     attendance, guests, extra-session sign-ups, profile fields and pending
--     payment/transfer requests.
--   Unlocked admin (admin_players + admin PIN within 12 h): everything.

-- ── Who is calling? ──────────────────────────────────────────────────────────
create or replace function public.current_player_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select pa.player_id from public.player_auth pa where pa.user_id = auth.uid()
$$;

create or replace function public.current_player_name() returns text
language sql stable security definer set search_path = '' as $$
  select p.name from public.players p
  join public.player_auth pa on pa.player_id = p.id
  where pa.user_id = auth.uid()
$$;

create or replace function public.is_unlocked_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admin_unlocks u
    join public.player_auth pa on pa.user_id = u.user_id
    join public.admin_players ap on ap.player_id = pa.player_id
    where u.user_id = auth.uid() and u.expires_at > now()
  )
$$;

-- Same rule as avatarPathFor() in src/lib/avatar.ts.
create or replace function public.current_avatar_path() returns text
language sql stable security definer set search_path = '' as $$
  select trim(both '_' from regexp_replace(lower(p.name), '[^a-z0-9]+', '_', 'g')) || '.jpg'
  from public.players p join public.player_auth pa on pa.player_id = p.id
  where pa.user_id = auth.uid()
$$;

revoke all on function public.current_player_id() from public, anon;
revoke all on function public.current_player_name() from public, anon;
revoke all on function public.is_unlocked_admin() from public, anon;
revoke all on function public.current_avatar_path() from public, anon;
grant execute on function public.current_player_id() to authenticated;
grant execute on function public.current_player_name() to authenticated;
grant execute on function public.is_unlocked_admin() to authenticated;
grant execute on function public.current_avatar_path() to authenticated;

-- ── Reads: logged-in players see what the app shows today ────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'attendance','broadcast_messages','completed_sessions','court_payments',
    'extra_session_guests','extra_session_rsvps','extra_sessions','guests',
    'messages','misc_charges','payments','player_transfers','players','rsvps',
    'tournament_matches','tournament_teams','tournament_winners','tournaments',
    'transactions','warmup_exercises'
  ] loop
    execute format('drop policy if exists "members read" on public.%I', t);
    execute format('create policy "members read" on public.%I for select to authenticated using (true)', t);
  end loop;
end $$;
-- settings: the existing "settings readable except admin secrets" rule
-- already covers logged-in players.

-- ── Admins (unlocked) can manage every club table ────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'attendance','broadcast_messages','completed_sessions','court_payments',
    'extra_session_guests','extra_session_rsvps','extra_sessions','guests',
    'messages','misc_charges','payments','player_transfers','players','rsvps',
    'tournament_matches','tournament_teams','tournament_winners','tournaments',
    'transactions','warmup_exercises'
  ] loop
    execute format('drop policy if exists "admins manage" on public.%I', t);
    execute format('create policy "admins manage" on public.%I for all to authenticated '
      'using ((select public.is_unlocked_admin())) with check ((select public.is_unlocked_admin()))', t);
  end loop;
end $$;

drop policy if exists "admins manage" on public.settings;
create policy "admins manage" on public.settings for all to authenticated
  using ((select public.is_unlocked_admin()) and key <> all (array['admin_pin', 'admin_pin_hash']))
  with check ((select public.is_unlocked_admin()) and key <> all (array['admin_pin', 'admin_pin_hash']));

-- ── A player's own rows ──────────────────────────────────────────────────────
-- RSVPs and attendance (player_name), guests (brought_by).
do $$
declare r record;
begin
  for r in select * from (values
    ('rsvps', 'player_name'),
    ('attendance', 'player_name'),
    ('guests', 'brought_by'),
    ('extra_session_rsvps', 'player_name'),
    ('extra_session_guests', 'brought_by')
  ) as v(tbl, col) loop
    execute format('drop policy if exists "own rows insert" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows update" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows delete" on public.%I', r.tbl);
    execute format('create policy "own rows insert" on public.%I for insert to authenticated '
      'with check (%I = (select public.current_player_name()))', r.tbl, r.col);
    execute format('create policy "own rows update" on public.%I for update to authenticated '
      'using (%I = (select public.current_player_name())) with check (%I = (select public.current_player_name()))',
      r.tbl, r.col, r.col);
    execute format('create policy "own rows delete" on public.%I for delete to authenticated '
      'using (%I = (select public.current_player_name()))', r.tbl, r.col);
  end loop;
end $$;

-- Payment and transfer requests: a player may only file a pending one for
-- themselves. Confirming / rejecting stays with admins.
drop policy if exists "own request insert" on public.payments;
create policy "own request insert" on public.payments for insert to authenticated
  with check (player_name = (select public.current_player_name())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);

drop policy if exists "own request insert" on public.player_transfers;
create policy "own request insert" on public.player_transfers for insert to authenticated
  with check (player_name = (select public.current_player_name())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);

-- Chat messages as yourself.
drop policy if exists "own message insert" on public.messages;
create policy "own message insert" on public.messages for insert to authenticated
  with check (sender = (select public.current_player_name()));

-- Own profile row; the trigger below limits which columns a player may change.
drop policy if exists "own profile update" on public.players;
create policy "own profile update" on public.players for update to authenticated
  using (id = (select public.current_player_id()))
  with check (id = (select public.current_player_id()));

-- Not security definer: current_user must be the caller's role.
create or replace function public.players_limit_self_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Nested IFs: anon has no EXECUTE on is_unlocked_admin(), so only call it
  -- for logged-in players.
  if current_user = 'authenticated' then
    if public.is_unlocked_admin() then
      return new;
    end if;
    -- has_pin is a generated column (pin is not null): it is still null in a
    -- BEFORE trigger, so it is covered by the pin check instead.
    if new.id is distinct from old.id
       or new.name is distinct from old.name
       or new.skill is distinct from old.skill
       or new.role is distinct from old.role
       or new.archived is distinct from old.archived
       or new.pin is distinct from old.pin
       or new.created_at is distinct from old.created_at then
      raise exception 'players may only change their email, emoji, shirt size and photo'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists players_limit_self_update on public.players;
create trigger players_limit_self_update before update on public.players
  for each row execute function public.players_limit_self_update();

-- ── Avatars: your own photo, or any photo as an admin ────────────────────────
drop policy if exists "own avatar insert" on storage.objects;
drop policy if exists "own avatar update" on storage.objects;
drop policy if exists "own avatar delete" on storage.objects;
create policy "own avatar insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (name = (select public.current_avatar_path()) or (select public.is_unlocked_admin())));
create policy "own avatar update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (name = (select public.current_avatar_path()) or (select public.is_unlocked_admin())));
create policy "own avatar delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (name = (select public.current_avatar_path()) or (select public.is_unlocked_admin())));

-- ── Close gaps that don't affect the app ─────────────────────────────────────
-- TRUNCATE skips row rules entirely; nothing in the app uses it.
revoke truncate on all tables in schema public from anon, authenticated;
-- Server-only bookkeeping tables (edge functions use the service role).
revoke all on public.pin_login_attempts, public.reminders_sent, public.session_emails_sent,
  public.low_balance_reminders, public.waitlist_state from anon, authenticated;
