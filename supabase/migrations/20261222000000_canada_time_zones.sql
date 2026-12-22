-- BC, Alberta and Manitoba stopped changing clocks: since Nov 1 2026 they stay
-- on their summer time all year. This database's time zone list is older, so
-- it still moved them back an hour and the RSVP checks in rsvp_closed_reason
-- closed an hour late. The app and the edge functions already had it right.
--
-- club_instant() is "local time at time zone tz" with those zones corrected.
-- Once the database's own list is updated it gives the same answer, so it can
-- stay. Safe to run again. No data is changed.
create or replace function public.club_instant(p_local timestamp, p_tz text) returns timestamptz
language sql stable set search_path = '' as $$
  select p_local at time zone case
    when p_local < timestamp '2026-11-01 02:00' then p_tz
    -- POSIX names: Etc/GMT+7 means UTC-7.
    when p_tz in ('America/Vancouver', 'Canada/Pacific') then 'Etc/GMT+7'
    when p_tz in ('America/Edmonton', 'America/Yellowknife', 'America/Inuvik', 'Canada/Mountain') then 'Etc/GMT+6'
    when p_tz in ('America/Winnipeg', 'America/Rainy_River', 'Canada/Central') then 'Etc/GMT+5'
    else p_tz end
$$;
revoke all on function public.club_instant(timestamp, text) from public, anon;
grant execute on function public.club_instant(timestamp, text) to authenticated, service_role;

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
  start_at := public.club_instant(sdate + v_start, tz);
  cut_at := public.club_instant((sdate - before) + v_cut, tz);

  if now() >= start_at - interval '24 hours' then
    return 'Voting closed: changes close 24 hours before the session.';
  end if;
  if now() > cut_at and p_old_status = 'going' and p_new_status is distinct from 'going' then
    return 'The cancel-by time has passed, so you can''t drop out. Message an admin.';
  end if;
  return null;
end $$;

-- Check: this should say 2026-12-24 01:00:00 (Wed Dec 23, 6 PM in BC).
select public.club_instant(timestamp '2026-12-23 18:00', 'America/Vancouver') at time zone 'UTC' as wednesday_6pm_in_utc;
