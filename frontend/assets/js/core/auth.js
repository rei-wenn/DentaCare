// Session + profile helpers and "where does this user go next?" rules.
// Used by the header, login, sign-up, welcome, booking and admin pages.
import { supabase } from './supabase.js';
import { ROUTES, route } from './routes.js';

// ---------- PART 1: Session and profile ----------
export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

// Returns { id, username, full_name, email, role } or null when signed out.
export async function getProfile() {
  const session = await getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, full_name, email, role')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error) throw error;
  // The profile row is created by a database trigger; fall back to the
  // session so the site still knows who is signed in.
  return data ?? { id: session.user.id, username: null, full_name: '', email: session.user.email, role: 'patient' };
}

export async function signOut() {
  await supabase.auth.signOut();
}

// What to call the person in the header and on the welcome page.
export function displayName(profile) {
  return profile?.username || profile?.full_name?.split(' ')[0] || profile?.email?.split('@')[0] || 'there';
}

// ---------- PART 2: Page links ----------
// Absolute link to a page of this site, e.g. for e-mail and Google return
// links. Resolves from the site root (see <base> in sub-folder pages).
export const pageUrl = (page) => new URL(page, document.baseURI).href;

// Only allow "?next=" to point at one of our own pages.
export function safeNext(value, fallback) {
  return value && Object.values(ROUTES).includes(value.split('?')[0]) ? value : fallback;
}

export const nextParam = () => new URLSearchParams(location.search).get('next');

// ---------- PART 3: After logging in ----------
// No username yet -> finish sign-up. Admin -> dashboard. Patient -> where
// they were going (default: booking page).
export function pathAfterLogin(profile, next) {
  if (!profile?.username) {
    return route(ROUTES.completeProfile, { next: safeNext(next, '') });
  }
  if (profile.role === 'admin') return safeNext(next, ROUTES.admin);
  return safeNext(next, ROUTES.book);
}
