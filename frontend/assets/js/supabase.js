import { createClient } from '@supabase/supabase-js';

// ---------- PART 1: Project connection details ----------
// The publishable (anon) key is safe to ship in frontend code —
// row-level security in supabase/migrations/* enforces who sees what.
export const SUPABASE_URL = 'https://czlqntzkjtwgysfbyogr.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_y9v_SFymaA0pe8n95KC2rg_uEmndjUk';

// ---------- PART 2: Shared client (import this everywhere) ----------
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ---------- PART 3: Session helper ----------
export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

// ---------- PART 4: My role (patient or admin) ----------
export async function getMyRole() {
  const session = await getSession();
  if (!session) return null;
  const { data } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', session.user.id)
    .single();
  return data?.role ?? 'patient';
}

// ---------- PART 5: Friendly auth error messages ----------
export function friendlyAuthError(error, fallback) {
  const msg = error?.message ?? '';
  if (/invalid login credentials/i.test(msg)) return 'Email or password is incorrect.';
  if (/user already registered/i.test(msg)) return 'That email already has an account. Try logging in.';
  if (/password should be/i.test(msg)) return msg;
  if (/confirm.*email|email.*confirm/i.test(msg)) return 'Please confirm your email, then log in.';
  return msg || fallback || 'Something went wrong. Please try again.';
}
