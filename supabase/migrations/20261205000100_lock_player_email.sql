-- Emailed PIN-reset codes make players.email part of logging in, so only the
-- player themself (logged in) or an unlocked admin may change it. Before
-- this, the anon key could rewrite any player's email and then reset their
-- PIN. Logged-in players keep their own-row rule (players_limit_self_update).
revoke update (email) on public.players from anon;
