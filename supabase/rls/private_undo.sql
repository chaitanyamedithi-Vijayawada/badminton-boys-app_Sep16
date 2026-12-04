-- Undo 20261215000000_private_money_emails.sql (back to step 3a rules).
begin;
drop policy if exists "members read" on public.transactions;
create policy "members read" on public.transactions for select to authenticated
  using (club_id in (select public.my_club_ids()));
drop view if exists public.club_fund_ledger;
grant select (email) on public.players to authenticated;
drop function if exists public.club_player_emails();
drop policy if exists "own avatar insert" on storage.objects;
drop policy if exists "own avatar update" on storage.objects;
drop policy if exists "own avatar delete" on storage.objects;
create policy "own avatar insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (name = (select public.current_avatar_path()) or (select public.is_unlocked_admin())));
create policy "own avatar update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (name = (select public.current_avatar_path()) or (select public.is_unlocked_admin())));
create policy "own avatar delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (name = (select public.current_avatar_path()) or (select public.is_unlocked_admin())));
drop function if exists public.can_write_avatar(text);
commit;
