import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

// One client for the whole app. When a player is logged in (session from
// pin-auth / passkey-auth, kept under 'cc-auth'), every database call, file
// upload and function call carries that session, and the database rules
// check who they are. Logged out, it falls back to the public anon key.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storageKey: 'cc-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});
