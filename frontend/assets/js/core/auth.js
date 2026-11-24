// Session + profile helpers, OAuth session settling, provider helpers, and
// "where does this user go next?" rules.
import { supabase } from './supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { MSG, friendlyError } from './errors.js';
import { ROUTES, route } from './routes.js';
import {
  waitForOAuthSession as waitOAuthCore,
  getAuthProviders,
  hasProvider,
  displayName,
  pageUrl,
  safeNext,
  nextParam,
  pathAfterLogin,
} from './auth-helpers.js';

export { getAuthProviders, hasProvider, displayName, pageUrl, safeNext, nextParam, pathAfterLogin };

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

export function waitForOAuthSession(opts = {}) {
  return waitOAuthCore({ client: supabase, ...opts });
}

export async function getProfile() {
  const session = await getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, full_name, email, phone, age, avatar_url, email_notifications, reminder_notifications, role')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error) {
    if (error.code === '42703') {
      const retry = await supabase
        .from('profiles')
        .select('id, username, full_name, email, phone, age, role')
        .eq('id', session.user.id)
        .maybeSingle();
      if (retry.error) {
        const minimal = await supabase
          .from('profiles')
          .select('id, username, full_name, email, role')
          .eq('id', session.user.id)
          .maybeSingle();
        if (minimal.error) throw minimal.error;
        return (
          minimal.data ?? {
            id: session.user.id,
            username: null,
            full_name: '',
            email: session.user.email,
            role: 'patient',
          }
        );
      }
      return (
        retry.data ?? {
          id: session.user.id,
          username: null,
          full_name: '',
          email: session.user.email,
          role: 'patient',
        }
      );
    }
    throw error;
  }
  return (
    data ?? {
      id: session.user.id,
      username: null,
      full_name: '',
      email: session.user.email,
      phone: null,
      age: null,
      avatar_url: null,
      email_notifications: true,
      reminder_notifications: true,
      role: 'patient',
    }
  );
}

// Is the Google provider switched on in the Supabase project? If it is off,
// Supabase answers the sign-in link with a bare JSON error page, so check
// first. If the check itself fails, assume it is on and let the redirect try.
async function googleProviderEnabled() {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
    if (!res.ok) return true;
    const settings = await res.json();
    return settings?.external?.google !== false;
  } catch {
    return true;
  }
}

// "Continue with Google" (login and sign-up pages). Sends the browser to
// Google and on to complete-profile.html, keeping a safe ?next= page.
// Returns null once the redirect starts, or a message to show the user.
export async function startGoogleSignIn(next = '') {
  const safe = safeNext(next, '');
  try {
    if (safe) sessionStorage.setItem('dentacare:oauth-next', safe);
    else sessionStorage.removeItem('dentacare:oauth-next');
  } catch {
    // storage blocked: complete-profile still reads ?next= from the URL
  }
  try {
    if (!(await googleProviderEnabled())) {
      console.warn('[DentaCare] Google sign-in is off. Enable it in Supabase: Authentication -> Sign In / Providers -> Google.');
      return MSG.GOOGLE_DISABLED;
    }
    const target = route(ROUTES.completeProfile, safe ? { next: safe } : {});
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: pageUrl(target),
        queryParams: { prompt: 'select_account' },
        skipBrowserRedirect: true,
      },
    });
    if (error) return friendlyError(error, MSG.GOOGLE_FAILED);
    if (!data?.url) return MSG.GOOGLE_FAILED;
    location.assign(data.url);
    return null;
  } catch (error) {
    return friendlyError(error, MSG.GOOGLE_FAILED);
  }
}

export async function signOut() {
  await supabase.auth.signOut();
}
