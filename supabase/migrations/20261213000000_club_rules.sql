-- Multi-club, step 2: table rules (RLS) per club.
--
-- Needs 20261212000000_clubs.sql (club_id everywhere) and phase B (no anon
-- rules). With one club nothing changes for members; with two, each club only
-- sees and changes its own rows, and an admin of one club has no power in
-- another.
--
-- One account can belong to many clubs (decided Dec 4): a login (auth user)
-- maps to one player row per club through player_auth. Every rule asks
-- "is this row in one of MY clubs?" rather than "who am I?".
--
-- Still to come in step 3 (needs app changes): player ids instead of names in
-- the own-row rules, ledger and emails private to admins, avatar paths per
-- club.

begin;

-- 1. Which club is a login / unlock for -----------------------------------
alter table public.player_auth add column if not exists club_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.clubs(id) on delete cascade;
update public.player_auth pa set club_id = p.club_id from public.players p
  where p.id = pa.player_id and pa.club_id is distinct from p.club_id;
alter table public.player_auth drop constraint if exists player_auth_player_club_fkey;
alter table public.player_auth add constraint player_auth_player_club_fkey
  foreign key (player_id, club_id) references public.players (id, club_id) on update cascade on delete cascade;
-- one player row per club per login (unique(user_id) stays until step 4's
-- account login, which lets one login join several clubs)
create unique index if not exists player_auth_user_club_key on public.player_auth (user_id, club_id);

alter table public.admin_unlocks add column if not exists club_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.clubs(id) on delete cascade;

-- 2. Who is calling? (all security definer, all club-aware) --------------
-- Every club the caller is an active member of, with their player row there.
create or replace function public.my_memberships()
returns table (club_id uuid, player_id uuid, player_name text)
language sql stable security definer set search_path = '' as $$
  select p.club_id, p.id, p.name
  from public.player_auth pa join public.players p on p.id = pa.player_id
  where pa.user_id = auth.uid() and coalesce(p.archived, false) = false
$$;

create or replace function public.my_club_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select club_id from public.my_memberships()
$$;

-- Clubs where the caller is an admin AND has unlocked admin mode (12 h).
create or replace function public.my_admin_club_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.club_id from public.my_memberships() m
  join public.admin_players ap on ap.player_id = m.player_id
  join public.admin_unlocks u on u.user_id = auth.uid() and u.club_id = m.club_id
  where u.expires_at > now()
$$;

create or replace function public.is_unlocked_admin(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_club in (select public.my_admin_club_ids())
$$;

create or replace function public.current_player_id(p_club uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select player_id from public.my_memberships() where club_id = p_club
$$;

-- The old no-argument helpers answer only while the caller is in exactly one
-- club; with several they return null / false, so they can never grant
-- access in the wrong club. New code passes the club.
create or replace function public.current_player_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 1 then min(player_id::text)::uuid end from public.my_memberships()
$$;
create or replace function public.current_player_name() returns text
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 1 then min(player_name) end from public.my_memberships()
$$;
create or replace function public.is_unlocked_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.my_memberships()) = 1
     and exists (select 1 from public.my_admin_club_ids())
$$;

do $$
declare f text;
begin
  foreach f in array array['my_memberships()', 'my_club_ids()', 'my_admin_club_ids()',
    'is_unlocked_admin(uuid)', 'current_player_id(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- 3. Rules on every club table --------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'attendance','broadcast_messages','completed_sessions','court_payments',
    'extra_session_guests','extra_session_rsvps','extra_sessions','guests',
    'messages','misc_charges','payments','player_transfers','players','rsvps',
    'tournament_matches','tournament_teams','tournament_winners','tournaments',
    'transactions'
  ] loop
    execute format('drop policy if exists "members read" on public.%I', t);
    execute format('create policy "members read" on public.%I for select to authenticated
      using (club_id in (select public.my_club_ids()))', t);
    execute format('drop policy if exists "admins manage" on public.%I', t);
    execute format('create policy "admins manage" on public.%I for all to authenticated
      using (club_id in (select public.my_admin_club_ids()))
      with check (club_id in (select public.my_admin_club_ids()))', t);
  end loop;
end $$;

-- Settings: own club only, admin secrets never readable.
drop policy if exists "settings readable except admin secrets" on public.settings;
create policy "settings readable except admin secrets" on public.settings for select to authenticated
  using (club_id in (select public.my_club_ids()) and key <> all (array['admin_pin', 'admin_pin_hash']));
drop policy if exists "admins manage" on public.settings;
create policy "admins manage" on public.settings for all to authenticated
  using (club_id in (select public.my_admin_club_ids()) and key <> all (array['admin_pin', 'admin_pin_hash']))
  with check (club_id in (select public.my_admin_club_ids()) and key <> all (array['admin_pin', 'admin_pin_hash']));

-- Warm-ups are one shared library for every club: read-only in the app.
drop policy if exists "admins manage" on public.warmup_exercises;

-- A player's own rows: their name in that row's club.
do $$
declare r record;
begin
  for r in select * from (values
    ('rsvps', 'player_name'), ('attendance', 'player_name'), ('guests', 'brought_by'),
    ('extra_session_rsvps', 'player_name'), ('extra_session_guests', 'brought_by')
  ) as v(tbl, col) loop
    execute format('drop policy if exists "own rows insert" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows update" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows delete" on public.%I', r.tbl);
    execute format('create policy "own rows insert" on public.%I for insert to authenticated
      with check ((club_id, %I) in (select club_id, player_name from public.my_memberships()))', r.tbl, r.col);
    execute format('create policy "own rows update" on public.%1$I for update to authenticated
      using ((club_id, %2$I) in (select club_id, player_name from public.my_memberships()))
      with check ((club_id, %2$I) in (select club_id, player_name from public.my_memberships()))', r.tbl, r.col);
    execute format('create policy "own rows delete" on public.%I for delete to authenticated
      using ((club_id, %I) in (select club_id, player_name from public.my_memberships()))', r.tbl, r.col);
  end loop;
end $$;

drop policy if exists "own request insert" on public.payments;
create policy "own request insert" on public.payments for insert to authenticated
  with check ((club_id, player_name) in (select club_id, player_name from public.my_memberships())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);
drop policy if exists "own request insert" on public.player_transfers;
create policy "own request insert" on public.player_transfers for insert to authenticated
  with check ((club_id, player_name) in (select club_id, player_name from public.my_memberships())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);
drop policy if exists "own message insert" on public.messages;
create policy "own message insert" on public.messages for insert to authenticated
  with check ((club_id, sender) in (select club_id, player_name from public.my_memberships()));
drop policy if exists "own profile update" on public.players;
create policy "own profile update" on public.players for update to authenticated
  using (id in (select player_id from public.my_memberships()))
  with check (id in (select player_id from public.my_memberships()));

-- Clubs: members see their own clubs (not the invite code; admins get that
-- through step 4's functions).
drop policy if exists "members read" on public.clubs;
create policy "members read" on public.clubs for select to authenticated
  using (id in (select public.my_club_ids()));
grant select (id, name, plan, max_players, created_at) on public.clubs to authenticated;

-- 4. Functions and triggers that checked "an admin" now check "an admin of
--    THIS club" -------------------------------------------------------------
create or replace function public.players_limit_self_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    if new.club_id is distinct from old.club_id then
      raise exception 'a player can''t move to another club' using errcode = '42501';
    end if;
    if public.is_unlocked_admin(old.club_id) then
      return new;
    end if;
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

create or replace function public.set_player_admin(p_player_id uuid, p_admin boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_club uuid;
begin
  select club_id into v_club from public.players
    where id = p_player_id and coalesce(archived, false) = false;
  if v_club is null then
    raise exception 'no active player with that id' using errcode = 'P0002';
  end if;
  if not public.is_unlocked_admin(v_club) then
    raise exception 'only an unlocked admin of this club can change its admins' using errcode = '42501';
  end if;
  if p_admin then
    insert into public.admin_players (player_id) values (p_player_id) on conflict (player_id) do nothing;
  else
    if (select count(*) from public.admin_players ap join public.players p on p.id = ap.player_id
        where p.club_id = v_club and ap.player_id <> p_player_id) = 0 then
      raise exception 'the club needs at least one admin' using errcode = 'P0001';
    end if;
    delete from public.admin_players where player_id = p_player_id;
    delete from public.admin_unlocks where club_id = v_club
      and user_id in (select user_id from public.player_auth where player_id = p_player_id);
  end if;
end $$;
revoke all on function public.set_player_admin(uuid, boolean) from public, anon;
grant execute on function public.set_player_admin(uuid, boolean) to authenticated;

do $$
begin
  if to_regproc('public.transactions_default_approver') is not null then
    execute $f$
      create or replace function public.transactions_default_approver()
      returns trigger language plpgsql set search_path = '' as $b$
      begin
        if new.type = 'top_up' and new.approved_by is null then
          new.approved_by := public.current_player_id(new.club_id);
        end if;
        return new;
      end $b$;
    $f$;
  end if;
end $$;

-- 5. Tell whoever applies this about rules this file didn't write ---------
do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies
    where schemaname = 'public' and 'authenticated' = any(roles)
      and policyname not in ('members read', 'admins manage', 'own rows insert', 'own rows update',
        'own rows delete', 'own request insert', 'own message insert', 'own profile update',
        'settings readable except admin secrets', 'warmup_exercises readable by everyone')
  loop
    raise warning 'rule "%" on % is not club-scoped by this migration; check it', r.policyname, r.tablename;
  end loop;
end $$;

commit;
