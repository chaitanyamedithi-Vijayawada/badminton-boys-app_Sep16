import { describe, it, expect, vi, afterEach } from 'vitest';
import { DemoDatabase, createDemoClient } from '../demo/client';
import { buildDemoTables, DEMO_MEMBERS } from '../demo/seed';
import { DEMO_PLAYER } from '../demo/mode';
import { DEFAULT_PLAY_DAYS, upcomingWeekKey, wallClockNow } from '../schedule';

function makeClient() {
  const db = new DemoDatabase(buildDemoTables());
  return { db, client: createDemoClient(db, { playerName: DEMO_PLAYER }) };
}

afterEach(() => vi.restoreAllMocks());

describe('demo club data', () => {
  it('uses only the fictional members, with one admin and the guest as a member', () => {
    const t = buildDemoTables();
    const names = t.players.map(p => p.name);
    expect(names).toEqual(DEMO_MEMBERS.map(m => m.name));
    expect(t.players.filter(p => p.role === 'admin')).toHaveLength(1);
    expect(t.players.find(p => p.name === DEMO_PLAYER)?.role).toBe('player');
    // Every name used anywhere in the demo belongs to a demo member (or a demo guest friend).
    const known = new Set([...names, 'Ravi']);
    t.rsvps.forEach(r => expect(known.has(String(r.player_name))).toBe(true));
    t.attendance.forEach(r => expect(known.has(String(r.player_name))).toBe(true));
  });

  it('has RSVPs for every upcoming play day and a waitlist on one of them', () => {
    const t = buildDemoTables();
    const tz = String(t.settings.find(s => s.key === 'club_timezone')?.value);
    const now = wallClockNow(tz);
    DEFAULT_PLAY_DAYS.forEach(pd => {
      const week = upcomingWeekKey(pd, now);
      expect(t.rsvps.some(r => r.day === pd.id && r.week === week)).toBe(true);
    });
    const courts = JSON.parse(String(t.settings.find(s => s.key === 'courts_wednesday')?.value));
    const goingWed = t.rsvps.filter(r => r.day === 'wednesday' && r.status === 'going').length;
    expect(goingWed).toBeGreaterThan(courts.length * 4);
  });

  it('balances add up from the ledger like the real app', () => {
    const t = buildDemoTables();
    const charged = t.transactions.filter(x => x.type === 'match_charge').reduce((s, x) => s + Number(x.amount), 0);
    const billed = t.completed_sessions.reduce((s, c) => s + Number(c.per_person) * Number(c.players_count), 0);
    expect(Math.abs(-charged - billed)).toBeLessThan(0.01);
  });
});

describe('demo client', () => {
  it('reads with filters, order, limit and single', async () => {
    const { client } = makeClient();
    const { data } = await client.from('players').select('id, name').eq('role', 'admin').order('name').limit(5);
    expect((data as { name: string }[]).map(p => p.name)).toEqual(['Priya Nair']);
    const one = await client.from('players').select('*').eq('name', DEMO_PLAYER).single();
    expect((one.data as { name: string }).name).toBe(DEMO_PLAYER);
    const none = await client.from('players').select('*').eq('name', 'Nobody').maybeSingle();
    expect(none.data).toBeNull();
    expect(none.error).toBeNull();
  });

  it('joins players(name) onto transactions', async () => {
    const { client } = makeClient();
    const { data } = await client.from('transactions').select('id, amount, players!inner(name)').eq('type', 'top_up').limit(1);
    expect((data as { players: { name: string } }[])[0].players.name).toBeTruthy();
  });

  it('insert, upsert, update and delete change memory only', async () => {
    const { client, db } = makeClient();
    const before = db.rows('settings').length;
    await client.from('settings').upsert({ key: 'club_name', value: 'Renamed' }, { onConflict: 'key' });
    expect(db.rows('settings').length).toBe(before);
    expect(db.rows('settings').find(s => s.key === 'club_name')?.value).toBe('Renamed');

    const ins = await client.from('broadcast_messages').insert({ content: 'hi', sent_by: DEMO_PLAYER }).select().single();
    expect((ins.data as { id: number }).id).toBeTypeOf('number');

    await client.from('rsvps').update({ status: 'skip' }).eq('player_name', 'Priya Nair').eq('day', 'wednesday');
    expect(db.rows('rsvps').find(r => r.player_name === 'Priya Nair' && r.day === 'wednesday')?.status).toBe('skip');

    await client.from('rsvps').delete().eq('player_name', DEMO_PLAYER);
    expect(db.rows('rsvps').some(r => r.player_name === DEMO_PLAYER)).toBe(false);
  });

  it('only acts on rows still pending (same rule as the real confirm buttons)', async () => {
    const { client } = makeClient();
    const pending = await client.from('payments').select('id').eq('status', 'pending').single();
    const id = (pending.data as { id: string }).id;
    const first = await client.from('payments').update({ status: 'confirmed' }).eq('id', id).eq('status', 'pending').select('id');
    const second = await client.from('payments').update({ status: 'confirmed' }).eq('id', id).eq('status', 'pending').select('id');
    expect(first.data).toHaveLength(1);
    expect(second.data).toHaveLength(0);
  });

  it('tells realtime listeners about changes', async () => {
    const { client } = makeClient();
    const seen: string[] = [];
    const ch = client.channel('x').on('postgres_changes', { event: '*', table: 'rsvps' }, () => seen.push('rsvps')).subscribe();
    await client.from('rsvps').insert({ week: 'w', day: 'saturday', player_name: DEMO_PLAYER, status: 'going' });
    await new Promise(r => setTimeout(r, 5));
    expect(seen).toEqual(['rsvps']);
    await client.removeChannel(ch);
  });

  it('refuses server actions and never touches the network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { client } = makeClient();
    const fn = await client.functions.invoke('pin-auth');
    expect(fn.error).toBeTruthy();
    const rpc = await client.rpc('set_player_admin');
    expect(rpc.error).toBeTruthy();
    const up = await client.storage.from('avatars').upload();
    expect(up.error).toBeTruthy();
    await client.from('transactions').select('*');
    await client.from('players').update({ archived: true }).eq('name', 'Noah Kim');
    const s = await client.auth.getSession();
    expect(s.data.session?.user.app_metadata.is_admin).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
