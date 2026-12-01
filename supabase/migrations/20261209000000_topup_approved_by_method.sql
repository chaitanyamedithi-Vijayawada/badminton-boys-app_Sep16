-- Who approved each top-up, and how the player paid (cash, Interac, ...).
-- Metadata only: no amount is touched, so no balance changes.
--
-- approved_by has no foreign key on purpose: a second link from transactions
-- to players would make the app's `players(name)` embeds ambiguous. Players
-- are archived, never deleted, so the id stays readable.

alter table public.transactions add column if not exists approved_by uuid;
alter table public.transactions add column if not exists method text;

do $$ begin
  alter table public.transactions add constraint transactions_method_check
    check (method is null or method in ('interac','upi','paypal','venmo','zelle','bank','cash','other'));
exception when duplicate_object then null; end $$;

create index if not exists transactions_approved_by_idx
  on public.transactions (approved_by) where approved_by is not null;

-- A top-up added without an approver gets the logged-in admin who added it.
create or replace function public.transactions_default_approver()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.type = 'top_up' and new.approved_by is null then
    new.approved_by := public.current_player_id();
  end if;
  return new;
end $$;

drop trigger if exists transactions_default_approver on public.transactions;
create trigger transactions_default_approver
  before insert on public.transactions
  for each row execute function public.transactions_default_approver();

-- Past top-ups from confirmed "I paid" transfers: fill in the approving admin
-- and the method, only where exactly one transfer matches the top-up (same
-- player and amount, confirmed within 2 minutes of the top-up).
with src as (
  select t.id as sid, t.player_name, t.amount, t.confirmed_at,
         lower(t.method) as method, ap.id as approver
  from public.player_transfers t
  join public.players ap on ap.name = t.confirmed_by
  where t.status = 'confirmed'
), m as (
  select x.id as txid, s.method, s.approver,
         count(*) over (partition by x.id) as n_tx,
         count(*) over (partition by s.sid) as n_src
  from public.transactions x
  join public.players pl on pl.id = x.player_id
  join src s on s.player_name = pl.name and s.amount = x.amount
            and abs(extract(epoch from x.created_at - s.confirmed_at)) < 120
  where x.type = 'top_up' and x.approved_by is null
)
update public.transactions x
set approved_by = m.approver,
    method = case when m.method in ('interac','upi','paypal','venmo','zelle','bank','cash','other') then m.method else 'other' end
from m
where x.id = m.txid and m.n_tx = 1 and m.n_src = 1;
