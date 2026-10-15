import { supabase } from './supabaseClient';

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
export async function continueWithGoogle(redirectPath = '/book') {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}${redirectPath}` },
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

// After login: admins go to the Admin dashboard, patients go to Book an appointment
export async function getPostLoginPath() {
  const profile = await getMyProfile();
  return profile?.role === 'admin' ? '/admin' : '/book';
}

// ---------- PART 6: Update my profile (name, phone) ----------
export async function updateMyProfile({ fullName, phone }) {
  const session = await getSession();
  const { error } = await supabase
    .from('profiles')
    .update({ full_name: fullName, phone })
    .eq('id', session.user.id);
  if (error) throw error;
}
