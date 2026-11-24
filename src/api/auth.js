import { supabase } from './supabaseClient.js';
import { ROUTES } from '../../frontend/assets/js/core/routes.js';

// "Sign Up (New Account)" -> Create email and password
// ---------- PART 1: Sign up with email ----------
export async function signUpWithEmail({ email, password, fullName }) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  });
  if (error) throw error;
  return data;
}

// "Login (As patient)" -> Email address + Password
// ---------- PART 2: Log in with email ----------
export async function signInWithEmail({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

// "Continue with Google" (used by both Sign Up and Login)
// ---------- PART 3: Continue with Google ----------
// Lands on complete-profile.html, like the site's own button, so new Google
// users pick a username before anything else.
export async function continueWithGoogle(redirectPath = ROUTES.completeProfile) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const cleanPath = String(redirectPath || ROUTES.completeProfile).replace(/^\/+/, '');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: origin ? `${origin}/${cleanPath}` : cleanPath,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
  return data;
}

// ---------- PART 4: Log out + session ----------
export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

// Used by the "Does the user have an account?" check on the Welcome page
export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

// ---------- PART 5: My profile + where to send the user next ----------
export async function getMyProfile() {
  const session = await getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from('profiles').select('*').eq('id', session.user.id).single();
  if (error) throw error;
  return data;
}

// After login: incomplete profile -> choose username; admins -> staff dashboard; patients -> booking
export function resolvePostLoginRoute(profile) {
  if (!profile?.username) return ROUTES.completeProfile;
  return profile.role === 'admin' ? ROUTES.admin : ROUTES.book;
}

export async function getPostLoginPath() {
  const profile = await getMyProfile();
  return resolvePostLoginRoute(profile);
}

// ---------- PART 6: Update my profile (name, phone) ----------
export async function updateMyProfile({ fullName, phone }) {
  const session = await getSession();
  if (!session?.user?.id) throw new Error('Not authenticated');
  const { error } = await supabase
    .from('profiles')
    .update({ full_name: fullName, phone })
    .eq('id', session.user.id);
  if (error) throw error;
}
