-- Multi-club, step 3a: real player ids next to player names.
--
-- Names stop being identities: the same name can exist in two clubs, and a
-- player can be renamed without losing their RSVPs, guests or requests.
-- Each name column gets an id column beside it. A trigger fills whichever of
-- the two the caller left out, so today's app (names only) keeps working
-- while the new app writes ids. Own-row rules switch to ids here.
--
-- History snapshots (completed_sessions.players, tournament winners, team
-- names) stay as names on purpose: they record who played at the time.
--
-- Needs 20261213000000_club_rules.sql. Undo: supabase/rls/player_ids_undo.sql

begin;

-- 1. id columns, backfilled from the name in the same club -----------------
do $$
declare r record;
begin
  for r in select * from (values
    ('rsvps', 'player_name', 'player_id'),
    ('attendance', 'player_name', 'player_id'),
    ('guests', 'brought_by', 'brought_by_id'),
    ('extra_session_rsvps', 'player_name', 'player_id'),
    ('extra_session_guests', 'brought_by', 'brought_by_id'),
    ('payments', 'player_name', 'player_id'),
    ('player_transfers', 'player_name', 'player_id'),
    ('messages', 'sender', 'sender_id')
  ) as v(tbl, name_col, id_col) loop
    execute format('alter table public.%I add column if not exists %I uuid', r.tbl, r.id_col);
    execute format('update public.%1$I t set %3$I = p.id from public.players p
                    where t.%3$I is null and p.club_id = t.club_id and p.name = t.%2$I',
                   r.tbl, r.name_col, r.id_col);
    execute format('alter table public.%1$I drop constraint if exists %1$s_%2$s_club_fkey', r.tbl, r.id_col);
    -- on delete cascade matches how deleting a player already removes their
    -- ledger; archived players keep everything.
    execute format('alter table public.%1$I add constraint %1$s_%2$s_club_fkey
                    foreign key (%2$I, club_id) references public.players (id, club_id)
                    on update cascade on delete cascade', r.tbl, r.id_col);
    execute format('create index if not exists %1$s_%2$s_idx on public.%1$I (%2$I)', r.tbl, r.id_col);
  end loop;
end $$;

-- Per-club keys by id, for the new app's upserts (old name keys stay until
-- the old app is gone).
create unique index if not exists rsvps_club_week_day_pid_key      on public.rsvps (club_id, week, day, player_id);
create unique index if not exists attendance_club_week_day_pid_key on public.attendance (club_id, week, day, player_id);
create unique index if not exists guests_club_week_day_bid_key     on public.guests (club_id, week, day, brought_by_id);
create unique index if not exists extra_session_rsvps_session_pid_key  on public.extra_session_rsvps (session_id, player_id);
create unique index if not exists extra_session_guests_session_bid_key on public.extra_session_guests (session_id, brought_by_id);

-- 2. Keep name and id in step ----------------------------------------------
-- Given an id, the name is always taken from the players row (a caller
-- can't pair someone's id with another name). Given only a name, the id is
-- looked up in the row's club. Runs before the club rules check the row.
create or replace function public.sync_player_ref() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  name_col text := tg_argv[0];
  id_col   text := tg_argv[1];
  j jsonb := to_jsonb(new);
  v_id uuid := nullif(j ->> id_col, '')::uuid;
  v_name text := j ->> name_col;
  v_club uuid := (j ->> 'club_id')::uuid;
begin
  if v_id is not null then
    select p.name into v_name from public.players p where p.id = v_id and p.club_id = v_club;
    if v_name is null then
      raise exception 'that player is not in this club' using errcode = '23503';
    end if;
  elsif v_name is not null then
    select p.id into v_id from public.players p where p.club_id = v_club and p.name = v_name;
  end if;
  new := jsonb_populate_record(new, jsonb_build_object(name_col, v_name, id_col, v_id));
  return new;
end $$;
revoke all on function public.sync_player_ref() from public, anon, authenticated;

do $$
declare r record;
begin
  for r in select * from (values
    ('rsvps', 'player_name', 'player_id'), ('attendance', 'player_name', 'player_id'),
    ('guests', 'brought_by', 'brought_by_id'),
    ('extra_session_rsvps', 'player_name', 'player_id'),
    ('extra_session_guests', 'brought_by', 'brought_by_id'),
    ('payments', 'player_name', 'player_id'), ('player_transfers', 'player_name', 'player_id'),
    ('messages', 'sender', 'sender_id')
  ) as v(tbl, name_col, id_col) loop
    -- Triggers run in name order: inherit_club_id (extra_session_*) sets the
    -- club first, then sync_player_ref looks the player up in that club.
    execute format('drop trigger if exists sync_player_ref on public.%I', r.tbl);
    execute format('create trigger sync_player_ref before insert or update of %2$I, %3$I, club_id
                    on public.%1$I for each row execute function public.sync_player_ref(%2$L, %3$L)',
                   r.tbl, r.name_col, r.id_col);
  end loop;
end $$;

-- A rename carries over to rows that still show the old name.
create or replace function public.players_rename_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    update public.rsvps set player_name = new.name where player_id = new.id;
    update public.attendance set player_name = new.name where player_id = new.id;
    update public.guests set brought_by = new.name where brought_by_id = new.id;
    update public.extra_session_rsvps set player_name = new.name where player_id = new.id;
    update public.extra_session_guests set brought_by = new.name where brought_by_id = new.id;
    update public.payments set player_name = new.name where player_id = new.id;
    update public.player_transfers set player_name = new.name where player_id = new.id;
    update public.messages set sender = new.name where sender_id = new.id;
  end if;
  return null;
end $$;
revoke all on function public.players_rename_refs() from public, anon, authenticated;
drop trigger if exists players_rename_refs on public.players;
create trigger players_rename_refs after update of name on public.players
  for each row execute function public.players_rename_refs();

-- 3. Own-row rules by id ---------------------------------------------------
do $$
declare r record;
begin
  for r in select * from (values
    ('rsvps', 'player_id'), ('attendance', 'player_id'), ('guests', 'brought_by_id'),
    ('extra_session_rsvps', 'player_id'), ('extra_session_guests', 'brought_by_id')
  ) as v(tbl, col) loop
    execute format('drop policy if exists "own rows insert" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows update" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows delete" on public.%I', r.tbl);
    execute format('create policy "own rows insert" on public.%1$I for insert to authenticated
      with check (%2$I in (select player_id from public.my_memberships()))', r.tbl, r.col);
    execute format('create policy "own rows update" on public.%1$I for update to authenticated
      using (%2$I in (select player_id from public.my_memberships()))
      with check (%2$I in (select player_id from public.my_memberships()))', r.tbl, r.col);
    execute format('create policy "own rows delete" on public.%1$I for delete to authenticated
      using (%2$I in (select player_id from public.my_memberships()))', r.tbl, r.col);
  end loop;
end $$;

drop policy if exists "own request insert" on public.payments;
create policy "own request insert" on public.payments for insert to authenticated
  with check (player_id in (select player_id from public.my_memberships())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);
drop policy if exists "own request insert" on public.player_transfers;
create policy "own request insert" on public.player_transfers for insert to authenticated
  with check (player_id in (select player_id from public.my_memberships())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);
drop policy if exists "own message insert" on public.messages;
create policy "own message insert" on public.messages for insert to authenticated
  with check (sender_id in (select player_id from public.my_memberships()));

commit;
