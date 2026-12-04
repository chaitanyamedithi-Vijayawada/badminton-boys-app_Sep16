create table if not exists public._results (phase text, label text, who text, expect text, got text, pass boolean);
create or replace procedure public._t(phase text, label text, who text, expect text, q text) language plpgsql as $$
declare n bigint; outcome text; uid text;
begin
  uid := case who when 'alice' then '00000000-0000-0000-0000-0000000000a1' when 'casey' then '00000000-0000-0000-0000-0000000000c1'
                  when 'erin' then '00000000-0000-0000-0000-0000000000e1'
                  when 'zed' then '00000000-0000-0000-0000-0000000000f1' when 'zoe' then '00000000-0000-0000-0000-0000000000f2' else '' end;
  begin
    perform set_config('role', case when who = 'anon' then 'anon' else 'authenticated' end, true);
    perform set_config('request.jwt.claim.sub', uid, true);
    execute q; get diagnostics n = row_count;
    raise exception 'ROLLBACK:%', n;
  exception when others then
    if sqlerrm like 'ROLLBACK:%' then
      n := substr(sqlerrm, 10)::bigint;
      outcome := case when n > 0 then 'ok' else 'blocked' end;
    else outcome := 'blocked'; label := label || '  [' || left(sqlerrm, 70) || ']';
    end if;
  end;
  insert into public._results values (phase, label, who, expect, outcome, outcome = expect);
end $$;
-- Runs set_player_admin, then reads the player's role in a new statement (so
-- the change is visible), for the admin-management cases.
create or replace function public._admin_then_role(pid uuid, make boolean) returns text language plpgsql as $$
begin
  execute 'select public.set_player_admin($1, $2)' using pid, make;
  return (select role from public.players where id = pid);
end $$;
