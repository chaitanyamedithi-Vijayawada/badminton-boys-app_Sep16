// Player emails, by player id. Emails aren't readable from the players table
// any more (step 3d): you see your own, and an unlocked admin sees their
// club's, through club_player_emails(). Before that change (or in the demo
// club) the table still has them, so fall back to reading it.
import { supabase } from './supabase';

export async function loadEmailMap(): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  const { data, error } = await supabase.rpc('club_player_emails');
  if (!error && Array.isArray(data)) {
    (data as { player_id: string; email: string | null }[]).forEach(r => { if (r.email) map[r.player_id] = r.email; });
    return map;
  }
  const { data: rows } = await supabase.from('players').select('id, email');
  ((rows ?? []) as { id: string; email?: string | null }[]).forEach(r => { if (r.email) map[r.id] = r.email; });
  return map;
}

/** Same, keyed by player name (names are unique within a club). */
export async function loadEmailMapByName(players: { id?: string | null; name: string }[]): Promise<Record<string, string>> {
  const byId = await loadEmailMap();
  const out: Record<string, string> = {};
  players.forEach(p => { if (p.id && byId[p.id]) out[p.name] = byId[p.id]; });
  return out;
}
