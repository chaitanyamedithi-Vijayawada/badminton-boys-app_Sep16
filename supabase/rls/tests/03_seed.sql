insert into auth.users values ('00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000c1'),('00000000-0000-0000-0000-0000000000e1'),('00000000-0000-0000-0000-0000000000b1');
insert into public.players (id, name, email, pin, has_pin) values
 ('10000000-0000-0000-0000-0000000000a1','Alice','alice@x.com','pbkdf2$1$a$b',true),
 ('10000000-0000-0000-0000-0000000000b1','Bob','bob@x.com',null,false),
 ('10000000-0000-0000-0000-0000000000c1','Chaitanya','c@x.com','h',true),
 ('10000000-0000-0000-0000-0000000000e1','Eswar','e@x.com','h',true);
insert into public.player_auth (player_id, user_id) values
 ('10000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1'),
 ('10000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c1'),
 ('10000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e1');
insert into public.admin_players (player_id) values ('10000000-0000-0000-0000-0000000000c1'),('10000000-0000-0000-0000-0000000000e1');
insert into public.admin_unlocks values ('00000000-0000-0000-0000-0000000000c1', now() + interval '1 hour'), ('00000000-0000-0000-0000-0000000000e1', now() - interval '1 hour');
insert into public.settings (key, value) values ('admin_pin_hash','secret'),('admin1','Eswar'),('court_rate','45');
insert into public.rsvps (week, day, player_name, status) values ('w1','saturday','Bob','going'),('w1','saturday','Alice','going');
insert into public.transactions (player_id, type, amount) values ('10000000-0000-0000-0000-0000000000a1','top_up',50);
insert into public.payments (player_name, amount) values ('Alice', 20);
insert into public.player_transfers (player_name, amount) values ('Bob', 20);
insert into public.tournaments (name) values ('Cup');
insert into public.warmup_exercises (name) values ('Lunge');
insert into storage.objects (bucket_id, name) values ('avatars','alice.jpg'),('avatars','bob.jpg');
