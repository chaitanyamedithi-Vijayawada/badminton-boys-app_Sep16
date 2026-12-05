-- Admins could not add players: authenticated has column-level INSERT on
-- players, and club_id (added by multi-club) was missing from that list, so
-- every insert from the app failed with "permission denied for table players".
-- RLS ("admins manage") still limits inserts to clubs the caller is an
-- unlocked admin of. UPDATE on club_id stays off (players never move groups).
grant insert (club_id) on public.players to authenticated;
