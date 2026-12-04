-- Checks for 20261216000000_club_onboarding.sql (run as the table owner;
-- each step acts as a signed-in user via the JWT claim).
create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true), set_config('role', 'authenticated', true)
$$;
create or replace function pg_temp.as_owner() returns void language sql as $$
  select set_config('role', 'postgres', true), set_config('request.jwt.claim.sub', '', true)
$$;

do $$
declare
  u uuid[] := array(select ('00000000-0000-0000-0000-0000000001' || lpad(i::text, 2, '0'))::uuid from generate_series(1, 14) i);
  c uuid; code text; code2 text; ok boolean; n int; p uuid; i int; cap int := public.free_player_cap();
begin
  insert into auth.users select unnest(u) on conflict do nothing;

  -- logged out: can't create or join
  perform pg_temp.as_user(null);
  ok := false; begin perform public.create_club('Nope', 'X'); exception when others then ok := true; end;
  assert ok, 'anon create refused';

  -- create: creator is a member, admin, unlocked; club has its own settings
  perform pg_temp.as_user(u[1]);
  c := public.create_club('  Sunday   Smashers ', 'Ravi', 'America/Toronto');
  perform pg_temp.as_owner();
  assert (select name from public.clubs where id = c) = 'Sunday Smashers', 'name cleaned';
  assert (select plan from public.clubs where id = c) = 'free', 'new club is free';
  select id into p from public.players where club_id = c and name = 'Ravi';
  assert p is not null, 'creator is a player';
  assert exists (select 1 from public.admin_players where player_id = p), 'creator is admin';
  assert (select role from public.players where id = p) = 'admin', 'role mirrored';
  assert (select value from public.settings where club_id = c and key = 'club_timezone') = 'America/Toronto', 'tz';
  assert exists (select 1 from public.settings where club_id = c and key = 'club_name'), 'own club_name beside club 1';
  perform pg_temp.as_user(u[1]);
  assert public.is_unlocked_admin(c), 'creator unlocked';
  code := public.club_invite(c);
  assert code ~ '^[A-HJKMNP-Z2-9]{8}$', 'look-alike-free code';

  -- a non-member can't see the code; anyone can preview the club by code
  perform pg_temp.as_user(u[2]);
  assert public.club_invite(c) is null, 'non-member gets no code';
  perform set_config('role', 'anon', true);
  assert (select name from public.club_by_invite(lower(code))) = 'Sunday Smashers', 'preview by code';

  -- join: bad code, duplicate name (any case), then ok; joining twice is harmless
  perform pg_temp.as_user(u[2]);
  ok := false; begin perform public.join_club('ZZZZZZZZ', 'Asha'); exception when others then ok := true; end;
  assert ok, 'bad code refused';
  ok := false; begin perform public.join_club(code, 'ravi'); exception when others then ok := sqlerrm like 'name_taken%'; end;
  assert ok, 'name taken in club';
  assert public.join_club(code, 'Asha') = c, 'joined';
  assert public.join_club(code, 'Asha again') = c, 'second join is a no-op';
  perform pg_temp.as_owner();
  assert (select count(*) from public.player_auth where user_id = u[2]) = 1, 'one membership';
  -- the same name is fine in another club (old global key gone)
  insert into public.players (name, club_id) values ('Asha', '00000000-0000-0000-0000-000000000001');
  delete from public.players where name = 'Asha' and club_id = '00000000-0000-0000-0000-000000000001';

  -- one login, two clubs: a club 1 member joins the new club too
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
  assert public.join_club(code, 'Alice') = c, 'club 1 member joins a second club';
  assert (select count(*) from public.my_memberships()) = 2, 'two memberships';

  -- 3 players: RSVPs stay closed for members; admins aren't limited
  perform pg_temp.as_user(u[2]);
  assert not public.club_ready(c), 'not ready at 3';
  ok := false;
  begin insert into public.rsvps (club_id, week, day, player_name, player_id, status)
          values (c, 'w1', 'saturday', 'Asha', (select player_id from public.my_memberships() where club_id = c), 'going');
  exception when others then ok := true; end;
  assert ok, 'RSVP blocked under 4 players';
  -- 4th player opens sessions
  perform pg_temp.as_user(u[3]);
  perform public.join_club(code, 'Dev');
  perform pg_temp.as_user(u[2]);
  assert public.club_ready(c), 'ready at 4';
  insert into public.rsvps (club_id, week, day, player_name, player_id, status)
    values (c, 'w1', 'saturday', 'Asha', (select player_id from public.my_memberships() where club_id = c), 'going');

  -- free cap: players 5..cap join, the next one is refused
  for i in 4..cap - 1 loop
    perform pg_temp.as_user(u[i]);
    perform public.join_club(code, 'Player ' || i);
  end loop;
  perform pg_temp.as_owner();
  assert public.club_active_players(c) = cap, 'club at cap';
  perform pg_temp.as_user(u[cap]);
  assert (select is_full from public.club_by_invite(code)), 'preview says full';
  ok := false; begin perform public.join_club(code, 'Thirteen'); exception when others then ok := sqlerrm like 'club_full%'; end;
  assert ok, 'cap enforced on join';
  -- admins can't go past it either; archiving one frees a place
  perform pg_temp.as_owner();
  ok := false; begin insert into public.players (name, club_id) values ('Direct', c); exception when others then ok := sqlerrm like 'club_full%'; end;
  assert ok, 'cap enforced on insert';
  update public.players set archived = true where club_id = c and name = 'Player ' || (cap - 1);
  ok := false; begin update public.players set archived = false where club_id = c and name = 'Player ' || (cap - 1); exception when others then ok := true; end;
  assert not ok, 'un-archive allowed below cap';
  update public.players set archived = true where club_id = c and name = 'Player ' || (cap - 1);
  perform pg_temp.as_user(u[cap]);
  assert public.join_club(code, 'Thirteen') = c, 'joins after a place frees';
  perform pg_temp.as_owner();
  ok := false; begin update public.players set archived = false where club_id = c and name = 'Player ' || (cap - 1); exception when others then ok := sqlerrm like 'club_full%'; end;
  assert ok, 'un-archive refused when full';
  -- Club Pro: no cap
  update public.clubs set plan = 'pro' where id = c;
  update public.players set archived = false where club_id = c and name = 'Player ' || (cap - 1);
  update public.clubs set plan = 'free' where id = c;

  -- new code: members can't, the unlocked admin can; the old code stops working
  perform pg_temp.as_user(u[2]);
  ok := false; begin perform public.new_invite_code(c); exception when others then ok := true; end;
  assert ok, 'member cannot replace code';
  perform pg_temp.as_user(u[1]);
  code2 := public.new_invite_code(c);
  assert code2 <> code, 'new code';
  perform pg_temp.as_user(u[13]);
  ok := false; begin perform public.join_club(code, 'Late'); exception when others then ok := true; end;
  assert ok, 'old code dead';

  -- spam guard: 3 new clubs a day
  perform pg_temp.as_user(u[14]);
  perform public.create_club('Club A', 'Me');
  perform public.create_club('Club B', 'Me');
  ok := false; begin perform public.create_club('Club C', 'Me'); exception when others then ok := sqlerrm like 'too many%'; end;
  assert not ok, 'third club allowed';
  ok := false; begin perform public.create_club('Club D', 'Me'); exception when others then ok := sqlerrm like 'too many%'; end;
  assert ok, 'fourth club refused';

  -- grants: anon can only preview
  perform pg_temp.as_owner();
  assert not has_function_privilege('anon', 'public.create_club(text, text, text)', 'execute'), 'anon no create';
  assert not has_function_privilege('anon', 'public.join_club(text, text)', 'execute'), 'anon no join';
  assert has_function_privilege('anon', 'public.club_by_invite(text)', 'execute'), 'anon preview';
  assert not has_table_privilege('authenticated', 'public.club_creations', 'select'), 'creations private';

  -- clean up every club made here (undo needs a single club)
  delete from public.rsvps where club_id <> '00000000-0000-0000-0000-000000000001' and club_id <> '00000000-0000-0000-0000-000000000002';
  delete from public.admin_unlocks where club_id not in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
  delete from public.admin_players where player_id in (select id from public.players where club_id not in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'));
  delete from public.player_auth where club_id not in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
  delete from public.settings where club_id not in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
  delete from public.players where club_id not in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
  delete from public.clubs where id not in ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
  raise notice 'onboarding checks passed';
end $$;
