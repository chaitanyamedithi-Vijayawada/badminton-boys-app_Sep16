-- Checks for 20261218000000_server_rsvp_and_payment_rules.sql, run after the
-- multi-group steps (seed in 03b_rsvp_seed.sql, club #1).
create table if not exists public._rcases (n int, label text, who text, q text, e text);
truncate public._rcases;
-- Another group's lock must not touch club #1.
insert into public.settings (key, value, club_id)
select 'voting_locked_saturday', 'true', id from public.clubs where id <> '00000000-0000-0000-0000-000000000001' limit 1;
insert into public._rcases values
 (60,'join an open session','alice',$$insert into public.rsvps(week,day,player_name,status) values ('2099-01-10','saturday','Alice','going')$$,'ok'),
 (61,'join a closed session','alice',$$insert into public.rsvps(week,day,player_name,status) select week,day,'Alice','going' from public._d where k='past'$$,'blocked'),
 (62,'drop out after cancel-by','alice',$$update public.rsvps set status='skip' where player_name='Alice' and week=(select week from public._d where k='soon') and day=(select day from public._d where k='soon')$$,'blocked'),
 (63,'drop out before cancel-by','alice',$$update public.rsvps set status='skip' where player_name='Alice' and week=(select week from public._d where k='later') and day=(select day from public._d where k='later')$$,'ok'),
 (64,'delete own RSVP after cancel-by','alice',$$delete from public.rsvps where player_name='Alice' and week=(select week from public._d where k='soon') and day=(select day from public._d where k='soon')$$,'blocked'),
 (65,'admin adds to a closed session','casey',$$insert into public.rsvps(week,day,player_name,status) select week,day,'Bob','going' from public._d where k='past'$$,'ok'),
 (66,'join a closed session','anon',$$insert into public.rsvps(week,day,player_name,status) select week,day,'Bob','going' from public._d where k='past'$$,'blocked'),
 (67,'vote while admin-locked','alice',$$insert into public.rsvps(week,day,player_name,status) values ('2099-01-10','sunday-2','Alice','going')$$,'blocked'),
 (68,'re-open a finished transfer','casey',$$update public.player_transfers set status='pending' where player_name='Dan'$$,'blocked'),
 (69,'change hours after cancel-by','alice',$$update public.rsvps set hours=1.5 where player_name='Alice' and week=(select week from public._d where k='soon') and day=(select day from public._d where k='soon')$$,'ok'),
 (70,'other group''s lock ignored','alice',$$insert into public.rsvps(week,day,player_name,status) values ('2099-01-17','saturday','Alice','going')$$,'ok');
do $$ declare c record; begin
  for c in select * from public._rcases order by n loop
    call public._t('rsvp_window', c.n || ' ' || c.label, c.who, c.e, c.q);
  end loop;
end $$;
