-- Per-player table rules, phase B: turn off the anonymous (logged-out) rules.
--
-- Run ONLY after phase A is live and most players have logged in with the new
-- login (check: select count(*) from player_auth;). Undo: phase_b_undo.sql.
-- When applied, copy this into supabase/migrations/ with the date it ran.
--
-- After this, the public anon key can only read player names and photos for
-- the login screen. Everything else needs a logged-in player.

begin;

-- 1. Drop every public-schema rule that applies to anon (this includes the
--    old "anon + authenticated" rules on the tournament tables, which let any
--    logged-in player change Cup data). Phase A's rules cover logged-in use.
do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and 'anon' = any(roles)
      and policyname <> 'settings readable except admin secrets'
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Settings stay readable to logged-in players only (admin secrets excluded).
drop policy "settings readable except admin secrets" on public.settings;
create policy "settings readable except admin secrets" on public.settings
  for select to authenticated using (key <> all (array['admin_pin', 'admin_pin_hash']));

-- 2. Belt and braces: anon keeps no write access at the grant level either.
revoke insert, update, delete on all tables in schema public from anon;
revoke select on all tables in schema public from anon;

-- 3. The login screen: names, emoji and photos only (no emails).
grant select (id, name, emoji, avatar_url, archived, has_pin, pin_length) on public.players to anon;
create policy "login screen names" on public.players for select to anon using (true);

-- 4. Avatars: only logged-in players (own photo) or admins may upload/delete.
drop policy if exists "Anyone can upload an avatar" on storage.objects;
drop policy if exists "Anyone can update an avatar" on storage.objects;
drop policy if exists "Anyone can delete an avatar" on storage.objects;

commit;
