import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HIDDEN_GRACE_MS, makeDebouncer, startLiveTables, type LiveTable } from '../realtime';

vi.mock('../supabase', () => ({ supabase: {} }));

type Handler = (payload: unknown) => void;

function fakeClient() {
  const state = { opened: 0, removed: 0, handlers: new Map<string, Handler>() };
  const client = {
    channel: () => {
      state.opened++;
      const ch = {
        on: (_t: string, f: { table: string }, h: Handler) => { state.handlers.set(f.table, h); return ch; },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: () => { state.removed++; return Promise.resolve('ok'); },
  };
  return { client, state };
}

function fakeDoc(initial: DocumentVisibilityState = 'visible') {
  const target = new EventTarget();
  const doc = {
    visibilityState: initial,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  const set = (v: DocumentVisibilityState) => { doc.visibilityState = v; target.dispatchEvent(new Event('visibilitychange')); };
  return { doc: doc as unknown as Document, set };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('makeDebouncer', () => {
  it('runs once after a burst', () => {
    const fn = vi.fn();
    const d = makeDebouncer(400);
    for (let i = 0; i < 28; i++) d(fn);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('runs immediately with 0 ms', () => {
    const fn = vi.fn();
    makeDebouncer(0)(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('startLiveTables', () => {
  it('coalesces a burst of changes per group', () => {
    const { client, state } = fakeClient();
    const { doc } = fakeDoc();
    const reload = vi.fn();
    const tables: LiveTable[] = [
      { table: 'rsvps', group: 'r', onChange: reload },
      { table: 'guests', group: 'r', onChange: reload },
    ];
    startLiveTables(client, doc, 'x', () => tables, () => ({}));
    for (let i = 0; i < 10; i++) state.handlers.get('rsvps')!({});
    state.handlers.get('guests')!({});
    vi.advanceTimersByTime(1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('closes after the app is hidden a while, reopens and reloads on return', () => {
    const { client, state } = fakeClient();
    const { doc, set } = fakeDoc();
    const onResume = vi.fn();
    startLiveTables(client, doc, 'x', () => [{ table: 't', onChange: () => {} }], () => ({ onResume }));
    expect(state.opened).toBe(1);

    set('hidden');
    vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1);
    expect(state.removed).toBe(0);
    vi.advanceTimersByTime(1);
    expect(state.removed).toBe(1);

    set('visible');
    expect(state.opened).toBe(2);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('keeps the channel through a quick switch away', () => {
    const { client, state } = fakeClient();
    const { doc, set } = fakeDoc();
    const onResume = vi.fn();
    startLiveTables(client, doc, 'x', () => [{ table: 't', onChange: () => {} }], () => ({ onResume }));
    set('hidden');
    vi.advanceTimersByTime(5_000);
    set('visible');
    vi.advanceTimersByTime(HIDDEN_GRACE_MS * 2);
    expect(state.removed).toBe(0);
    expect(state.opened).toBe(1);
    expect(onResume).not.toHaveBeenCalled();
  });

  it('cleanup closes the channel and drops pending reloads', () => {
    const { client, state } = fakeClient();
    const { doc } = fakeDoc();
    const reload = vi.fn();
    const stop = startLiveTables(client, doc, 'x', () => [{ table: 't', onChange: reload }], () => ({}));
    state.handlers.get('t')!({});
    stop();
    vi.advanceTimersByTime(1000);
    expect(state.removed).toBe(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
