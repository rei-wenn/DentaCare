// Pure authentication, OAuth callback settling, provider, and redirect helpers.
// Zero external dependencies so they run both in the browser and in Node unit tests.
import { ROUTES, route } from './routes.js';

// Did Supabase just send the browser back here with a sign-in result?
// PKCE (?code=), email links (?token_hash=) or the implicit flow (#access_token=).
export function hasOAuthCallbackParams(search = '', hash = '') {
  return /(?:[?&]code=|[?&]token_hash=)/.test(search || '') || /(?:access_token=|refresh_token=)/.test(hash || '');
}

// An OAuth failure Supabase or Google reported in the URL, from either the
// query string or the hash fragment. Returns null when there is none.
export function extractOAuthError(search = '', hash = '') {
  const sources = [search || '', (hash || '').replace(/^#/, '')];
  for (const raw of sources) {
    const params = new URLSearchParams(raw.replace(/^\?/, ''));
    const error = params.get('error');
    const code = params.get('error_code');
    const description = params.get('error_description');
    if (error || code || description) {
      return { error: error || code || 'oauth_error', code: code || error || null, description: description || '' };
    }
  }
  return null;
}

export async function waitForOAuthSession({
  timeoutMs = 8000,
  client,
  search = typeof location !== 'undefined' ? location.search : '',
  hash = typeof location !== 'undefined' ? location.hash : '',
} = {}) {
  if (!client?.auth) return null;
  const existing = (await client.auth.getSession())?.data?.session ?? null;
  if (existing) return existing;

  if (!hasOAuthCallbackParams(search, hash)) return null;

  return new Promise((resolve) => {
    let settled = false;
    let subscription = null;

    const finish = (session) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription?.unsubscribe?.();
      resolve(session ?? null);
    };

    const timer = setTimeout(async () => {
      try {
        const latest = (await client.auth.getSession())?.data?.session ?? null;
        finish(latest);
      } catch {
        finish(null);
      }
    }, timeoutMs);

    const { data } = client.auth.onAuthStateChange((event, session) => {
      // auth-js emits INITIAL_SESSION only after it has tried the URL's code,
      // so a null session there means the exchange failed: settle now instead
      // of waiting out the timeout.
      if (event === 'INITIAL_SESSION') {
        finish(session);
      } else if (session && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
        finish(session);
      }
    });
    subscription = data?.subscription ?? null;
  });
}

export function getAuthProviders(session) {
  const user = session?.user;
  if (!user) return [];
  const found = new Set();
  const metaProviders = user.app_metadata?.providers;
  if (Array.isArray(metaProviders)) {
    metaProviders.forEach((p) => {
      if (p) found.add(String(p).toLowerCase());
    });
  }
  if (user.app_metadata?.provider) {
    found.add(String(user.app_metadata.provider).toLowerCase());
  }
  if (Array.isArray(user.identities)) {
    user.identities.forEach((ident) => {
      if (ident?.provider) found.add(String(ident.provider).toLowerCase());
    });
  }
  return [...found];
}

export function hasProvider(session, provider) {
  if (!provider) return false;
  return getAuthProviders(session).includes(String(provider).toLowerCase());
}

export function displayName(profile) {
  return profile?.username || profile?.full_name?.split(' ')[0] || profile?.email?.split('@')[0] || 'there';
}

export const pageUrl = (page, base = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/') =>
  new URL(page, base).href;

export function safeNext(value, fallback) {
  if (!value || typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(trimmed)) return fallback;
  const normalized = trimmed.replace(/^\/+/, '');
  const clean = normalized.split('?')[0].split('#')[0];
  return Object.values(ROUTES).includes(clean) ? normalized : fallback;
}

export const nextParam = (search = typeof location !== 'undefined' ? location.search : '') =>
  new URLSearchParams(search).get('next');

export function pathAfterLogin(profile, next) {
  if (!profile?.username) {
    return route(ROUTES.completeProfile, { next: safeNext(next, '') });
  }
  if (profile.role === 'admin') return safeNext(next, ROUTES.admin);
  return safeNext(next, ROUTES.book);
}
