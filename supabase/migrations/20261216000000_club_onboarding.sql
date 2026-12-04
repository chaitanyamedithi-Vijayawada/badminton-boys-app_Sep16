-- Multi-club, step 4a: create a club, join by invite link, free-plan cap,
-- and sessions that open once a club has 4 players.
--
-- All of it is enforced here in the database, so no app version (or anyone
-- calling the API by hand) can skip it:
--   create_club(name, your_name, time_zone)  you become its first admin
--   club_invite(club)                        the invite code (any member)
--   new_invite_code(club)                    an admin replaces a leaked code
--   join_club(code, your_name)               anyone signed in, with the code
--   free plan: at most club_player_cap() active players; Club Pro has none
--   RSVPs open once the club has 4 active players
--
-- Joining is immediate (fastest start for a new group); an admin can remove
-- someone and replace the code if a link leaks.
--
-- Needs 20261215000000. Undo: supabase/rls/onboarding_undo.sql

begin;

-- 0. Drop the single-club unique keys ------------------------------------
-- A second club can't have its own "club_name" setting or its own "Ravi"
-- while these exist. The per-club keys (20261212000000, 20261214000000)
-- replace them. App versions from before the club release upsert against
-- the old keys, so apply this AFTER the new app is live (old cached copies
-- fail to save until they refresh).
alter table public.settings           drop constraint if exists settings_key_key;
alter table public.players            drop constraint if exists players_name_key;
alter table public.rsvps              drop constraint if exists rsvps_week_day_player_name_key;
alter table public.attendance         drop constraint if exists attendance_week_day_player_name_key;
alter table public.guests             drop constraint if exists guests_week_day_brought_by_key;
alter table public.completed_sessions drop constraint if exists completed_sessions_week_day_key;
-- One login, many clubs (decided Dec 4): unique per (user_id, club_id) now.
alter table public.player_auth        drop constraint if exists player_auth_user_id_key;

-- 1. Plan limits -------------------------------------------------------------
-- Free-plan size (user agreed ~8 on Dec 4; Club Pro has no cap). One place to change it.
create or replace function public.free_player_cap() returns integer
language sql immutable as $$ select 8 $$;

-- Minimum active players before RSVPs open (doubles needs 4).
create or replace function public.min_players_to_play() returns integer
language sql immutable as $$ select 4 $$;

create or replace function public.club_player_cap(p_club uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when c.plan = 'pro' then null
              else coalesce(c.max_players, public.free_player_cap()) end
  from public.clubs c where c.id = p_club
$$;

create or replace function public.club_active_players(p_club uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.players
  where club_id = p_club and coalesce(archived, false) = false
$$;

create or replace function public.club_ready(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.club_active_players(p_club) >= public.min_players_to_play()
$$;

-- Adding or un-archiving a player can't take a club past its cap.
create or replace function public.players_enforce_cap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare cap integer;
begin
  if coalesce(new.archived, false) then return new; end if;
  if tg_op = 'UPDATE' and coalesce(old.archived, false) = false and old.club_id = new.club_id then
    return new;
  end if;
  cap := public.club_player_cap(new.club_id);
  if cap is not null and public.club_active_players(new.club_id) >= cap then
    raise exception 'club_full: the free plan allows % active players', cap using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.players_enforce_cap() from public, anon, authenticated;
drop trigger if exists players_enforce_cap on public.players;
create trigger players_enforce_cap before insert or update of archived, club_id on public.players
  for each row execute function public.players_enforce_cap();

-- 2. RSVPs open at 4 players -------------------------------------------------
-- Added to the members' own-row insert rules (admins are not limited).
drop policy if exists "own rows insert" on public.rsvps;
create policy "own rows insert" on public.rsvps for insert to authenticated
  with check (player_id in (select player_id from public.my_memberships())
              and public.club_ready(club_id));
drop policy if exists "own rows insert" on public.extra_session_rsvps;
create policy "own rows insert" on public.extra_session_rsvps for insert to authenticated
  with check (player_id in (select player_id from public.my_memberships())
              and public.club_ready(club_id));

-- 3. Create a club -------------------------------------------------------------
create table if not exists public.club_creations (
  user_id uuid not null references auth.users(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, club_id)
);
alter table public.club_creations enable row level security;
revoke all on public.club_creations from anon, authenticated;

create or replace function public.clean_display_name(p text) returns text
language sql immutable as $$ select nullif(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'), '') $$;

create or replace function public.create_club(p_name text, p_your_name text, p_time_zone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_name text := public.clean_display_name(p_name);
  v_me text := public.clean_display_name(p_your_name);
  v_club uuid;
  v_player uuid;
begin
  if v_user is null then raise exception 'login_required' using errcode = '42501'; end if;
  if v_name is null or length(v_name) not between 2 and 60 then
    raise exception 'club name must be 2-60 characters' using errcode = '22023';
  end if;
  if v_me is null or length(v_me) not between 1 and 40 then
    raise exception 'your name must be 1-40 characters' using errcode = '22023';
  end if;
  -- Spam guard: 3 clubs per account per day.
  if (select count(*) from public.club_creations
      where user_id = v_user and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many new clubs today' using errcode = 'P0001';
  end if;

  insert into public.clubs (name, created_by) values (v_name, v_user) returning id into v_club;
  insert into public.club_creations (user_id, club_id) values (v_user, v_club);
  insert into public.players (name, club_id) values (v_me, v_club) returning id into v_player;
  insert into public.player_auth (player_id, user_id, club_id) values (v_player, v_user, v_club);
  insert into public.admin_players (player_id) values (v_player);
  insert into public.settings (club_id, key, value) values
    (v_club, 'club_name', v_name),
    (v_club, 'club_timezone', coalesce(nullif(btrim(p_time_zone), ''), 'America/Vancouver'));
  -- The creator starts with admin mode unlocked, so setup needs no PIN yet.
  insert into public.admin_unlocks (user_id, expires_at, club_id)
    values (v_user, now() + interval '12 hours', v_club)
    on conflict (user_id) do update set expires_at = excluded.expires_at, club_id = excluded.club_id;
  return v_club;
end $$;
revoke all on function public.create_club(text, text, text) from public, anon;
grant execute on function public.create_club(text, text, text) to authenticated;

-- 4. Invite codes and joining -------------------------------------------------
-- 8 characters without look-alikes (no 0/O/1/I/L).
create or replace function public.make_invite_code() returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 8)
$$;

create or replace function public.club_invite(p_club uuid) returns text
language sql stable security definer set search_path = '' as $$
  select c.invite_code from public.clubs c
  where c.id = p_club and c.id in (select public.my_club_ids())
$$;

create or replace function public.new_invite_code(p_club uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if not public.is_unlocked_admin(p_club) then
    raise exception 'only an unlocked admin of this club' using errcode = '42501';
  end if;
  loop
    v_code := public.make_invite_code();
    begin
      update public.clubs set invite_code = v_code where id = p_club;
      return v_code;
    exception when unique_violation then -- try another
    end;
  end loop;
end $$;

-- Public preview for the join page: club name and whether it has room.
create or replace function public.club_by_invite(p_code text)
returns table (club_id uuid, name text, players integer, is_full boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, public.club_active_players(c.id),
         coalesce(public.club_active_players(c.id) >= public.club_player_cap(c.id), false)
  from public.clubs c where c.invite_code = upper(btrim(p_code))
$$;

create or replace function public.join_club(p_code text, p_your_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_me text := public.clean_display_name(p_your_name);
  v_club uuid;
  v_player uuid;
begin
  if v_user is null then raise exception 'login_required' using errcode = '42501'; end if;
  select id into v_club from public.clubs where invite_code = upper(btrim(p_code));
  if v_club is null then raise exception 'invite code not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.player_auth where user_id = v_user and club_id = v_club) then
    return v_club; -- already a member
  end if;
  if v_me is null or length(v_me) not between 1 and 40 then
    raise exception 'your name must be 1-40 characters' using errcode = '22023';
  end if;
  if exists (select 1 from public.players where club_id = v_club and lower(name) = lower(v_me)) then
    raise exception 'name_taken: someone in this club already uses that name' using errcode = '23505';
  end if;
  insert into public.players (name, club_id) values (v_me, v_club) returning id into v_player; -- cap trigger
  insert into public.player_auth (player_id, user_id, club_id) values (v_player, v_user, v_club);
  return v_club;
end $$;

-- Guessing codes: 31^8 ≈ 850 billion; with the API's rate limits that's
-- out of reach, so no extra lockout here.
do $$
declare f text;
begin
  foreach f in array array['club_invite(uuid)', 'new_invite_code(uuid)', 'join_club(text, text)',
    'club_player_cap(uuid)', 'club_active_players(uuid)', 'club_ready(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.club_by_invite(text) from public;
grant execute on function public.club_by_invite(text) to anon, authenticated;
revoke all on function public.make_invite_code() from public, anon, authenticated;

-- New clubs get a look-alike-free code (existing codes keep working).
alter table public.clubs alter column invite_code set default public.make_invite_code();

commit;
