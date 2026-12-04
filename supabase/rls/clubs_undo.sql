-- Undo 20261212000000_clubs.sql (only safe while club #1 is the only club).
begin;
do $$
declare t text;
begin
  if (select count(*) from public.clubs) > 1 then
    raise exception 'More than one club exists; undo would merge clubs. Stopping.';
  end if;
  foreach t in array array['transactions', 'extra_session_rsvps', 'extra_session_guests',
                           'tournament_teams', 'tournament_matches'] loop
    execute format('drop trigger if exists inherit_club_id on public.%I', t);
  end loop;
  foreach t in array array[
    'players', 'settings', 'rsvps', 'attendance', 'guests', 'waitlist_state', 'completed_sessions',
    'extra_sessions', 'extra_session_rsvps', 'extra_session_guests',
    'transactions', 'payments', 'player_transfers', 'court_payments', 'misc_charges',
    'broadcast_messages', 'messages', 'reminders_sent',
    'tournaments', 'tournament_teams', 'tournament_matches', 'tournament_winners'] loop
    execute format('alter table public.%I drop column if exists club_id cascade', t);
  end loop;
end $$;
drop function if exists public.inherit_club_id();
drop table if exists public.clubs;
commit;
