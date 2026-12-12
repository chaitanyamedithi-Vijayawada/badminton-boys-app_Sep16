import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  readPaymentConfig, applyPaymentRules, canRsvp, suggestedAmount, payAction, parseMethods,
} from '../payments';
import { allocateCents, splitEqually, methodKeyOf } from '../payments';

const charges = {
  playerCharges: [{ name: 'A', amount: 11.35 }, { name: 'B', amount: 5.675 }],
  guestCharges: [{ host: 'A', guest: 'G', amount: 11.35 }],
};

describe('readPaymentConfig', () => {
  it('defaults to today’s behaviour with nothing saved', () => {
    const cfg = readPaymentConfig({});
    expect(cfg).toMatchObject({ mode: 'wallet', priceMode: 'split', guestRule: 'host', currency: 'CAD', maxOwed: 30 });
    expect(cfg.methods).toEqual([]);
  });

  it('falls back to the old Interac recipient when no methods are saved', () => {
    const cfg = readPaymentConfig({ payment_recipient_email: 'pay@club.ca', payment_recipient_name: 'Fund Holder' });
    expect(cfg.methods).toEqual([{ type: 'interac', handle: 'pay@club.ca', payee: 'Fund Holder' }]);
  });

  it('ignores bad values', () => {
    const cfg = readPaymentConfig({ payment_mode: 'stripe', club_currency: 'dollars', fixed_price: 'abc', payment_methods: '{bad' });
    expect(cfg.mode).toBe('wallet');
    expect(cfg.currency).toBe('CAD');
    expect(cfg.fixedPrice).toBe(0);
    expect(cfg.methods).toEqual([]);
  });

  it('drops malformed methods and caps the list at 8', () => {
    const list = [{ type: 'upi', handle: 'x@bank' }, { type: 'crypto', handle: 'w' }, { type: 'paypal', handle: '' }, { type: 'cash', handle: '' }];
    expect(parseMethods(JSON.stringify(list))).toEqual([{ type: 'upi', handle: 'x@bank' }, { type: 'cash', handle: '' }]);
    const many = Array.from({ length: 12 }, (_, i) => ({ type: 'other', handle: `h${i}` }));
    expect(parseMethods(JSON.stringify(many))).toHaveLength(8);
  });
});

describe('applyPaymentRules', () => {
  it('leaves charges unchanged by default', () => {
    expect(applyPaymentRules(readPaymentConfig({}), charges)).toEqual(charges);
  });

  it('charges nobody when payments are off', () => {
    expect(applyPaymentRules(readPaymentConfig({ payment_mode: 'off' }), charges))
      .toEqual({ playerCharges: [], guestCharges: [] });
  });

  it('uses the fixed price for players and host-paid guests', () => {
    const out = applyPaymentRules(readPaymentConfig({ price_mode: 'fixed', fixed_price: '8' }), charges);
    expect(out.playerCharges.map(c => c.amount)).toEqual([8, 8]);
    expect(out.guestCharges).toEqual([{ host: 'A', guest: 'G', amount: 8 }]);
  });

  it('skips guest charges when guests pay in person', () => {
    const out = applyPaymentRules(readPaymentConfig({ guest_rule: 'in_person' }), charges);
    expect(out.playerCharges).toEqual(charges.playerCharges);
    expect(out.guestCharges).toEqual([]);
  });
});

describe('canRsvp', () => {
  it('wallet: needs the minimum balance', () => {
    const cfg = readPaymentConfig({});
    expect(canRsvp(cfg, 29.99, 30)).toBe(false);
    expect(canRsvp(cfg, 30, 30)).toBe(true);
    expect(canRsvp(cfg, -50, 0)).toBe(true);
  });

  it('pay per session: blocked only when owing more than the limit', () => {
    const cfg = readPaymentConfig({ payment_mode: 'per_session', max_owed: '30' });
    expect(canRsvp(cfg, -30, 30)).toBe(true);
    expect(canRsvp(cfg, -30.01, 30)).toBe(false);
    expect(canRsvp(readPaymentConfig({ payment_mode: 'per_session', max_owed: '0' }), -500, 30)).toBe(true);
  });

  it('off: never blocked', () => {
    expect(canRsvp(readPaymentConfig({ payment_mode: 'off' }), -500, 30)).toBe(true);
  });
});

describe('suggestedAmount', () => {
  it('per session suggests what is owed', () => {
    const cfg = readPaymentConfig({ payment_mode: 'per_session' });
    expect(suggestedAmount(cfg, -12.345)).toBe(12.35);
    expect(suggestedAmount(cfg, 4)).toBe(0);
  });
  it('wallet suggests a top-up, at least what is owed', () => {
    const cfg = readPaymentConfig({});
    expect(suggestedAmount(cfg, 20)).toBe(50);
    expect(suggestedAmount(cfg, -80)).toBe(80);
  });
});

describe('payAction', () => {
  it('UPI opens the UPI app with amount and currency', () => {
    const a = payAction({ type: 'upi', handle: 'club@okbank', payee: 'Club' }, 150, 'INR', 'Sat game');
    expect(a).toEqual({ kind: 'link', label: 'Open UPI app', href: 'upi://pay?pa=club%40okbank&pn=Club&am=150.00&cu=INR&tn=Sat%20game' });
  });
  it('PayPal.me link with amount', () => {
    expect(payAction({ type: 'paypal', handle: 'https://paypal.me/clubfund' }, 12.5, 'USD', ''))
      .toMatchObject({ kind: 'link', href: 'https://paypal.me/clubfund/12.50USD' });
  });
  it('Venmo link with amount', () => {
    expect(payAction({ type: 'venmo', handle: '@club-fund' }, 10, 'USD', 'Wed'))
      .toMatchObject({ kind: 'link', href: 'https://venmo.com/club-fund?txn=pay&amount=10.00&note=Wed' });
  });
  it('Interac and bank copy the details; cash does nothing', () => {
    expect(payAction({ type: 'interac', handle: 'pay@club.ca' }, 10, 'CAD', '')).toEqual({ kind: 'copy', text: 'pay@club.ca', label: 'Copy email' });
    expect(payAction({ type: 'bank', handle: 'Acct 123' }, 10, 'GBP', '').kind).toBe('copy');
    expect(payAction({ type: 'cash', handle: '' }, 10, 'CAD', '').kind).toBe('none');
  });
  it('odd PayPal handles are copied, not linked', () => {
    expect(payAction({ type: 'paypal', handle: 'me at mail dot com' }, 10, 'USD', '').kind).toBe('copy');
  });
});

describe('server copy', () => {
  it('supabase/functions/_shared/payments.ts is identical to src/lib/payments.ts', () => {
    const root = resolve(__dirname, '../../..');
    const app = readFileSync(resolve(root, 'src/lib/payments.ts'), 'utf8');
    const server = readFileSync(resolve(root, 'supabase/functions/_shared/payments.ts'), 'utf8');
    expect(server).toBe(app);
  });
});

describe('allocateCents', () => {
  it('splits by weight in whole cents that add up exactly', () => {
    expect(allocateCents(45.4, [1, 1, 1])).toEqual([15.14, 15.13, 15.13]);
    expect(allocateCents(100, [2, 1])).toEqual([66.67, 33.33]);
    expect(allocateCents(10, [0, 1, 0])).toEqual([0, 10, 0]);
    expect(allocateCents(10, [])).toEqual([]);
    expect(allocateCents(0, [1, 2])).toEqual([0, 0]);
    const s = allocateCents(181.6, Array(26).fill(2));
    expect(s.reduce((a, b) => a + Math.round(b * 100), 0)).toBe(18160);
  });

  it('splits an extra session equally, guests charged to their host', () => {
    const r = splitEqually(45.4, ['A', 'B'], [{ name: 'G', brought_by: 'A' }, { name: 'H' }]);
    expect(r.playerCharges).toEqual([{ name: 'A', amount: 11.35 }, { name: 'B', amount: 11.35 }]);
    expect(r.guestCharges).toEqual([{ host: 'A', guest: 'G', amount: 11.35 }]);
  });
});

describe('methodKeyOf', () => {
  it('reads stored labels and keys', () => {
    expect(methodKeyOf('Interac')).toBe('interac');
    expect(methodKeyOf('Interac e-Transfer')).toBe('interac');
    expect(methodKeyOf('Zelle')).toBe('zelle');
    expect(methodKeyOf('cash')).toBe('cash');
    expect(methodKeyOf('Cheque')).toBe('other');
    expect(methodKeyOf(undefined)).toBe('other');
  });
});

describe('drop-in players', () => {
  it('reads dropin_players and ignores junk', async () => {
    const { readPaymentConfig, parseDropIns } = await import('../payments');
    expect(readPaymentConfig({}).dropInIds).toEqual([]);
    expect(readPaymentConfig({ dropin_players: '["a","b","a"," "]' }).dropInIds).toEqual(['a', 'b']);
    expect(parseDropIns('not json')).toEqual([]);
    expect(parseDropIns('{"a":1}')).toEqual([]);
  });

  it('skips drop-ins and their guests, others pay the same share', async () => {
    const { readPaymentConfig, applyPaymentRules, splitEqually, skipDropIns, dropInNamesOf } = await import('../payments');
    const cfg = readPaymentConfig({ dropin_players: '["id-b"]' });
    const players = [{ id: 'id-a', name: 'A' }, { id: 'id-b', name: 'B' }, { id: 'id-c', name: 'C' }];
    const all = applyPaymentRules(cfg, splitEqually(30, ['A', 'B', 'C'], [{ name: 'G', brought_by: 'B' }]));
    const out = skipDropIns(all, dropInNamesOf(cfg, players));
    expect(out.playerCharges).toEqual([{ name: 'A', amount: 7.5 }, { name: 'C', amount: 7.5 }]);
    expect(out.guestCharges).toEqual([]);
  });

  it('drop-ins are never low balance', async () => {
    const { lowBalanceRule, isLowBalance } = await import('../lowBalance');
    const rule = lowBalanceRule({ dropin_players: '["x"]' });
    expect(isLowBalance({ id: 'x', name: 'X', balance: -50 }, rule)).toBe(false);
    expect(isLowBalance({ id: 'y', name: 'Y', balance: -50 }, rule)).toBe(true);
  });
});
