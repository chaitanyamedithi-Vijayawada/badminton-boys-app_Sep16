-- Server-side rules the app already shows, so an old open screen or a direct
-- API call can't get round them.
--
-- 1. Weekly RSVPs (rsvps). For players (not unlocked admins, not server jobs):
--    * Voting closes 24 hours before the session starts (Saturday 7 AM →
--      Friday 7 AM). No joining, dropping out or changing after that.
--    * After the session's cancel-by cutoff (Admin → Play days, e.g. Thursday
--      6 PM) a player who is Going can't drop out; joining is still allowed.
--    * "Voting locked by admin" (settings.voting_locked_<day>) blocks changes.
--    Per group: times come from that group's settings.play_days /
--    settings.club_timezone (rows with the RSVP's club_id), the same
--    rules as src/lib/schedule.ts (defaults: Sat 7–9 AM cutoff Thu 6 PM, Wed
--    6–8 PM cutoff Tue 5 PM, America/Vancouver).
-- 2. Payment and transfer requests (payments, player_transfers): once a row is
--    confirmed or rejected its status can't change again (no double credit).
--
-- Undo: supabase/rls/server_rules_undo.sql.

-- "7:00 AM", "7 pm", "19:30" → time, or null. Same as parseClock() in schedule.ts.
create or replace function public.club_clock(input text) returns time
language plpgsql immutable set search_path = '' as $$
declare m text[]; h int; mi int;
begin
  m := regexp_match(lower(trim(coalesce(input, ''))), '^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$');
  if m is null then return null; end if;
  h := m[1]::int; mi := coalesce(m[2], '0')::int;
  if mi > 59 then return null; end if;
  if m[3] is not null then
    if h < 1 or h > 12 then return null; end if;
    if m[3] = 'pm' and h <> 12 then h := h + 12; end if;
    if m[3] = 'am' and h = 12 then h := 0; end if;
  elsif h > 23 then
    return null;
  end if;
  return make_time(h, mi, 0);
end $$;

-- Why a player may not make this RSVP change now, or null when allowed.
create or replace function public.rsvp_closed_reason(p_club uuid, p_week text, p_day text, p_old_status text, p_new_status text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  s_days text; s_tz text; s_wed text; s_lock text;
  pd jsonb; wd text; idx int; v_start time; v_cut time; before int;
  tz text := 'America/Vancouver'; sdate date; start_at timestamptz; cut_at timestamptz;
begin
  if p_week !~ '^\d{4}-\d{2}-\d{2}$' or p_day is null then return null; end if;
  wd := substring(p_day from '^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:-[2-9])?$');
  if wd is null then return null; end if;

  select max(value) filter (where key = 'play_days'),
         max(value) filter (where key = 'club_timezone'),
         max(value) filter (where key = 'wed_time'),
         max(value) filter (where key = 'voting_locked_' || p_day)
    into s_days, s_tz, s_wed, s_lock
    from public.settings
   where club_id = p_club
     and key in ('play_days', 'club_timezone', 'wed_time', 'voting_locked_' || p_day);

  if s_lock = 'true' then return 'Voting is locked by an admin.'; end if;

  if coalesce(trim(s_tz), '') <> '' and exists (select 1 from pg_catalog.pg_timezone_names where name = trim(s_tz)) then
    tz := trim(s_tz);
  end if;

  -- The session's play day: saved list first, then the original defaults.
  begin
    select e into pd from jsonb_array_elements(s_days::jsonb) e
     where e->>'id' = p_day or (e->>'id' is null and e->>'day' = p_day) limit 1;
  exception when others then pd := null;
  end;
  if pd is null and (s_days is null or s_days !~ '"day"') then
    if wd = 'saturday' and p_day = 'saturday' then
      pd := '{"start":"07:00","cutoffDaysBefore":2,"cutoffTime":"18:00"}';
    elsif wd = 'wednesday' and p_day = 'wednesday' then
      pd := '{"start":"18:00","cutoffDaysBefore":1,"cutoffTime":"17:00"}';
      begin
        if public.club_clock(s_wed::jsonb->>'start') is not null then
          pd := pd || jsonb_build_object('start', s_wed::jsonb->>'start');
        end if;
      exception when others then null;
      end;
    end if;
  end if;
  if pd is null then return null; end if;

  v_start := public.club_clock(pd->>'start');
  if v_start is null then return null; end if;
  v_cut := coalesce(public.club_clock(pd->>'cutoffTime'), v_start);
  begin before := round((pd->>'cutoffDaysBefore')::numeric)::int;
  exception when others then before := null; end;
  before := least(6, greatest(0, coalesce(before, 1)));

  -- Week key = the Saturday ending the Sun–Sat week.
  idx := array_position(array['sunday','monday','tuesday','wednesday','thursday','friday','saturday'], wd) - 1;
  sdate := p_week::date + (idx - 6);
  start_at := (sdate + v_start) at time zone tz;
  cut_at := ((sdate - before) + v_cut) at time zone tz;

  if now() >= start_at - interval '24 hours' then
    return 'Voting closed: changes close 24 hours before the session.';
  end if;
  if now() > cut_at and p_old_status = 'going' and p_new_status is distinct from 'going' then
    return 'The cancel-by time has passed, so you can''t drop out. Message an admin.';
  end if;
  return null;
end $$;

revoke all on function public.rsvp_closed_reason(uuid, text, text, text, text) from public, anon;
grant execute on function public.rsvp_closed_reason(uuid, text, text, text, text) to authenticated;

create or replace function public.rsvps_enforce_window() returns trigger
language plpgsql set search_path = '' as $$
declare reason text;
begin
  -- Server jobs (service role) and the database owner are trusted.
  if current_user not in ('anon', 'authenticated') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if current_user = 'authenticated' then
    if public.is_unlocked_admin(case when tg_op = 'DELETE' then old.club_id else new.club_id end) then
      return case when tg_op = 'DELETE' then old else new end;
    end if;
  end if;

  if tg_op = 'INSERT' then
    reason := public.rsvp_closed_reason(new.club_id, new.week, new.day, null, new.status);
  elsif tg_op = 'UPDATE' then
    if new.week is distinct from old.week or new.day is distinct from old.day
       or new.club_id is distinct from old.club_id then
      reason := coalesce(public.rsvp_closed_reason(old.club_id, old.week, old.day, old.status, null),
                         public.rsvp_closed_reason(new.club_id, new.week, new.day, null, new.status));
    else
      reason := public.rsvp_closed_reason(new.club_id, new.week, new.day, old.status, new.status);
    end if;
  else
    reason := public.rsvp_closed_reason(old.club_id, old.week, old.day, old.status, null);
  end if;

  if reason is not null then
    raise exception '%', reason using errcode = 'P0001', hint = 'rsvp_closed';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- Named to fire after the other BEFORE triggers (they fill player_id/club_id).
drop trigger if exists zz_rsvps_enforce_window on public.rsvps;
create trigger zz_rsvps_enforce_window
  before insert or update or delete on public.rsvps
  for each row execute function public.rsvps_enforce_window();

-- Confirmed / rejected payment and transfer requests are final.
create or replace function public.request_status_is_final() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status is distinct from 'pending' and new.status is distinct from old.status then
    raise exception 'This request was already %.', old.status using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists payments_status_final on public.payments;
create trigger payments_status_final before update on public.payments
  for each row execute function public.request_status_is_final();

drop trigger if exists player_transfers_status_final on public.player_transfers;
create trigger player_transfers_status_final before update on public.player_transfers
  for each row execute function public.request_status_is_final();
