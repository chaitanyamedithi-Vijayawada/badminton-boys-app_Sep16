-- Undo 20261217000000_accounts.sql (only while club #1 is the only club).
begin;
do $$ begin
  if (select count(*) from public.clubs) > 1 then
    raise exception 'More than one club exists; undo would mix clubs. Stopping.';
  end if;
end $$;
drop function if exists public.club_name_of(uuid);
drop function if exists public.login_names(uuid);
grant select (id, name, emoji, avatar_url, archived, has_pin, pin_length) on public.players to anon;
drop policy if exists "login screen names" on public.players;
create policy "login screen names" on public.players for select to anon using (true);
drop index if exists public.player_passkeys_player_id_idx;
alter table public.player_passkeys drop column if exists player_id;
delete from public.admin_unlocks a using public.admin_unlocks b
 where a.user_id = b.user_id and a.ctid < b.ctid;
alter table public.admin_unlocks drop constraint if exists admin_unlocks_pkey;
alter table public.admin_unlocks add primary key (user_id);
drop function if exists public.take_account_code_attempt(text);
drop table if exists public.account_codes;
drop table if exists public.account_emails;
commit;
