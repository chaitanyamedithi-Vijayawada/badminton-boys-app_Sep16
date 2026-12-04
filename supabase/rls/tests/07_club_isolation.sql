-- Two clubs side by side (after 20261213000000_club_rules.sql).
-- Club 2: Zed (member) and Zoe (admin, unlocked). Casey = club 1 admin, unlocked.
insert into public.clubs (id, name) values ('00000000-0000-0000-0000-000000000002', 'Club Two');
insert into auth.users values ('00000000-0000-0000-0000-0000000000f1'), ('00000000-0000-0000-0000-0000000000f2') on conflict do nothing;
insert into public.players (id, name, club_id) values
  ('20000000-0000-0000-0000-0000000000f1', 'Zed', '00000000-0000-0000-0000-000000000002'),
  ('20000000-0000-0000-0000-0000000000f2', 'Zoe', '00000000-0000-0000-0000-000000000002');
insert into public.player_auth (player_id, user_id, club_id) values
  ('20000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000002'),
  ('20000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-000000000002');
insert into public.admin_players (player_id) values ('20000000-0000-0000-0000-0000000000f2');
insert into public.admin_unlocks (user_id, expires_at, club_id) values
  ('00000000-0000-0000-0000-0000000000f2', now() + interval '1 hour', '00000000-0000-0000-0000-000000000002');
insert into public.settings (club_id, key, value) values ('00000000-0000-0000-0000-000000000002', 'court_rate_two', '30');

drop table if exists public._xcases;
create table public._xcases (n int, label text, who text, q text, expect text);
insert into public._xcases values
 (1,'club 2 member reads club 1 RSVPs','zed',$$select * from public.rsvps where club_id='00000000-0000-0000-0000-000000000001'$$,'blocked'),
 (2,'club 2 member reads own club settings','zed',$$select * from public.settings where key='court_rate_two'$$,'ok'),
 (3,'club 2 member RSVPs into club 1','zed',$$insert into public.rsvps(club_id,week,day,player_name,status) values ('00000000-0000-0000-0000-000000000001','w9','saturday','Zed','going')$$,'blocked'),
 (4,'club 2 member RSVPs in own club','zed',$$insert into public.rsvps(club_id,week,day,player_name,status) values ('00000000-0000-0000-0000-000000000002','w9','saturday','Zed','going')$$,'ok'),
 (5,'club 2 admin edits club 1 ledger','zoe',$$update public.transactions set amount=999$$,'blocked'),
 (6,'club 2 admin credits a club 1 player','zoe',$$insert into public.transactions(player_id,type,amount,club_id) values ('10000000-0000-0000-0000-0000000000a1','top_up',500,'00000000-0000-0000-0000-000000000002')$$,'blocked'),
 (7,'club 2 admin edits own settings','zoe',$$update public.settings set value='35' where key='court_rate_two'$$,'ok'),
 (8,'club 2 admin makes a club 1 player admin','zoe',$$select public.set_player_admin('10000000-0000-0000-0000-0000000000a1', true)$$,'blocked'),
 (9,'club 1 admin reads club 2 players','casey',$$select * from public.players where club_id='00000000-0000-0000-0000-000000000002'$$,'blocked'),
 (10,'club 1 admin deletes club 2 settings','casey',$$delete from public.settings where club_id='00000000-0000-0000-0000-000000000002'$$,'blocked'),
 (11,'member sees own club','zed',$$select id, name from public.clubs where id='00000000-0000-0000-0000-000000000002'$$,'ok'),
 (12,'member sees another club','zed',$$select id, name from public.clubs where id='00000000-0000-0000-0000-000000000001'$$,'blocked'),
 (13,'member moves to another club','zed',$$update public.players set club_id='00000000-0000-0000-0000-000000000001' where name='Zed'$$,'blocked'),
 (14,'admin reads invite code directly','zoe',$$select invite_code from public.clubs$$,'blocked'),
 (15,'club 1 member still reads club 1 RSVPs','alice',$$select * from public.rsvps where club_id='00000000-0000-0000-0000-000000000001'$$,'ok'),
 (16,'club 1 admin still edits club 1 settings','casey',$$update public.settings set value='46' where key='court_rate'$$,'ok'),
 (17,'club 2 admin edits club 1 tournaments','zoe',$$update public.tournaments set name='x'$$,'blocked'),
 (18,'club 2 member requests payment as club 1 name','zed',$$insert into public.payments(club_id,player_name,amount) values ('00000000-0000-0000-0000-000000000001','Alice',5)$$,'blocked'),
 (19,'RSVP with someone else''s id','alice',$$insert into public.rsvps(week,day,player_id,status) values ('w8','saturday','10000000-0000-0000-0000-0000000000b1','going')$$,'blocked'),
 (20,'RSVP in club 1 with a club 2 player id','alice',$$insert into public.rsvps(week,day,player_id,status) values ('w8','saturday','20000000-0000-0000-0000-0000000000f1','going')$$,'blocked'),
 (21,'RSVP with own id','alice',$$insert into public.rsvps(week,day,player_id,status) values ('w8','saturday','10000000-0000-0000-0000-0000000000a1','going')$$,'ok'),
 (23,'member reads another member''s ledger','alice',$$select * from public.transactions where player_id <> '10000000-0000-0000-0000-0000000000a1'$$,'blocked'),
 (24,'member reads own ledger','alice',$$select * from public.transactions where player_id = '10000000-0000-0000-0000-0000000000a1'$$,'ok'),
 (25,'member reads club fund top-ups (no names)','alice',$$select amount from public.club_fund_ledger where type = 'top_up' and player_id is null$$,'ok'),
 (26,'club 2 member reads club 1 fund','zed',$$select * from public.club_fund_ledger$$,'blocked'),
 (27,'member reads other emails','alice',$$select email from public.players$$,'blocked'),
 (28,'member reads own email via function','alice',$$select * from public.club_player_emails()$$,'ok'),
 (29,'club 2 admin reads club 1 emails','zoe',$$select * from public.club_player_emails() where email like '%x.com'$$,'blocked'),
 (30,'member uploads photo at own club path','alice',$$insert into storage.objects(bucket_id,name) values ('avatars','00000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-0000000000a1.jpg')$$,'ok'),
 (31,'member uploads photo over someone else','alice',$$insert into storage.objects(bucket_id,name) values ('avatars','00000000-0000-0000-0000-000000000001/10000000-0000-0000-0000-0000000000b1.jpg')$$,'blocked'),
 (32,'club 2 admin writes club 1 photo','zoe',$$insert into storage.objects(bucket_id,name) values ('avatars','00000000-0000-0000-0000-000000000001/x.jpg')$$,'blocked'),
 (22,'own id paired with another name','alice',$$insert into public.rsvps(week,day,player_id,player_name,status) values ('w7','saturday','10000000-0000-0000-0000-0000000000a1','Bob','going') returning (player_name = 'Alice')::int / (player_name = 'Alice')::int$$,'ok');
do $$ declare c record; begin
  for c in select * from public._xcases
    where n <= 18 or (n <= 22 and current_setting('cc.phase', true) = 'xclub_ids')
      or current_setting('cc.phase', true) = 'xclub_private' order by n loop
    call public._t(coalesce(nullif(current_setting('cc.phase', true), ''), 'xclub'), c.n||' '||c.label, c.who, c.expect, c.q);
  end loop;
end $$;
-- leave the main suite's data as it was
delete from public.settings where club_id = '00000000-0000-0000-0000-000000000002';
delete from public.admin_unlocks where club_id = '00000000-0000-0000-0000-000000000002';
delete from public.admin_players where player_id = '20000000-0000-0000-0000-0000000000f2';
delete from public.player_auth where club_id = '00000000-0000-0000-0000-000000000002';
delete from public.players where club_id = '00000000-0000-0000-0000-000000000002';
delete from public.clubs where id = '00000000-0000-0000-0000-000000000002';
