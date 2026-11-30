import { describe, it, expect } from 'vitest';
import { isAdminTopUpNote } from '../adminTopUps';

describe('isAdminTopUpNote', () => {
  it('keeps confirmed payments and manual admin top-ups', () => {
    expect(isAdminTopUpNote('Payment Deposit Confirmed by Admin · balance $1.00 → $21.00')).toBe(true);
    expect(isAdminTopUpNote('cash at court')).toBe(true);
    expect(isAdminTopUpNote(null)).toBe(true);
  });
  it('drops transfer credits (already listed) and match reversals', () => {
    expect(isAdminTopUpNote('Transfer Deposit Confirmed by Admin · balance $0.00 → $50.00')).toBe(false);
    expect(isAdminTopUpNote('Reversal Credit — Removed from Match 2026-11-01')).toBe(false);
    expect(isAdminTopUpNote('Guest Reversal — Removed Bob from Match 2026-11-01')).toBe(false);
  });
});
