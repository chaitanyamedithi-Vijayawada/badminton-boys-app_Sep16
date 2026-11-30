-- Admins are data, not code: admin_players is the one list of admins, and
-- unlocked admins add or remove admins from the Admin tab through
-- set_player_admin(). players.role mirrors the list so the app can show it.

-- Keep players.role in step with admin_players however a row gets there.
create or replace function public.sync_admin_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.players set role = 'admin' where id = new.player_id;
  elsif tg_op = 'DELETE' then
    update public.players set role = 'player' where id = old.player_id and role = 'admin';
  end if;
  return null;
end $$;

drop trigger if exists admin_players_sync_role on public.admin_players;
create trigger admin_players_sync_role
  after insert or delete on public.admin_players
  for each row execute function public.sync_admin_role();

-- Add (p_admin = true) or remove (false) an admin. Only an unlocked admin may
-- call it, and the club always keeps at least one admin.
create or replace function public.set_player_admin(p_player_id uuid, p_admin boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_unlocked_admin() then
    raise exception 'only an unlocked admin can change admins' using errcode = '42501';
  end if;
  if not exists (select 1 from public.players where id = p_player_id and coalesce(archived, false) = false) then
    raise exception 'no active player with that id' using errcode = 'P0002';
  end if;

  if p_admin then
    insert into public.admin_players (player_id) values (p_player_id)
      on conflict (player_id) do nothing;
  else
    if (select count(*) from public.admin_players where player_id <> p_player_id) = 0 then
      raise exception 'the club needs at least one admin' using errcode = 'P0001';
    end if;
    delete from public.admin_players where player_id = p_player_id;
    -- End any admin mode they have open right away.
    delete from public.admin_unlocks
      where user_id in (select user_id from public.player_auth where player_id = p_player_id);
  end if;
end $$;

revoke all on function public.set_player_admin(uuid, boolean) from public, anon;
grant execute on function public.set_player_admin(uuid, boolean) to authenticated;
revoke all on function public.sync_admin_role() from public, anon, authenticated;

-- One-time sync of the mirror.
update public.players set role = 'admin'
  where id in (select player_id from public.admin_players) and role is distinct from 'admin';
update public.players set role = 'player'
  where role = 'admin' and id not in (select player_id from public.admin_players);

-- The old settings 'admin1' / 'admin2' are no longer read by the app. They are
-- left in place so the current app version keeps working until the new one is live.
