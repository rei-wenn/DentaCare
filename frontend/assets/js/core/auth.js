// Session + profile helpers, OAuth session settling, provider helpers, and
// "where does this user go next?" rules.
import { supabase } from './supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { MSG, friendlyError, isNetworkError } from './errors.js';
import { ROUTES } from './routes.js';
import {
  waitForOAuthSession as waitOAuthCore,
  getAuthProviders,
  hasProvider,
  displayName,
  pageUrl,
  safeNext,
  nextParam,
  pathAfterLogin,
  hasOAuthCallbackParams,
  extractOAuthError,
} from './auth-helpers.js';

export {
  getAuthProviders,
  hasProvider,
  displayName,
  pageUrl,
  safeNext,
  nextParam,
  pathAfterLogin,
  hasOAuthCallbackParams,
  extractOAuthError,
};

// Where a Google sign-in should land afterwards. Kept in sessionStorage so the
// OAuth redirect URL itself stays query-free (exact Redirect URL allowlists).
export const OAUTH_NEXT_KEY = 'dentacare:oauth-next';

export function readStoredOAuthNext() {
  try {
    return sessionStorage.getItem(OAUTH_NEXT_KEY) || '';
  } catch {
    return '';
  }
}

export function clearStoredOAuthNext() {
  try {
    sessionStorage.removeItem(OAUTH_NEXT_KEY);
  } catch {
    // storage blocked: nothing stored to clear
  }
}

function storeOAuthNext(value) {
  try {
    if (value) sessionStorage.setItem(OAUTH_NEXT_KEY, value);
    else sessionStorage.removeItem(OAUTH_NEXT_KEY);
  } catch {
    // storage blocked: the user lands on the default page after sign-in
  }
}

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

/**
 * A server turned this sign-in's token down (it ran out while the tab slept,
 * or the sign-in was ended elsewhere). Resolves to a session with a new token,
 * or null when the sign-in has truly ended: then it is cleared on this device
 * too, so every page sees the person as signed out instead of failing on.
 * Throws when the sign-in service can't be reached (nothing is cleared then).
 */
export async function renewSession(rejectedToken) {
  const { data, error } = await supabase.auth.refreshSession();
  const renewed = data?.session;
  if (renewed?.access_token && renewed.access_token !== rejectedToken) return renewed;
  if (isNetworkError(error)) throw error;
  // Another tab may have renewed it meanwhile.
  const stored = await getSession().catch(() => null);
  if (stored?.access_token && stored.access_token !== rejectedToken) return stored;
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  return null;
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
// Google and on to complete-profile.html; a safe ?next= page waits in
// sessionStorage. Returns null once the redirect starts, or a message to show.
export async function startGoogleSignIn(next = '') {
  const safe = safeNext(next, '');
  storeOAuthNext(safe);
  try {
    if (!(await googleProviderEnabled())) {
      console.warn('[DentaCare] Google sign-in is off. Enable it in Supabase: Authentication -> Sign In / Providers -> Google.');
      return MSG.GOOGLE_DISABLED;
    }
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        // No query string: Supabase only honours redirect URLs on its allowlist,
        // and a ?next= suffix made exact entries miss (falling back to the Site URL).
        redirectTo: pageUrl(ROUTES.completeProfile),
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
