-- Checks for 20261212000000_clubs.sql (run as the table owner).
do $$
declare c1 uuid := '00000000-0000-0000-0000-000000000001'; c2 uuid; n int; ok boolean;
begin
  -- existing rows moved to club #1, named from settings.club_name (or 'My club')
  assert (select count(*) from public.clubs) = 1, 'one club';
  assert (select plan from public.clubs where id = c1) = 'pro', 'club #1 is pro';
  assert not exists (select 1 from public.players where club_id <> c1), 'players in club 1';
  assert not exists (select 1 from public.transactions where club_id <> c1), 'ledger in club 1';
  -- old single-club upsert keys still work (app unchanged)
  insert into public.rsvps (week, day, player_name, status) values ('w1','saturday','Bob','out')
    on conflict (week, day, player_name) do update set status = excluded.status;
  insert into public.settings (key, value) values ('court_rate','50')
    on conflict (key) do update set value = excluded.value;
  -- a second club can reuse a name once the old keys go (step 3); per-club key exists
  insert into public.clubs (name) values ('Second club') returning id into c2;
  assert (select length(invite_code) from public.clubs where id = c2) = 8, 'invite code';
  -- child rows take their parent's club, even if the caller lies
  insert into public.players (id, name, club_id) values ('20000000-0000-0000-0000-000000000001','Zed', c2);
  insert into public.transactions (player_id, type, amount, club_id)
    values ('20000000-0000-0000-0000-000000000001','top_up',10, c1);
  assert (select club_id from public.transactions where player_id = '20000000-0000-0000-0000-000000000001') = c2,
    'transaction inherits player club';
  insert into public.tournaments (id, name, club_id) values ('30000000-0000-0000-0000-000000000001','C2 cup', c2);
  insert into public.tournament_teams (tournament_id, name) values ('30000000-0000-0000-0000-000000000001','T');
  assert (select club_id from public.tournament_teams where name = 'T') = c2, 'team inherits tournament club';
  -- a club with data can't be deleted by accident
  ok := false;
  begin delete from public.clubs where id = c2; exception when foreign_key_violation then ok := true; end;
  assert ok, 'club delete restricted';
  -- clean up club 2
  delete from public.tournament_teams where name = 'T';
  delete from public.tournaments where name = 'C2 cup';
  delete from public.transactions where player_id = '20000000-0000-0000-0000-000000000001';
  delete from public.players where name = 'Zed';
  delete from public.clubs where id = c2;
  -- anon/authenticated can't read or change clubs
  assert not has_table_privilege('anon', 'public.clubs', 'select'), 'anon no clubs';
  assert not has_table_privilege('authenticated', 'public.clubs', 'insert'), 'auth no clubs write';
  assert has_column_privilege('authenticated', 'public.players', 'club_id', 'select'), 'club_id readable';
  assert not has_column_privilege('authenticated', 'public.players', 'club_id', 'update'), 'club_id not writable';
  raise notice 'clubs checks: all passed';
end $$;
