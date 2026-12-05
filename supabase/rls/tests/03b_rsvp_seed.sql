-- RSVP window cases: a play day on every weekday, 12:00–14:00 UTC, cancel-by
-- 6 days before at midnight. "soon" = a session 3 days out (cutoff passed,
-- voting still open); "later" = 10 days out (all open); "past" = closed.
insert into public.settings (key, value) values
  ('club_timezone', 'UTC'),
  ('play_days', (select jsonb_agg(jsonb_build_object('id', d, 'day', split_part(d, '-', 1), 'start', '12:00', 'end', '14:00',
     'cutoffDaysBefore', 6, 'cutoffTime', '00:00'))::text
     from unnest(array['sunday','monday','tuesday','wednesday','thursday','friday','saturday','sunday-2']) d)),
  ('voting_locked_sunday-2', 'true');   -- a second Sunday session, never "soon"/"later"'s id
create table public._d (k text primary key, week text, day text);
insert into public._d
select k, to_char(dt + (6 - extract(dow from dt))::int, 'YYYY-MM-DD'), trim(to_char(dt, 'day'))
from (values ('soon', current_date + 3), ('later', current_date + 10)) v(k, dt);
insert into public._d values ('past', '2020-01-04', 'saturday');
grant select on public._d to anon, authenticated;
-- Alice is Going to the soon and later sessions.
insert into public.rsvps (week, day, player_name, status)
select week, day, 'Alice', 'going' from public._d where k in ('soon', 'later');
insert into public.player_transfers (player_name, amount, status) values ('Dan', 5, 'confirmed');
