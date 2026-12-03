import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readAlertPrefs, wantsAlert, isAlertKind, ALERT_KINDS } from '../alertPrefs';

describe('alert prefs', () => {
  it('everything is on when nothing is saved', () => {
    for (const k of ALERT_KINDS) {
      expect(wantsAlert(null, k)).toBe(true);
      expect(wantsAlert({}, k)).toBe(true);
      expect(wantsAlert('not json', k)).toBe(true);
    }
  });
  it('only an explicit false turns an alert off', () => {
    expect(wantsAlert({ reminder: false }, 'reminder')).toBe(false);
    expect(wantsAlert({ reminder: false }, 'payment')).toBe(true);
    expect(wantsAlert({ reminder: 'false' }, 'reminder')).toBe(true);
    expect(wantsAlert('{"waitlist":false}', 'waitlist')).toBe(false);
  });
  it('drops unknown keys', () => {
    expect(readAlertPrefs({ nope: false, payment: false })).toEqual({ payment: false });
    expect(readAlertPrefs([false])).toEqual({});
  });
  it('knows its kinds', () => {
    expect(isAlertKind('cancel_by')).toBe(true);
    expect(isAlertKind('all')).toBe(false);
  });
});

describe('server copy', () => {
  it('supabase/functions/_shared/alertPrefs.ts is identical to src/lib/alertPrefs.ts', () => {
    const root = resolve(__dirname, '../../..');
    const app = readFileSync(resolve(root, 'src/lib/alertPrefs.ts'), 'utf8');
    const server = readFileSync(resolve(root, 'supabase/functions/_shared/alertPrefs.ts'), 'utf8');
    expect(server).toBe(app);
  });
});
