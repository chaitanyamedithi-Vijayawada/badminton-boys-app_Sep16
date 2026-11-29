-- Real login sessions + server-side admin list. Additive only: no existing
-- table, row or policy is changed, so the current app keeps working.
-- All three tables are server-only (RLS on, no policies, no grants), like
-- player_passkeys; the edge functions use the service role.

-- Links each player to their Supabase Auth user (created on first login).
create table if not exists public.player_auth (
  player_id uuid primary key references public.players(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Who may unlock admin mode (they still need the admin PIN).
create table if not exists public.admin_players (
  player_id uuid primary key references public.players(id) on delete cascade,
  added_at timestamptz not null default now()
);

-- An admin who entered the admin PIN stays unlocked until expires_at.
create table if not exists public.admin_unlocks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);

alter table public.player_auth enable row level security;
alter table public.admin_players enable row level security;
alter table public.admin_unlocks enable row level security;
revoke all on public.player_auth from anon, authenticated;
revoke all on public.admin_players from anon, authenticated;
revoke all on public.admin_unlocks from anon, authenticated;

-- The club's admins: Chaitanya, Eswar and Arun.
insert into public.admin_players (player_id)
select id from public.players where lower(name) in ('chaitanya', 'eswar', 'arun')
on conflict do nothing;
