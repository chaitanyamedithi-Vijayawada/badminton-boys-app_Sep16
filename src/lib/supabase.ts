import { createClient } from '@supabase/supabase-js';
import { isDemoMode, DEMO_PLAYER } from './demo/mode';
import { createDemoClient, DemoDatabase } from './demo/client';
import { buildDemoTables } from './demo/seed';
import { installClubScope } from './clubScope';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

const makeRealClient = () => installClubScope(createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storageKey: 'cc-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
}));
type Client = ReturnType<typeof makeRealClient>;

/** True while a guest is trying the app with the made-up demo club. */
export const DEMO_MODE = isDemoMode();

// In demo mode no real client is created at all: every call is answered from
// the in-memory demo club, and any direct fetch to Supabase is refused, so a
// guest can't read or change real club data.
function makeDemoClient(): Client {
  installDemoFetchGuard(supabaseUrl);
  const db = new DemoDatabase(buildDemoTables());
  return createDemoClient(db, { playerName: DEMO_PLAYER }) as unknown as Client;
}

function installDemoFetchGuard(base: string) {
  if (typeof window === 'undefined' || !base || !window.fetch) return;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(base)) {
      return Promise.resolve(new Response(JSON.stringify({ error: 'demo' }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      }));
    }
    return realFetch(input, init);
  };
}

// One client for the whole app. When a player is logged in (session from
// pin-auth / passkey-auth, kept under 'cc-auth'), every database call, file
// upload and function call carries that session, and the database rules
// check who they are. Logged out, it falls back to the public anon key.
// Every call on a club table is kept inside the current club (./clubScope).
export const supabase: Client = DEMO_MODE ? makeDemoClient() : makeRealClient();
