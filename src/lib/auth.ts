// The player's real login session (Supabase Auth), issued by the pin-auth and
// passkey-auth functions after a correct PIN or Face ID.
//
// It lives in its own client for now: database reads and writes still go
// through the anon client in ./supabase, because the current table rules are
// written for the anon role. The session is sent to the edge functions, which
// use it to check who is calling. When the per-player table rules land, the
// main client switches to this session too.
import { createClient, type Session } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const authClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storageKey: 'cc-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export type IssuedSession = { access_token: string; refresh_token: string };

/** Store a session handed back by pin-auth / passkey-auth. */
export async function adoptSession(s: IssuedSession | undefined | null): Promise<boolean> {
  if (!s?.access_token || !s?.refresh_token) return false;
  const { error } = await authClient.auth.setSession(s);
  return !error;
}

/** Quick, synchronous guess used for the first render (verified right after). */
export function hasStoredSession(): boolean {
  try { return !!localStorage.getItem('cc-auth'); } catch { return false; }
}

export async function currentSession(): Promise<Session | null> {
  const { data } = await authClient.auth.getSession();
  return data.session;
}

/** Headers for calling an edge function as the logged-in player. */
export async function functionHeaders(): Promise<Record<string, string>> {
  const session = await currentSession();
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${session?.access_token ?? supabaseAnonKey}`,
    'apikey': supabaseAnonKey,
  };
}

/** supabase.functions.invoke, but sent with the player's session. */
export function invokeFunction<T = unknown>(name: string, body: Record<string, unknown>) {
  return authClient.functions.invoke<T>(name, { body });
}

export async function signOut() {
  await authClient.auth.signOut({ scope: 'local' }).catch(() => {});
}
