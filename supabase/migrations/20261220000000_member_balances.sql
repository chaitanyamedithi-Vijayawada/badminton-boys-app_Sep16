-- "Show balances to everyone" (Admin → Balance rules), per group.
--
-- Members read only their own ledger rows (20261215000000). A group that
-- tracks money only, not real payments, can choose to let every member see
-- each player's balance: settings.show_balances = 'on'. This returns each
-- player's total for that group, and nothing when the switch is off or the
-- caller isn't a member. Off by default, so new groups stay private.
-- Read-only. Undo: drop function public.member_balances(uuid);

create or replace function public.member_balances(p_club uuid)
returns table (player_id uuid, balance numeric)
language sql stable security definer set search_path = '' as $$
  select t.player_id::uuid, coalesce(sum(t.amount), 0)::numeric
  from public.transactions t
  where t.club_id = p_club
    and p_club in (select public.my_club_ids())
    and exists (select 1 from public.settings s
                where s.club_id = p_club and s.key = 'show_balances' and s.value = 'on')
  group by t.player_id
$$;

revoke all on function public.member_balances(uuid) from public, anon;
grant execute on function public.member_balances(uuid) to authenticated;
