-- Checks for 20261217000000_accounts.sql (run as the table owner).
do $$
declare c1 uuid := '00000000-0000-0000-0000-000000000001'; n int; ok boolean;
begin
  -- server-only tables
  assert not has_table_privilege('authenticated', 'public.account_emails', 'select'), 'account_emails private';
  assert not has_table_privilege('anon', 'public.account_codes', 'select'), 'account_codes private';
  assert not has_function_privilege('anon', 'public.take_account_code_attempt(text)', 'execute'), 'code attempts server-only';
  -- anon can't read players any more; login_names gives one club's names
  assert not has_table_privilege('anon', 'public.players', 'select'), 'anon no players';
  perform set_config('role', 'anon', true);
  select count(*) into n from public.login_names(c1);
  perform set_config('role', 'postgres', true);
  assert n = (select count(*) from public.players where club_id = c1 and not coalesce(archived, false)), 'login_names lists club 1';
  assert (select count(*) from public.login_names(gen_random_uuid())) = 0, 'unknown club lists nobody';
  -- a code works 5 times at most, and not after expiry
  insert into public.account_codes (email, code_hash, expires_at) values ('a@b.co', 'h', now() + interval '10 minutes');
  for i in 1..5 loop assert public.take_account_code_attempt(' A@b.co ') = 'h', 'try ' || i; end loop;
  assert public.take_account_code_attempt('a@b.co') is null, 'sixth try refused';
  update public.account_codes set attempts = 0, expires_at = now() - interval '1 minute';
  assert public.take_account_code_attempt('a@b.co') is null, 'expired refused';
  delete from public.account_codes;
  -- emails must be stored lower-case
  ok := false;
  begin insert into public.account_emails (email, user_id) values ('Mixed@Case.co', '00000000-0000-0000-0000-0000000000a1');
  exception when check_violation then ok := true; end;
  assert ok, 'lower-case emails only';
  -- one unlock per login per club
  insert into public.admin_unlocks (user_id, expires_at, club_id) values ('00000000-0000-0000-0000-0000000000a1', now(), c1)
    on conflict (user_id, club_id) do update set expires_at = excluded.expires_at;
  raise notice 'accounts checks passed';
end $$;
