-- Undo phase B: puts back the anonymous rules exactly as they were on
-- 2026-11-29 (generated from pg_policies). Phase A's rules stay.

begin;

drop policy if exists "login screen names" on public.players;
drop policy if exists "settings readable except admin secrets" on public.settings;

grant select, insert, update, delete on
  public.attendance, public.broadcast_messages, public.completed_sessions, public.court_payments,
  public.extra_session_guests, public.extra_session_rsvps, public.extra_sessions, public.guests,
  public.messages, public.misc_charges, public.payments, public.player_transfers, public.rsvps,
  public.settings, public.tournament_matches, public.tournament_teams, public.tournament_winners,
  public.tournaments, public.transactions, public.warmup_exercises
  to anon;
grant select (id, name, skill, email, role, created_at, emoji, archived, shirt_size, avatar_url, has_pin, pin_length),
  insert (id, name, skill, email, role, created_at, emoji, archived, shirt_size, avatar_url),
  update (id, name, skill, role, created_at, emoji, archived, shirt_size, avatar_url)
  on public.players to anon;  -- not email: it unlocks emailed PIN resets

create policy "Anyone can read attendance" on public.attendance as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon can delete attendance" on public.attendance as PERMISSIVE for DELETE to anon using ((player_name IS NOT NULL));
create policy "anon can insert attendance" on public.attendance as PERMISSIVE for INSERT to anon with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (day IS NOT NULL) AND (week IS NOT NULL)));
create policy "Anon users can insert broadcast messages" on public.broadcast_messages as PERMISSIVE for INSERT to anon with check (((content IS NOT NULL) AND (content <> ''::text) AND (sent_by IS NOT NULL) AND (sent_by <> ''::text)));
create policy "Anon users can read broadcast messages" on public.broadcast_messages as PERMISSIVE for SELECT to anon using (true);
create policy "Allow read access for anon" on public.completed_sessions as PERMISSIVE for SELECT to anon using (true);
create policy "anon can insert completed_sessions" on public.completed_sessions as PERMISSIVE for INSERT to anon with check (((week IS NOT NULL) AND (day IS NOT NULL)));
create policy "anon can update completed_sessions" on public.completed_sessions as PERMISSIVE for UPDATE to anon using (((week IS NOT NULL) AND (day IS NOT NULL))) with check (((week IS NOT NULL) AND (day IS NOT NULL)));
create policy "anon can delete court_payments" on public.court_payments as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert court_payments" on public.court_payments as PERMISSIVE for INSERT to anon with check (((amount IS NOT NULL) AND (paid_at IS NOT NULL)));
create policy "anon can select court_payments" on public.court_payments as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update court_payments" on public.court_payments as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((amount IS NOT NULL) AND (paid_at IS NOT NULL)));
create policy "Anyone can read extra session guests" on public.extra_session_guests as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon can delete extra session guests" on public.extra_session_guests as PERMISSIVE for DELETE to anon using ((session_id IS NOT NULL));
create policy "anon can insert extra session guests" on public.extra_session_guests as PERMISSIVE for INSERT to anon with check (((session_id IS NOT NULL) AND (brought_by IS NOT NULL) AND (brought_by <> ''::text)));
create policy "anon can update extra session guests" on public.extra_session_guests as PERMISSIVE for UPDATE to anon using ((session_id IS NOT NULL)) with check (((session_id IS NOT NULL) AND (brought_by IS NOT NULL) AND (brought_by <> ''::text)));
create policy "anon can delete extra_session_rsvps" on public.extra_session_rsvps as PERMISSIVE for DELETE to anon using (((session_id IS NOT NULL) AND (player_name IS NOT NULL)));
create policy "anon can insert extra_session_rsvps" on public.extra_session_rsvps as PERMISSIVE for INSERT to anon with check (((session_id IS NOT NULL) AND (player_name IS NOT NULL) AND (player_name <> ''::text)));
create policy "anon can select extra_session_rsvps" on public.extra_session_rsvps as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update extra_session_rsvps" on public.extra_session_rsvps as PERMISSIVE for UPDATE to anon using (((session_id IS NOT NULL) AND (player_name IS NOT NULL))) with check (((session_id IS NOT NULL) AND (player_name IS NOT NULL) AND (player_name <> ''::text)));
create policy "anon can delete extra_sessions" on public.extra_sessions as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert extra_sessions" on public.extra_sessions as PERMISSIVE for INSERT to anon with check (((title IS NOT NULL) AND (title <> ''::text) AND (session_date IS NOT NULL)));
create policy "anon can select extra_sessions" on public.extra_sessions as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update extra_sessions" on public.extra_sessions as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((title IS NOT NULL) AND (title <> ''::text) AND (session_date IS NOT NULL)));
create policy "Anyone can read guests" on public.guests as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon can delete guests" on public.guests as PERMISSIVE for DELETE to anon using (((brought_by IS NOT NULL) AND (day IS NOT NULL)));
create policy "anon can insert guests" on public.guests as PERMISSIVE for INSERT to anon with check (((brought_by IS NOT NULL) AND (brought_by <> ''::text) AND (day IS NOT NULL)));
create policy "anon can update guests" on public.guests as PERMISSIVE for UPDATE to anon using (((brought_by IS NOT NULL) AND (day IS NOT NULL))) with check (((brought_by IS NOT NULL) AND (brought_by <> ''::text) AND (day IS NOT NULL)));
create policy "Anyone can read messages" on public.messages as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon can insert messages" on public.messages as PERMISSIVE for INSERT to anon with check (((sender IS NOT NULL) AND (sender <> ''::text) AND (text IS NOT NULL) AND (text <> ''::text)));
create policy "anon can delete misc_charges" on public.misc_charges as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert misc_charges" on public.misc_charges as PERMISSIVE for INSERT to anon with check (((total_amount IS NOT NULL) AND (per_player_amount IS NOT NULL)));
create policy "anon can select misc_charges" on public.misc_charges as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update misc_charges" on public.misc_charges as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((total_amount IS NOT NULL) AND (per_player_amount IS NOT NULL)));
create policy "anon can delete payments" on public.payments as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert payments" on public.payments as PERMISSIVE for INSERT to anon with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (amount IS NOT NULL) AND (amount > (0)::numeric)));
create policy "anon can select payments" on public.payments as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update payments" on public.payments as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (amount IS NOT NULL) AND (amount > (0)::numeric)));
create policy "anon can delete player_transfers" on public.player_transfers as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert player_transfers" on public.player_transfers as PERMISSIVE for INSERT to anon with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (amount IS NOT NULL) AND (amount > (0)::numeric)));
create policy "anon can select player_transfers" on public.player_transfers as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update player_transfers" on public.player_transfers as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (amount IS NOT NULL) AND (amount > (0)::numeric)));
create policy "anon can delete players" on public.players as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert players" on public.players as PERMISSIVE for INSERT to anon with check (((name IS NOT NULL) AND (name <> ''::text)));
create policy "anon can select players" on public.players as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update players" on public.players as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((name IS NOT NULL) AND (name <> ''::text)));
create policy "Anyone can read rsvps" on public.rsvps as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon can delete rsvps" on public.rsvps as PERMISSIVE for DELETE to anon using (((player_name IS NOT NULL) AND (day IS NOT NULL)));
create policy "anon can insert rsvps" on public.rsvps as PERMISSIVE for INSERT to anon with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (day IS NOT NULL)));
create policy "anon can update rsvps" on public.rsvps as PERMISSIVE for UPDATE to anon using (((player_name IS NOT NULL) AND (day IS NOT NULL))) with check (((player_name IS NOT NULL) AND (player_name <> ''::text) AND (day IS NOT NULL)));
create policy "anon can insert settings" on public.settings as PERMISSIVE for INSERT to anon with check (((key IS NOT NULL) AND (key <> ''::text) AND (value IS NOT NULL) AND (key <> ALL (ARRAY['admin_pin'::text, 'admin_pin_hash'::text]))));
create policy "anon can update settings" on public.settings as PERMISSIVE for UPDATE to anon using (((key IS NOT NULL) AND (key <> ''::text) AND (key <> ALL (ARRAY['admin_pin'::text, 'admin_pin_hash'::text])))) with check (((key IS NOT NULL) AND (key <> ''::text) AND (value IS NOT NULL) AND (key <> ALL (ARRAY['admin_pin'::text, 'admin_pin_hash'::text]))));
create policy "settings readable except admin secrets" on public.settings as PERMISSIVE for SELECT to anon, authenticated using ((key <> ALL (ARRAY['admin_pin'::text, 'admin_pin_hash'::text])));
create policy "anon delete tournament_matches" on public.tournament_matches as PERMISSIVE for DELETE to anon, authenticated using ((id IS NOT NULL));
create policy "anon insert tournament_matches" on public.tournament_matches as PERMISSIVE for INSERT to anon, authenticated with check (((tournament_id IS NOT NULL) AND (round IS NOT NULL) AND (court IS NOT NULL)));
create policy "anon select tournament_matches" on public.tournament_matches as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon update tournament_matches" on public.tournament_matches as PERMISSIVE for UPDATE to anon, authenticated using ((id IS NOT NULL)) with check (((tournament_id IS NOT NULL) AND (round IS NOT NULL) AND (court IS NOT NULL)));
create policy "anon delete tournament_teams" on public.tournament_teams as PERMISSIVE for DELETE to anon, authenticated using ((id IS NOT NULL));
create policy "anon insert tournament_teams" on public.tournament_teams as PERMISSIVE for INSERT to anon, authenticated with check (((tournament_id IS NOT NULL) AND (name IS NOT NULL)));
create policy "anon select tournament_teams" on public.tournament_teams as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon update tournament_teams" on public.tournament_teams as PERMISSIVE for UPDATE to anon, authenticated using ((id IS NOT NULL)) with check (((tournament_id IS NOT NULL) AND (name IS NOT NULL)));
create policy "anon can delete tournament_winners" on public.tournament_winners as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert tournament_winners" on public.tournament_winners as PERMISSIVE for INSERT to anon with check (true);
create policy "anon can select tournament_winners" on public.tournament_winners as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update tournament_winners" on public.tournament_winners as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL));
create policy "anon delete tournaments" on public.tournaments as PERMISSIVE for DELETE to anon, authenticated using ((id IS NOT NULL));
create policy "anon insert tournaments" on public.tournaments as PERMISSIVE for INSERT to anon, authenticated with check (((name IS NOT NULL) AND (name <> ''::text)));
create policy "anon select tournaments" on public.tournaments as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "anon update tournaments" on public.tournaments as PERMISSIVE for UPDATE to anon, authenticated using ((id IS NOT NULL)) with check (((name IS NOT NULL) AND (name <> ''::text)));
create policy "anon can delete transactions" on public.transactions as PERMISSIVE for DELETE to anon using ((id IS NOT NULL));
create policy "anon can insert transactions" on public.transactions as PERMISSIVE for INSERT to anon with check (((player_id IS NOT NULL) AND (type IS NOT NULL) AND (type <> ''::text) AND (amount IS NOT NULL)));
create policy "anon can select transactions" on public.transactions as PERMISSIVE for SELECT to anon using (true);
create policy "anon can update transactions" on public.transactions as PERMISSIVE for UPDATE to anon using ((id IS NOT NULL)) with check (((player_id IS NOT NULL) AND (type IS NOT NULL) AND (type <> ''::text) AND (amount IS NOT NULL)));
create policy "warmup_exercises readable by everyone" on public.warmup_exercises as PERMISSIVE for SELECT to anon, authenticated using (true);
create policy "Anyone can delete an avatar" on storage.objects as PERMISSIVE for DELETE to anon, authenticated using ((bucket_id = 'avatars'::text));
create policy "Anyone can update an avatar" on storage.objects as PERMISSIVE for UPDATE to anon, authenticated using ((bucket_id = 'avatars'::text));
create policy "Anyone can upload an avatar" on storage.objects as PERMISSIVE for INSERT to anon, authenticated with check ((bucket_id = 'avatars'::text));

commit;
