import { describe, it, expect } from 'vitest';
import { readAdminSection, saveAdminSection, ADMIN_SECTIONS } from '../adminSections';

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe('admin sections', () => {
  it('starts on Sessions', () => {
    expect(readAdminSection(mem())).toBe('sessions');
    expect(readAdminSection(null)).toBe('sessions');
  });
  it('remembers the last section', () => {
    const s = mem();
    saveAdminSection('money', s);
    expect(readAdminSection(s)).toBe('money');
  });
  it('ignores unknown or broken storage', () => {
    const s = mem();
    s.setItem('cc-admin-section', 'nope');
    expect(readAdminSection(s)).toBe('sessions');
    expect(readAdminSection({ getItem: () => { throw new Error('blocked'); } })).toBe('sessions');
    expect(() => saveAdminSection('club', { setItem: () => { throw new Error('blocked'); } })).not.toThrow();
  });
  it('has four sections with unique ids', () => {
    expect(new Set(ADMIN_SECTIONS.map(s => s.id)).size).toBe(4);
  });
});
