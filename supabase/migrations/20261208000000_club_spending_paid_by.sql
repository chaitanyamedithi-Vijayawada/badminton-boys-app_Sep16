-- Club spending: record who paid for each court booking and each birdie/other
-- purchase, and whether a misc purchase was birdies or something else. With
-- this, Wallet → Club Fund can show whether the fund holder is being paid back.
--
-- Additive only: two nullable columns per table, no money rows change.
-- paid_by NULL means the club's fund holder (settings.fund_manager) paid.

alter table public.court_payments
  add column if not exists paid_by uuid references public.players(id) on delete set null;

alter table public.misc_charges
  add column if not exists paid_by uuid references public.players(id) on delete set null,
  add column if not exists category text not null default 'other'
    check (category in ('birdies', 'other'));

-- Existing purchases: anything whose note mentions birdies/shuttles is birdies.
update public.misc_charges
   set category = 'birdies'
 where category = 'other'
   and (note ilike '%birdie%' or note ilike '%shuttle%');

create index if not exists court_payments_paid_by_idx on public.court_payments (paid_by);
create index if not exists misc_charges_paid_by_idx on public.misc_charges (paid_by);
