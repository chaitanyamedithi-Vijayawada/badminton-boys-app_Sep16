import { describe, expect, it } from 'vitest';
import { hiddenAdmins, homeAdmins, HIDDEN_ADMINS_KEY } from '../homeAdmins';

describe('homeAdmins', () => {
  it('hides the listed admins', () => {
    expect(homeAdmins(['A', 'B', 'C'], { [HIDDEN_ADMINS_KEY]: '["B"]' })).toEqual(['A', 'C']);
  });
  it('shows everyone when nothing is hidden or the setting is broken', () => {
    expect(homeAdmins(['A', 'B'], {})).toEqual(['A', 'B']);
    expect(homeAdmins(['A', 'B'], { [HIDDEN_ADMINS_KEY]: 'oops' })).toEqual(['A', 'B']);
    expect(hiddenAdmins({ [HIDDEN_ADMINS_KEY]: '{"a":1}' })).toEqual([]);
  });
});
