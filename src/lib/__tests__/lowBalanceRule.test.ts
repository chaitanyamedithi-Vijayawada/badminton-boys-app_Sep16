import { describe, it, expect } from 'vitest';
import { lowBalanceRule, isLowBalance, DEFAULT_LOW_BALANCE } from '../lowBalance';
import { readSettings } from '../../../supabase/functions/low-balance-reminders/logic';

describe('low balance rule', () => {
  const rule = lowBalanceRule({ low_balance_threshold: '30', fund_manager: 'Holder', treasurer: 'Treasurer' });

  it('reads the threshold, defaulting like the reminder emails', () => {
    expect(rule.threshold).toBe(30);
    expect(lowBalanceRule({}).threshold).toBe(DEFAULT_LOW_BALANCE);
    expect(lowBalanceRule({ low_balance_threshold: 'abc' }).threshold).toBe(DEFAULT_LOW_BALANCE);
    expect(lowBalanceRule({ low_balance_threshold: '0' }).threshold).toBe(0);
  });

  it('leaves out archived players, the fund holder and the treasurer', () => {
    expect(isLowBalance({ name: 'Ann', balance: 22.35 }, rule)).toBe(true);
    expect(isLowBalance({ name: 'holder ', balance: -1995 }, rule)).toBe(false);
    expect(isLowBalance({ name: 'Treasurer', balance: -0.004 }, rule)).toBe(false);
    expect(isLowBalance({ name: 'Old', balance: 1, archived: true }, rule)).toBe(false);
  });

  it('compares in whole cents', () => {
    expect(isLowBalance({ name: 'Bo', balance: 29.996 }, rule)).toBe(false);
    expect(isLowBalance({ name: 'Bo', balance: 29.994 }, rule)).toBe(true);
  });
});

describe('reminder emails use the same rule', () => {
  it('matches low-balance-reminders/logic.ts on threshold and exclusions', () => {
    const map = { low_balance_threshold: '30', fund_manager: 'Holder', treasurer: 'Treasurer' };
    const server = readSettings(map);
    const app = lowBalanceRule(map);
    expect(app.threshold).toBe(server.threshold);
    expect(app.excludedNames).toEqual(server.excludedNames);
    expect(lowBalanceRule({}).threshold).toBe(readSettings({}).threshold);
  });
});
