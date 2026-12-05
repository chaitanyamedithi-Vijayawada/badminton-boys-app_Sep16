import { describe, it, expect } from 'vitest';
import { scopeBuilder, scopeConflict, pickClub } from '../clubScope';

// A stand-in query builder that records what it was asked to do.
function fakeBuilder() {
  const calls: unknown[][] = [];
  const chain = { eq: (c: string, v: unknown) => { calls.push(['eq', c, v]); return chain; } };
  const b = {
    calls,
    select: (...a: unknown[]) => { calls.push(['select', ...a]); return chain; },
    update: (v: unknown) => { calls.push(['update', v]); return chain; },
    delete: () => { calls.push(['delete']); return chain; },
    insert: (r: unknown, o?: unknown) => { calls.push(['insert', r, o]); return chain; },
    upsert: (r: unknown, o?: unknown) => { calls.push(['upsert', r, o]); return chain; },
  };
  return b;
}

describe('club scope', () => {
  it('filters reads, updates and deletes by club', () => {
    const b = fakeBuilder();
    const s = scopeBuilder(b, 'rsvps', 'c1');
    s.select('*'); s.update({ status: 'out' }); s.delete();
    expect(b.calls.filter(c => c[0] === 'eq')).toEqual([['eq', 'club_id', 'c1'], ['eq', 'club_id', 'c1'], ['eq', 'club_id', 'c1']]);
  });

  it('adds the club to inserted rows without overriding one already set', () => {
    const b = fakeBuilder();
    scopeBuilder(b, 'transactions', 'c1').insert([{ amount: 5 }, { amount: 6, club_id: 'c2' }]);
    expect(b.calls[0][1]).toEqual([{ amount: 5, club_id: 'c1' }, { amount: 6, club_id: 'c2' }]);
  });

  it('turns single-club upsert keys into per-club keys', () => {
    const b = fakeBuilder();
    scopeBuilder(b, 'settings', 'c1').upsert({ key: 'court_rate', value: '45' }, { onConflict: 'key' });
    expect(b.calls[0]).toEqual(['upsert', { key: 'court_rate', value: '45', club_id: 'c1' }, { onConflict: 'club_id,key' }]);
    expect(scopeConflict('week,day,player_name')).toBe('club_id,week,day,player_name');
    expect(scopeConflict('session_id,player_name')).toBe('session_id,player_name');
    expect(scopeConflict('id')).toBe('id');
    expect(scopeConflict(undefined)).toBeUndefined();
  });

  it('leaves non-club tables and the no-club state alone', () => {
    const b = fakeBuilder();
    expect(scopeBuilder(b, 'warmup_exercises', 'c1')).toBe(b);
    expect(scopeBuilder(b, 'rsvps', null)).toBe(b);
  });

  it('picks the last-used club, else the first', () => {
    const m = [{ club_id: 'a', player_id: '1', player_name: 'X' }, { club_id: 'b', player_id: '2', player_name: 'X' }];
    expect(pickClub(m, 'b')).toBe('b');
    expect(pickClub(m, 'zzz')).toBe('a');
    expect(pickClub([], 'b')).toBeNull();
  });
});

describe('server copy', () => {
  it('supabase/functions/_shared/clubScope.ts is identical to src/lib/clubScope.ts', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const root = resolve(__dirname, '../../..');
    expect(readFileSync(resolve(root, 'supabase/functions/_shared/clubScope.ts'), 'utf8'))
      .toBe(readFileSync(resolve(root, 'src/lib/clubScope.ts'), 'utf8'));
  });
});

describe('installClubScope functions header', () => {
  it('sends X-Club-Id even when functions is a getter returning a new client each time', async () => {
    const { installClubScope, setClubId } = await import('../clubScope');
    const seen: Record<string, string>[] = [];
    class Fake {
      from() { return {}; }
      get functions() {
        return { invoke: (_n: string, o: { headers?: Record<string, string> } = {}) => { seen.push(o.headers ?? {}); return Promise.resolve({}); } };
      }
    }
    const c = installClubScope(new Fake() as unknown as { from: (t: string) => unknown; functions: { invoke: (n: string, o?: { headers?: Record<string, string> }) => unknown } });
    setClubId('11111111-1111-1111-1111-111111111111');
    await c.functions.invoke('pin-auth', { body: {} } as never);
    expect(seen[0]['X-Club-Id']).toBe('11111111-1111-1111-1111-111111111111');
  });
});
