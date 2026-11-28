// Supabase clients used by the Express API.
//
// The server talks to the same Supabase project as the website, with the
// publishable (anon) key. Row-level security in supabase/migrations/ still
// decides what each request may read or change:
//   - publicClient()   : anonymous requests (clinic info, services, slots, contact form)
//   - clientForUser(t) : forwards the patient's own login token, so the database
//                        sees the real user (used for booking)
// The service_role key is never used here.
import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_URL as DEFAULT_URL,
  SUPABASE_ANON_KEY as DEFAULT_ANON_KEY,
} from '../../frontend/assets/js/core/config.js';

function env(...names) {
  for (const name of names) {
    if (process.env[name]) return process.env[name];
  }
  return undefined;
}

export const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL') || DEFAULT_URL;
export const supabaseAnonKey =
  env('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_ANON_KEY') || DEFAULT_ANON_KEY;

const SERVER_AUTH = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

let shared = null;

export function publicClient() {
  if (!shared) shared = createClient(supabaseUrl, supabaseAnonKey, { auth: SERVER_AUTH });
  return shared;
}

export function clientForUser(accessToken) {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: SERVER_AUTH,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

// What createApp() receives by default; tests pass their own fake.
export const supabaseFactory = { publicClient, clientForUser };
