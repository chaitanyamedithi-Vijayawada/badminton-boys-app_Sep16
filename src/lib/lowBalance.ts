// Who counts as "running low": one rule for the Players tab, Club Fund and the
// low-balance reminder emails (supabase/functions/low-balance-reminders/logic.ts
// uses the same threshold, default and exclusions).
//   - threshold: settings.low_balance_threshold (Admin → Low balance reminders), default $10
//   - left out: archived players, the fund holder (settings.fund_manager) and the
//     treasurer account (settings.treasurer); a fund holder's negative balance is
//     money the club owes them, not a low wallet
//   - drop-in players (settings.dropin_players) are left out too: they pay on
//     their own, so their balance is never "low"
//   - balances compared in whole cents

import { parseDropIns } from './payments';

export const DEFAULT_LOW_BALANCE = 10;

export interface LowBalanceRule { threshold: number; excludedNames: string[]; excludedIds?: string[] }

export function lowBalanceRule(settings: Record<string, string | undefined>): LowBalanceRule {
  const raw = settings.low_balance_threshold;
  const n = Number(raw);
  const threshold = raw !== undefined && raw !== '' && Number.isFinite(n) ? Math.min(1000, Math.max(0, n)) : DEFAULT_LOW_BALANCE;
  const excludedNames = [settings.fund_manager || '', settings.treasurer || ''].map(s => s.trim()).filter(Boolean);
  return { threshold, excludedNames, excludedIds: parseDropIns(settings.dropin_players) };
}

export function isExcludedMember(name: string, rule: LowBalanceRule): boolean {
  const n = name.trim().toLowerCase();
  return rule.excludedNames.some(e => e.toLowerCase() === n);
}

export function isLowBalance(p: { id?: string | null; name: string; balance: number; archived?: boolean | null }, rule: LowBalanceRule): boolean {
  if (p.archived || isExcludedMember(p.name, rule)) return false;
  if (p.id && rule.excludedIds?.includes(String(p.id))) return false;
  return Math.round(Number(p.balance) * 100) / 100 < rule.threshold;
}
