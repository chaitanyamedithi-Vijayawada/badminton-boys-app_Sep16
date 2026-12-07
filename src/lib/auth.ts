import { rememberAccountEmail } from './firstRun';
// The player's real login session (Supabase Auth), issued by the pin-auth and
// passkey-auth functions after a correct PIN or Face ID. It lives in the main
// client (./supabase), so database calls and function calls both carry it.
import type { Session } from '@supabase/supabase-js';
import { supabase, DEMO_MODE } from './supabase';
import { clubHeaders, pickClub, preferredClubId, setClubId, type Membership } from './clubScope';

const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const authClient = supabase;

export type IssuedSession = { access_token: string; refresh_token: string };

/** Store a session handed back by pin-auth / passkey-auth. */
export async function adoptSession(s: IssuedSession | undefined | null): Promise<boolean> {
  if (!s?.access_token || !s?.refresh_token) return false;
  const { error } = await authClient.auth.setSession(s);
  return !error;
}

/** Quick, synchronous guess used for the first render (verified right after). */
export function hasStoredSession(): boolean {
  if (DEMO_MODE) return true;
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
    ...clubHeaders(),
  };
}

/** supabase.functions.invoke, but sent with the player's session. */
export function invokeFunction<T = unknown>(name: string, body: Record<string, unknown>) {
  return authClient.functions.invoke<T>(name, { body });
}
// (functions.invoke itself adds X-Club-Id: see installClubScope.)

export async function signOut() {
  await authClient.auth.signOut({ scope: 'local' }).catch(() => {});
}

/**
 * Work out which club to show for the logged-in player (see ./clubScope) and
 * return their memberships. Logged out, in demo mode, or before the database
 * has clubs, the club stays unset and queries pass through unchanged.
 */
export async function resolveClub(): Promise<Membership[] | null> {
  if (DEMO_MODE) return null;
  const session = await currentSession();
  if (!session) { setClubId(null); return null; }
  const { data, error } = await authClient.rpc('my_memberships');
  if (error || !Array.isArray(data)) { setClubId(null); return null; }
  const memberships = data as Membership[];
  setClubId(pickClub(memberships, preferredClubId()));
  return memberships;
}

/** Email sign-in, step 1: send a code. */
export async function startEmailSignIn(email: string): Promise<{ ok: boolean; retryAfterSeconds?: number }> {
  const { data, error } = await supabase.functions.invoke('account-auth', { body: { action: 'start', email } });
  if (error) return { ok: false };
  return { ok: !!data?.ok, retryAfterSeconds: data?.retryAfterSeconds };
}

/** Email sign-in, step 2: the code -> a session for the person's account. */
export async function confirmEmailSignIn(email: string, code: string): Promise<'ok' | 'bad_code' | 'error'> {
  const { data, error } = await supabase.functions.invoke('account-auth', { body: { action: 'confirm', email, code } });
  if (error) return 'error';
  if (data?.error === 'bad_code') return 'bad_code';
  if (data?.ok && await adoptSession(data.session)) { rememberAccountEmail(email); return 'ok'; }
  return 'error';
}
