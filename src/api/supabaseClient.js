import { createClient } from '@supabase/supabase-js';

// Works in both Vite (import.meta.env) and Node/backend (process.env).
// Accepts VITE_ / NEXT_PUBLIC_ / EXPO_PUBLIC_ prefixes plus plain SUPABASE_*.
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

const supabaseUrl = pickEnv(
  'VITE_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_URL',
  'SUPABASE_URL'
);

const supabaseAnonKey = pickEnv(
  'VITE_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_PUBLISHABLE_KEY'
);

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase credentials. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY ' +
      '(or NEXT_PUBLIC_/EXPO_PUBLIC_/SUPABASE_ equivalents) in your .env. ' +
      'Find them in Supabase Dashboard -> Project Settings -> API.'
  );
}

// ---------- PART 2: Shared client (import this everywhere) ----------
// Only the ANON/publishable key goes in frontend code. Never put the service_role key here.
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const isSupabaseConfigured = () => Boolean(supabaseUrl && supabaseAnonKey);
