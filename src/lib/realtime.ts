// Live updates that go quiet when nobody is looking.
//
// A Supabase realtime channel keeps a WebSocket open with a heartbeat every
// ~25 s, which keeps the phone's radio awake. Phones and laptops leave a
// home-screen app "open" in the background for hours, so every screen that
// listens for changes goes through this hook instead of calling
// supabase.channel() itself. It:
//
//  - closes the channel once the app has been hidden for HIDDEN_GRACE_MS (a
//    quick switch to a banking app to pay doesn't drop it). When the last
//    channel closes, supabase-js closes the WebSocket too.
//  - reopens it when the app is visible again and calls onResume, so the
//    screen reloads once and catches anything it missed while closed.
//  - coalesces bursts. Finalizing a session writes one transaction per player;
//    without this each row would trigger its own full reload.
import { useEffect, useRef } from 'react';
import { supabase } from './supabase';

export const HIDDEN_GRACE_MS = 30_000;
export const DEFAULT_DEBOUNCE_MS = 400;

type ChangeEvent = '*' | 'INSERT' | 'UPDATE' | 'DELETE';

export interface LiveTable {
  table: string;
  event?: ChangeEvent;
  /** Called after changes stop arriving for `debounceMs`. Gets the last payload. */
  onChange: (payload: unknown) => void;
  /** Tables with the same group share one debounced call. Defaults to the table name. */
  group?: string;
  /** 0 calls onChange for every change (needed when the payload itself is used). */
  debounceMs?: number;
}

export interface LiveOptions {
  /** Reload after the channel was closed while the app was hidden. */
  onResume?: () => void;
  /** false keeps the channel closed (e.g. a screen that isn't ready yet). */
  enabled?: boolean;
}

/** Runs `fn` once, `ms` after the last call. Exported for tests. */
export function makeDebouncer(ms: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = (fn: () => void) => {
    if (ms <= 0) { fn(); return; }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn(); }, ms);
  };
  run.cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  return run;
}

/** The bits of the Supabase client and document this needs (tests pass fakes). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { channel: (name: string) => any; removeChannel: (ch: any) => unknown };
type Doc = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

/**
 * Opens the channel and keeps it open only while the app is visible.
 * Returns a cleanup function. The hook below is the normal way in.
 */
export function startLiveTables(
  client: Client,
  doc: Doc | undefined,
  name: string,
  getTables: () => LiveTable[],
  getOptions: () => LiveOptions,
) {
  const debouncers = new Map<string, ReturnType<typeof makeDebouncer>>();
  const lastPayload = new Map<string, unknown>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let channel: any = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let closedWhileHidden = false;

  const open = () => {
    if (channel) return;
    let ch = client.channel(name);
    getTables().forEach((t, i) => {
      const group = t.group ?? t.table;
      if (!debouncers.has(group)) debouncers.set(group, makeDebouncer(t.debounceMs ?? DEFAULT_DEBOUNCE_MS));
      ch = ch.on(
        'postgres_changes',
        { event: t.event ?? '*', schema: 'public', table: t.table },
        (payload: unknown) => {
          lastPayload.set(group, payload);
          debouncers.get(group)!(() => {
            // Look the handler up now, so it sees the latest render's state.
            const current = getTables()[i] ?? t;
            current.onChange(lastPayload.get(group));
          });
        },
      );
    });
    channel = ch.subscribe();
  };

  const close = () => {
    debouncers.forEach(d => d.cancel());
    if (channel) { void client.removeChannel(channel); channel = null; }
  };

  const onVisibility = () => {
    if (!doc) return;
    if (doc.visibilityState === 'hidden') {
      if (hideTimer || !channel) return;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        close();
        closedWhileHidden = true;
      }, HIDDEN_GRACE_MS);
    } else {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      if (closedWhileHidden) {
        closedWhileHidden = false;
        open();
        getOptions().onResume?.();
      }
    }
  };

  if (!doc || doc.visibilityState !== 'hidden') open();
  else closedWhileHidden = true; // started in the background: open on first view
  doc?.addEventListener('visibilitychange', onVisibility);

  return () => {
    doc?.removeEventListener('visibilitychange', onVisibility);
    if (hideTimer) clearTimeout(hideTimer);
    close();
  };
}

/**
 * Subscribe to Postgres changes on `tables` while the app is in use.
 * Handlers may change every render; the channel is only rebuilt when the
 * channel name or the list of tables/events changes.
 */
export function useLiveTables(name: string, tables: LiveTable[], options: LiveOptions = {}) {
  const tablesRef = useRef(tables);
  tablesRef.current = tables;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const enabled = options.enabled !== false;
  const shape = tables.map(t => `${t.table}:${t.event ?? '*'}`).join(',');

  useEffect(() => {
    if (!enabled) return;
    return startLiveTables(
      supabase,
      typeof document === 'undefined' ? undefined : document,
      name,
      () => tablesRef.current,
      () => optionsRef.current,
    );
  }, [name, shape, enabled]);
}
