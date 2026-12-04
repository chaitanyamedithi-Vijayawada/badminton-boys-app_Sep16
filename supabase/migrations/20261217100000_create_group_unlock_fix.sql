-- Fix: creating a group failed after 20261217000000_accounts.sql, because
-- admin_unlocks' key became (user_id, club_id) while create_club still
-- upserted on (user_id) alone. Same function, new conflict target.
-- Undo: re-run create_club from 20261216000000_club_onboarding.sql.

begin;

create or replace function public.create_club(p_name text, p_your_name text, p_time_zone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_name text := public.clean_display_name(p_name);
  v_me text := public.clean_display_name(p_your_name);
  v_club uuid;
  v_player uuid;
begin
  if v_user is null then raise exception 'login_required' using errcode = '42501'; end if;
  if v_name is null or length(v_name) not between 2 and 60 then
    raise exception 'club name must be 2-60 characters' using errcode = '22023';
  end if;
  if v_me is null or length(v_me) not between 1 and 40 then
    raise exception 'your name must be 1-40 characters' using errcode = '22023';
  end if;
  -- Spam guard: 3 clubs per account per day.
  if (select count(*) from public.club_creations
      where user_id = v_user and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many new clubs today' using errcode = 'P0001';
  end if;

  insert into public.clubs (name, created_by) values (v_name, v_user) returning id into v_club;
  insert into public.club_creations (user_id, club_id) values (v_user, v_club);
  insert into public.players (name, club_id) values (v_me, v_club) returning id into v_player;
  insert into public.player_auth (player_id, user_id, club_id) values (v_player, v_user, v_club);
  insert into public.admin_players (player_id) values (v_player);
  insert into public.settings (club_id, key, value) values
    (v_club, 'club_name', v_name),
    (v_club, 'club_timezone', coalesce(nullif(btrim(p_time_zone), ''), 'America/Vancouver'));
  -- The creator starts with admin mode unlocked, so setup needs no PIN yet.
  insert into public.admin_unlocks (user_id, expires_at, club_id)
    values (v_user, now() + interval '12 hours', v_club)
    on conflict (user_id, club_id) do update set expires_at = excluded.expires_at;
  return v_club;
end $$;
revoke all on function public.create_club(text, text, text) from public, anon;
grant execute on function public.create_club(text, text, text) to authenticated;

commit;
