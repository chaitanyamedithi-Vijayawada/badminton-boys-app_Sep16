-- Undo 20261216000000_club_onboarding.sql (only while club #1 is the only club).
begin;
do $$
begin
  if (select count(*) from public.clubs) > 1 then
    raise exception 'More than one club exists; the single-club keys can''t come back. Stopping.';
  end if;
end $$;

drop function if exists public.create_club(text, text, text);
drop function if exists public.join_club(text, text);
drop function if exists public.club_by_invite(text);
drop function if exists public.new_invite_code(uuid);
drop function if exists public.club_invite(uuid);
drop table if exists public.club_creations;
drop function if exists public.clean_display_name(text);

-- RSVP rules as in 20261214000000 (no 4-player gate)
drop policy if exists "own rows insert" on public.rsvps;
create policy "own rows insert" on public.rsvps for insert to authenticated
  with check (player_id in (select player_id from public.my_memberships()));
drop policy if exists "own rows insert" on public.extra_session_rsvps;
create policy "own rows insert" on public.extra_session_rsvps for insert to authenticated
  with check (player_id in (select player_id from public.my_memberships()));

drop trigger if exists players_enforce_cap on public.players;
drop function if exists public.players_enforce_cap();
drop function if exists public.club_ready(uuid);
drop function if exists public.club_active_players(uuid);
drop function if exists public.club_player_cap(uuid);
drop function if exists public.min_players_to_play();
drop function if exists public.free_player_cap();

alter table public.clubs alter column invite_code set default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
drop function if exists public.make_invite_code();

-- Single-club keys back
alter table public.settings           add constraint settings_key_key unique (key);
alter table public.players            add constraint players_name_key unique (name);
alter table public.rsvps              add constraint rsvps_week_day_player_name_key unique (week, day, player_name);
alter table public.attendance         add constraint attendance_week_day_player_name_key unique (week, day, player_name);
alter table public.guests             add constraint guests_week_day_brought_by_key unique (week, day, brought_by);
alter table public.completed_sessions add constraint completed_sessions_week_day_key unique (week, day);
alter table public.player_auth        add constraint player_auth_user_id_key unique (user_id);
commit;
