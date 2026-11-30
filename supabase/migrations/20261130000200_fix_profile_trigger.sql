-- Fix: players couldn't change their own photo, emoji, email or shirt size.
-- has_pin is a generated column, so in a BEFORE trigger NEW.has_pin is still
-- null and always looked "changed". pin is already checked, which covers it.
create or replace function public.players_limit_self_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    if public.is_unlocked_admin() then
      return new;
    end if;
    if new.id is distinct from old.id
       or new.name is distinct from old.name
       or new.skill is distinct from old.skill
       or new.role is distinct from old.role
       or new.archived is distinct from old.archived
       or new.pin is distinct from old.pin
       or new.created_at is distinct from old.created_at then
      raise exception 'players may only change their email, emoji, shirt size and photo'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
