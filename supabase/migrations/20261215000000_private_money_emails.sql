-- Multi-club, step 3d: what members can see of each other.
--
-- Until now any logged-in member could read every row of the ledger and
-- every email through the API, even though the app only shows them to
-- admins. In a public app that's a leak between strangers, so:
--   * ledger: a member reads only their own rows; unlocked admins read all
--     of their club's. The Club Fund (shown to every member, decided Dec 1)
--     reads club_fund_ledger instead: top-ups without who paid them, birdie
--     splits, and the credits members got for paying club costs.
--   * emails: only your own, or all of your club's as an unlocked admin
--     (club_player_emails()).
--   * photos: stored under <club>/<player id>.jpg, so two clubs' "Ravi"
--     can't overwrite each other.
--
-- Needs 20261214000000_player_ids.sql. Undo: supabase/rls/private_undo.sql

begin;

-- 1. Ledger: own rows (admins keep "admins manage") -----------------------
drop policy if exists "members read" on public.transactions;
create policy "members read" on public.transactions for select to authenticated
  using (player_id in (select player_id from public.my_memberships()));

-- What the Club Fund needs, for every member of the club. A view runs with
-- its owner's rights, so the WHERE below is the access rule.
create or replace view public.club_fund_ledger as
select t.id, t.club_id, t.type, t.amount, t.created_at, t.note, t.method,
       t.approved_by, t.misc_charge_id, t.session_id,
       case when t.type = 'adjustment' then t.player_id end as player_id,
       case when t.type = 'adjustment' then p.name end as player_name
from public.transactions t
left join public.players p on p.id = t.player_id
where t.type in ('top_up', 'misc_charge', 'adjustment')
  and t.club_id in (select public.my_club_ids());
revoke all on public.club_fund_ledger from public, anon, authenticated;
grant select on public.club_fund_ledger to authenticated;

-- 2. Emails ----------------------------------------------------------------
revoke select (email) on public.players from anon, authenticated;

create or replace function public.club_player_emails()
returns table (player_id uuid, email text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.email from public.players p
  where p.email is not null
    and (p.id in (select m.player_id from public.my_memberships() m)
         or p.club_id in (select public.my_admin_club_ids()))
$$;
revoke all on function public.club_player_emails() from public, anon;
grant execute on function public.club_player_emails() to authenticated;

-- 3. Photos ----------------------------------------------------------------
-- New path: <club id>/<player id>.jpg (yours, or any in your club as an
-- unlocked admin). The old <name>.jpg path still works while there is only
-- one club, for app versions from before this change.
create or replace function public.can_write_avatar(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.my_memberships() m
      where p_name = m.club_id::text || '/' || m.player_id::text || '.jpg')
    or split_part(p_name, '/', 1) in (select c::text from public.my_admin_club_ids() c)
    or ((select count(*) from public.clubs) <= 1
        and (p_name = public.current_avatar_path() or public.is_unlocked_admin()))
$$;
revoke all on function public.can_write_avatar(text) from public, anon;
grant execute on function public.can_write_avatar(text) to authenticated;

drop policy if exists "own avatar insert" on storage.objects;
drop policy if exists "own avatar update" on storage.objects;
drop policy if exists "own avatar delete" on storage.objects;
create policy "own avatar insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.can_write_avatar(name));
create policy "own avatar update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and public.can_write_avatar(name));
create policy "own avatar delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.can_write_avatar(name));

commit;
