insert into auth.users values ('00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000c1'),('00000000-0000-0000-0000-0000000000e1'),('00000000-0000-0000-0000-0000000000b1');
insert into public.players (id, name, email, pin) values
 ('10000000-0000-0000-0000-0000000000a1','Alice','alice@x.com','pbkdf2$1$a$b'),
 ('10000000-0000-0000-0000-0000000000b1','Bob','bob@x.com',null),
 ('10000000-0000-0000-0000-0000000000c1','Casey','c@x.com','h'),
 ('10000000-0000-0000-0000-0000000000e1','Erin','e@x.com','h');
insert into public.player_auth (player_id, user_id) values
 ('10000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1'),
 ('10000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c1'),
 ('10000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e1');
insert into public.admin_players (player_id) values ('10000000-0000-0000-0000-0000000000c1'),('10000000-0000-0000-0000-0000000000e1');
insert into public.admin_unlocks values ('00000000-0000-0000-0000-0000000000c1', now() + interval '1 hour'), ('00000000-0000-0000-0000-0000000000e1', now() - interval '1 hour');
insert into public.settings (key, value) values ('admin_pin_hash','secret'),('court_rate','45');
insert into public.rsvps (week, day, player_name, status) values ('w1','saturday','Bob','going'),('w1','saturday','Alice','going');
insert into public.transactions (player_id, type, amount) values ('10000000-0000-0000-0000-0000000000a1','top_up',50);
insert into public.payments (player_name, amount) values ('Alice', 20);
insert into public.player_transfers (player_name, amount) values ('Bob', 20);
insert into public.tournaments (name) values ('Cup');
insert into public.warmup_exercises (name) values ('Lunge');
insert into storage.objects (bucket_id, name) values ('avatars','alice.jpg'),('avatars','bob.jpg');
insert into public.extra_sessions (id, title) values (1, 'Extra');  -- prod has an FK from extra_session_rsvps
