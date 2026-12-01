-- Wallet balance per player, added up in the database.
--
-- Why: the app used to download every row of `transactions` and add them up
-- in the browser. Supabase returns at most 1,000 rows per request, so once the
-- ledger passed 1,000 rows the newest charges were silently left out and
-- balances showed too high. This view returns one row per player instead,
-- which stays small and fast however long the ledger gets.
--
-- security_invoker: the view runs with the caller's rights, so it shows only
-- the ledger rows that caller could already read from `transactions` (same
-- RLS rules, no new access). Read-only.

create or replace view public.player_balances
with (security_invoker = true) as
select
  player_id,
  coalesce(sum(amount), 0)                          as balance,
  coalesce(sum(amount) filter (where amount >= 0), 0)  as receivables,
  coalesce(-sum(amount) filter (where amount < 0), 0)  as payables,
  count(*)                                          as txn_count
from public.transactions
group by player_id;

revoke all on public.player_balances from public, anon, authenticated;
grant select on public.player_balances to anon, authenticated;

-- Speeds up the per-player ledger reads (session cards, statements).
create index if not exists transactions_player_id_created_at_idx
  on public.transactions (player_id, created_at);
