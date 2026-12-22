-- Undo 20261218000000_server_rsvp_and_payment_rules.sql.
drop trigger if exists zz_rsvps_enforce_window on public.rsvps;
drop trigger if exists rsvps_enforce_window on public.rsvps;
drop trigger if exists payments_status_final on public.payments;
drop trigger if exists player_transfers_status_final on public.player_transfers;
drop function if exists public.rsvps_enforce_window();
drop function if exists public.request_status_is_final();
drop function if exists public.rsvp_closed_reason(uuid, text, text, text, text);
drop function if exists public.rsvp_closed_reason(text, text, text, text);
drop function if exists public.club_clock(text);
drop function if exists public.club_instant(timestamp, text);
