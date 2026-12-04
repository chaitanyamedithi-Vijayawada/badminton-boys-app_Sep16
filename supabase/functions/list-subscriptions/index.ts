import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { refuseUnlessTrusted } from "../_shared/security.ts";
import { clubClient, clubIdsFor } from "../_shared/clubs.ts";

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const OS_APP_ID = (Deno.env.get('ONESIGNAL_APP_ID') ?? '').trim();
const RAW_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY') ?? '';
const OS_API_KEY = RAW_KEY.trim();
// New OneSignal keys (os_v2_...) use the "Key" scheme; legacy keys use "Basic".
const OS_AUTH = `${OS_API_KEY.startsWith('os_v2_') ? 'Key' : 'Basic'} ${OS_API_KEY}`;

// Read-only. A player is 'reachable' if their OneSignal user (external_id =
// player name, set by OneSignal.login in the app) has at least one enabled push
// subscription. 'expired_token_only' = they have push subscriptions but none
// enabled (cleared data or revoked permission). Uses the v2 Users API, one call
// per player: the old v1 "view devices" endpoint refuses the new os_v2 keys.
type OsSub = { type?: string; enabled?: boolean };

async function pushState(name: string): Promise<'reachable' | 'expired' | 'none'> {
  const res = await fetch(
    `https://api.onesignal.com/apps/${OS_APP_ID}/users/by/external_id/${encodeURIComponent(name)}`,
    { headers: { 'Authorization': OS_AUTH } },
  );
  if (res.status === 404) return 'none';
  if (!res.ok) throw new Error(`OneSignal ${res.status}: ${await res.text()}`);
  const json = await res.json();
  const subs: OsSub[] = (json.subscriptions ?? []).filter((s: OsSub) => (s.type ?? '').endsWith('Push'));
  if (subs.length === 0) return 'none';
  return subs.some(s => s.enabled === true) ? 'reachable' : 'expired';
}

// Describes the configured key without revealing it, to debug a refused key.
// sha256 matches the digest Supabase shows next to the secret in the dashboard.
async function keyInfo() {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(RAW_KEY));
  const sha256 = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  const kind = OS_API_KEY.startsWith('os_v2_app_') ? 'app' : OS_API_KEY.startsWith('os_v2_org_') ? 'org'
    : OS_API_KEY.startsWith('os_v2_') ? 'v2-other' : 'legacy';
  let matchesApp: boolean | null = null;
  if (kind === 'app') {
    // os_v2_app_<app id in base32, 26 chars><secret>
    const b32 = OS_API_KEY.slice(10, 36).toUpperCase();
    const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const c of b32) bits += alpha.indexOf(c).toString(2).padStart(5, '0');
    let hex = '';
    for (let i = 0; i + 4 <= 128; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    matchesApp = hex === OS_APP_ID.replace(/-/g, '');
  }
  return { kind, length: OS_API_KEY.length, had_whitespace: RAW_KEY !== OS_API_KEY, matches_app: matchesApp, sha256 };
}

Deno.serve(async (req: Request) => {
  // Only the scheduled job (cron secret), other functions and unlocked admins.
  const refused = await refuseUnlessTrusted(req);
  if (refused) return refused;
  try {
    if (!OS_API_KEY || !OS_APP_ID) return new Response(JSON.stringify({ error: 'push not set up: ONESIGNAL_APP_ID and ONESIGNAL_REST_API_KEY are required' }), { status: 500 });

    // An admin sees their own club; a server call sees every club.
    type P = { id: string; name: string };
    const found: P[] = [];
    for (const clubId of await clubIdsFor(req)) {
      const { data } = await clubClient(supabase, clubId).from('players')
        .select('id, name').or('archived.is.null,archived.eq.false');
      found.push(...((data ?? []) as P[]));
    }
    // Devices on the new app use the login id as their push id; older ones the name.
    const { data: links } = await supabase.from('player_auth').select('player_id, user_id')
      .in('player_id', found.map(p => p.id));
    const loginOf = new Map((links ?? []).map((l: { player_id: string; user_id: string }) => [l.player_id, l.user_id]));
    const idOfName = new Map(found.map(p => [p.name, p.id]));
    const stateOf = async (name: string) => {
      const login = loginOf.get(idOfName.get(name) ?? '');
      const byLogin = login ? await pushState(login) : 'none';
      return byLogin === 'none' ? pushState(name) : byLogin;
    };
    const all = found.map(p => p.name).sort((a: string, b: string) => a.localeCompare(b));
    const subscribed: string[] = [];
    const expiredOnly: string[] = [];
    const neverRegistered: string[] = [];
    // A few at a time to stay well inside OneSignal's rate limits.
    for (let i = 0; i < all.length; i += 5) {
      const batch = all.slice(i, i + 5);
      const states = await Promise.all(batch.map(stateOf));
      batch.forEach((name: string, j: number) => {
        if (states[j] === 'reachable') subscribed.push(name);
        else if (states[j] === 'expired') expiredOnly.push(name);
        else neverRegistered.push(name);
      });
    }

    return new Response(JSON.stringify({
      total_active: all.length,
      subscribed_count: subscribed.length,
      not_subscribed_count: expiredOnly.length + neverRegistered.length,
      subscribed,
      not_subscribed: {
        expired_token_only: expiredOnly,
        never_registered: neverRegistered,
      },
    }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err), key_info: await keyInfo() }), { status: 502 });
  }
});
