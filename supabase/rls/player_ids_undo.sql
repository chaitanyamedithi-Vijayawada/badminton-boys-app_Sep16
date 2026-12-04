-- Undo 20261214000000_player_ids.sql: own-row rules back to names (step 2),
-- id columns removed. Names were kept in step throughout, so nothing is lost.
begin;
drop trigger if exists players_rename_refs on public.players;
drop function if exists public.players_rename_refs();
do $$
declare r record;
begin
  for r in select * from (values
    ('rsvps', 'player_name', 'player_id'), ('attendance', 'player_name', 'player_id'),
    ('guests', 'brought_by', 'brought_by_id'),
    ('extra_session_rsvps', 'player_name', 'player_id'),
    ('extra_session_guests', 'brought_by', 'brought_by_id'),
    ('payments', 'player_name', 'player_id'), ('player_transfers', 'player_name', 'player_id'),
    ('messages', 'sender', 'sender_id')
  ) as v(tbl, name_col, id_col) loop
    execute format('drop trigger if exists sync_player_ref on public.%I', r.tbl);
    execute format('alter table public.%I drop column if exists %I cascade', r.tbl, r.id_col);
  end loop;
  for r in select * from (values
    ('rsvps', 'player_name'), ('attendance', 'player_name'), ('guests', 'brought_by'),
    ('extra_session_rsvps', 'player_name'), ('extra_session_guests', 'brought_by')
  ) as v(tbl, col) loop
    execute format('drop policy if exists "own rows insert" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows update" on public.%I', r.tbl);
    execute format('drop policy if exists "own rows delete" on public.%I', r.tbl);
    execute format('create policy "own rows insert" on public.%1$I for insert to authenticated
      with check ((club_id, %2$I) in (select club_id, player_name from public.my_memberships()))', r.tbl, r.col);
    execute format('create policy "own rows update" on public.%1$I for update to authenticated
      using ((club_id, %2$I) in (select club_id, player_name from public.my_memberships()))
      with check ((club_id, %2$I) in (select club_id, player_name from public.my_memberships()))', r.tbl, r.col);
    execute format('create policy "own rows delete" on public.%1$I for delete to authenticated
      using ((club_id, %2$I) in (select club_id, player_name from public.my_memberships()))', r.tbl, r.col);
  end loop;
end $$;
drop function if exists public.sync_player_ref();
drop policy if exists "own request insert" on public.payments;
create policy "own request insert" on public.payments for insert to authenticated
  with check ((club_id, player_name) in (select club_id, player_name from public.my_memberships())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);
drop policy if exists "own request insert" on public.player_transfers;
create policy "own request insert" on public.player_transfers for insert to authenticated
  with check ((club_id, player_name) in (select club_id, player_name from public.my_memberships())
    and status = 'pending' and confirmed_by is null and confirmed_at is null and amount > 0);
drop policy if exists "own message insert" on public.messages;
create policy "own message insert" on public.messages for insert to authenticated
  with check ((club_id, sender) in (select club_id, player_name from public.my_memberships()));
commit;
