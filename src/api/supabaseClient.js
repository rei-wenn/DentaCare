import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_URL as DEFAULT_SUPABASE_URL,
  SUPABASE_ANON_KEY as DEFAULT_SUPABASE_ANON_KEY,
} from '../../frontend/assets/js/core/config.js';

// Works in both Vite (import.meta.env) and Node/backend (process.env),
// falling back to frontend/assets/js/core/config.js publishable credentials.
// ---------- PART 1: Find credentials (Vite, Node, and framework prefixes) ----------
function pickEnv(...names) {
  for (const n of names) {
    try {
      const viaVite =
        typeof import.meta !== 'undefined' &&
        import.meta.env &&
        import.meta.env[n];
      if (viaVite) return viaVite;
    } catch {
      // import.meta unavailable (plain Node) — fall through to process.env
    }
    if (typeof process !== 'undefined' && process.env && process.env[n]) {
      return process.env[n];
    }
  }
  return undefined;
}

const supabaseUrl =
  pickEnv('VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_URL', 'SUPABASE_URL') ||
  DEFAULT_SUPABASE_URL;

const supabaseAnonKey =
  pickEnv(
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY'
  ) || DEFAULT_SUPABASE_ANON_KEY;

// ---------- PART 2: Shared client (import this everywhere) ----------
// Only the ANON/publishable key goes in frontend code. Never put the service_role key here.
// Same auth settings as frontend/assets/js/core/supabase.js, so Google sign-in
// uses PKCE (?code=) and the session is picked up from the redirect URL.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
});

export const isSupabaseConfigured = () => Boolean(supabaseUrl && supabaseAnonKey);
