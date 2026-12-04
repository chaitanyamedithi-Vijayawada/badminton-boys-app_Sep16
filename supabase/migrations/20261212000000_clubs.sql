-- Multi-club, step 1: a clubs table and club_id on every club table.
--
-- Additive only. Every existing row goes to club #1 (the club already using
-- the app) and every new row defaults to club #1, so today's app and edge
-- functions keep working unchanged. Later steps:
--   2. table rules (RLS) per club,
--   3. app + functions pass the club, then the club #1 defaults and the old
--      single-club unique keys are dropped,
--   4. onboarding (create / invite / join) and the free-plan player cap.
--
-- The old unique keys (players.name, settings.key, rsvps(week,day,player_name)
-- ...) are KEPT: the app's upserts name them in onConflict. Per-club keys are
-- added next to them and take over in step 3.
--
-- Undo: supabase/rls/clubs_undo.sql

begin;

-- 1. Clubs ---------------------------------------------------------------
create table if not exists public.clubs (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 2 and 60),
  -- shared to invite people; 8 chars, no 0/O/1/I confusion handled in step 4
  invite_code text not null unique
              default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  plan        text not null default 'free' check (plan in ('free', 'pro')),
  max_players integer check (max_players is null or max_players > 0), -- null = plan default
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.clubs enable row level security;
-- No rules yet: only the server (service role) reads clubs until step 2.
revoke all on public.clubs from anon, authenticated;

-- Club #1 = the club already on the app. Pro, so the free cap never hits it.
insert into public.clubs (id, name, plan)
select '00000000-0000-0000-0000-000000000001',
       coalesce(nullif(btrim((select value from public.settings where key = 'club_name')), ''), 'My club'),
       'pro'
on conflict (id) do nothing;

-- 2. club_id on every club table ------------------------------------------
-- on delete restrict: deleting a club that still has data fails loudly.
do $$
declare t text;
begin
  foreach t in array array[
    'players', 'settings',
    'rsvps', 'attendance', 'guests', 'waitlist_state', 'completed_sessions',
    'extra_sessions', 'extra_session_rsvps', 'extra_session_guests',
    'transactions', 'payments', 'player_transfers', 'court_payments', 'misc_charges',
    'broadcast_messages', 'messages', 'reminders_sent',
    'tournaments', 'tournament_teams', 'tournament_matches', 'tournament_winners'
  ] loop
    execute format(
      'alter table public.%I add column if not exists club_id uuid not null
         default ''00000000-0000-0000-0000-000000000001''
         references public.clubs(id) on delete restrict', t);
    execute format('create index if not exists %I on public.%I (club_id)', t || '_club_id_idx', t);
  end loop;
end $$;

-- players uses column-level grants (select('*') needs every column). Readable,
-- never writable from the app: a player can't move themselves to another club.
grant select (club_id) on public.players to anon, authenticated;

-- 3. Per-club unique keys (next to the old ones, see header) -------------
create unique index if not exists players_club_name_key       on public.players (club_id, name);
create unique index if not exists players_id_club_key         on public.players (id, club_id);
create unique index if not exists settings_club_key_key       on public.settings (club_id, key);
create unique index if not exists rsvps_club_week_day_player_key      on public.rsvps (club_id, week, day, player_name);
create unique index if not exists attendance_club_week_day_player_key on public.attendance (club_id, week, day, player_name);
create unique index if not exists guests_club_week_day_by_key         on public.guests (club_id, week, day, brought_by);
create unique index if not exists completed_sessions_club_week_day_key on public.completed_sessions (club_id, week, day);
create unique index if not exists waitlist_state_club_week_day_key    on public.waitlist_state (club_id, week, day);
create unique index if not exists reminders_sent_club_key_key         on public.reminders_sent (club_id, reminder_key);
create unique index if not exists extra_sessions_id_club_key          on public.extra_sessions (id, club_id);
create unique index if not exists tournaments_id_club_key             on public.tournaments (id, club_id);

-- 4. A child row always belongs to its parent's club ----------------------
-- The trigger copies club_id from the parent, so callers never have to send
-- it; the composite foreign key makes a cross-club row impossible.
create or replace function public.inherit_club_id() returns trigger
language plpgsql security definer set search_path = '' as $$
declare parent uuid;
begin
  if tg_table_name = 'transactions' then
    select club_id into parent from public.players where id = new.player_id;
  elsif tg_table_name in ('extra_session_rsvps', 'extra_session_guests') then
    select club_id into parent from public.extra_sessions where id = new.session_id;
  elsif tg_table_name in ('tournament_teams', 'tournament_matches') then
    select club_id into parent from public.tournaments where id = new.tournament_id;
  end if;
  if parent is not null then new.club_id := parent; end if;
  return new;
end $$;
revoke all on function public.inherit_club_id() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['transactions', 'extra_session_rsvps', 'extra_session_guests',
                           'tournament_teams', 'tournament_matches'] loop
    execute format('drop trigger if exists inherit_club_id on public.%I', t);
    execute format('create trigger inherit_club_id before insert or update of club_id, %s
                      on public.%I for each row execute function public.inherit_club_id()',
                   case when t = 'transactions' then 'player_id'
                        when t like 'extra%' then 'session_id'
                        else 'tournament_id' end, t);
  end loop;
end $$;

alter table public.transactions drop constraint if exists transactions_player_club_fkey;
alter table public.transactions add constraint transactions_player_club_fkey
  foreign key (player_id, club_id) references public.players (id, club_id) on update cascade;
alter table public.extra_session_rsvps drop constraint if exists extra_session_rsvps_session_club_fkey;
alter table public.extra_session_rsvps add constraint extra_session_rsvps_session_club_fkey
  foreign key (session_id, club_id) references public.extra_sessions (id, club_id) on update cascade;
alter table public.extra_session_guests drop constraint if exists extra_session_guests_session_club_fkey;
alter table public.extra_session_guests add constraint extra_session_guests_session_club_fkey
  foreign key (session_id, club_id) references public.extra_sessions (id, club_id) on update cascade;
alter table public.tournament_teams drop constraint if exists tournament_teams_tournament_club_fkey;
alter table public.tournament_teams add constraint tournament_teams_tournament_club_fkey
  foreign key (tournament_id, club_id) references public.tournaments (id, club_id) on update cascade;
alter table public.tournament_matches drop constraint if exists tournament_matches_tournament_club_fkey;
alter table public.tournament_matches add constraint tournament_matches_tournament_club_fkey
  foreign key (tournament_id, club_id) references public.tournaments (id, club_id) on update cascade;

commit;
