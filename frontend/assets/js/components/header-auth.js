// Header sign-in state (every page). Signed out: Log in / Sign up / Book an
// appointment (drawn by components/site-layout.js).
// Signed in: avatar pill, My Portal (for patients), Book, Dashboard (for admins),
// "Finish sign-up" (for Google users without a username), and Log Out.
import {
  getProfile,
  displayName,
  signOut,
  waitForOAuthSession,
  hasOAuthCallbackParams,
  extractOAuthError,
  pathAfterLogin,
  readStoredOAuthNext,
  clearStoredOAuthNext,
} from '../core/auth.js';
import { ROUTES, route } from '../core/routes.js';

const authBox = document.querySelector('.auth');

// Pages that read sign-in results from their own URL.
const CALLBACK_PAGES = [ROUTES.completeProfile, ROUTES.welcome, ROUTES.resetPassword, ROUTES.login, ROUTES.signup];

// When Supabase rejects the redirect URL it falls back to the Site URL, so a
// Google sign-in can land on any page as /?code=... or /?error=.... Finish it
// here and send the user on. Returns true when it is navigating away.
async function settleOAuthFallback() {
  if (CALLBACK_PAGES.some((page) => location.pathname.endsWith(page))) return false;
  const hasCallback = hasOAuthCallbackParams(location.search, location.hash);
  const oauthError = extractOAuthError(location.search, location.hash);
  if (!hasCallback && !oauthError) return false;

  let session = null;
  try {
    session = await waitForOAuthSession();
  } catch {
    session = null;
  }

  // Strip the one-time code / tokens / error from the address bar either way.
  const cleaned = new URL(location.href);
  for (const key of ['code', 'state', 'token_hash', 'type', 'error', 'error_code', 'error_description']) {
    cleaned.searchParams.delete(key);
  }
  cleaned.hash = '';
  history.replaceState(null, '', cleaned);

  if (!session) {
    if (oauthError) {
      location.replace(
        route(ROUTES.login, { error: oauthError.error, error_code: oauthError.code, error_description: oauthError.description })
      );
      return true;
    }
    return false;
  }

  let profile = null;
  try {
    profile = await getProfile();
  } catch {
    return false;
  }
  if (!profile) return false;
  if (!profile.username) {
    location.replace(ROUTES.completeProfile);
    return true;
  }
  const storedNext = readStoredOAuthNext();
  if (storedNext) {
    clearStoredOAuthNext();
    location.replace(pathAfterLogin(profile, storedNext));
    return true;
  }
  return false;
}

function initialsFor(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'DC';
  const parts = clean.split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || parts[0][1] || '')).toUpperCase();
}

async function showSignedIn() {
  let profile;
  try {
    profile = await getProfile();
  } catch {
    return; // backend unreachable: keep default buttons
  }
  if (!profile || !authBox) return;

  authBox.textContent = '';

  if (profile.role === 'admin') {
    authBox.append(link('Dashboard', ROUTES.admin, 'btn btn-solid'));
  } else {
    authBox.append(link('My Portal', ROUTES.portal, 'btn btn-ghost'));
    authBox.append(link('Book', ROUTES.book, 'btn btn-solid'));
  }

  const onSetupPage = location.pathname.includes('complete-profile');
  if (!profile.username && !onSetupPage) {
    authBox.append(link('Finish sign-up', ROUTES.completeProfile, 'btn btn-ghost'));
  }

  const name = displayName(profile);
  const pill = document.createElement('a');
  pill.className = 'user-pill';
  pill.href = profile.role === 'admin' ? ROUTES.admin : ROUTES.portal;
  pill.setAttribute('aria-label', `Signed in as ${name}`);

  const avatar = document.createElement('span');
  avatar.className = 'user-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = initialsFor(profile.full_name || name);

  const label = document.createElement('span');
  label.className = 'hello';
  label.textContent = name;

  pill.append(avatar, label);

  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'btn btn-ghost';
  out.textContent = 'Log Out';
  out.addEventListener('click', async () => {
    out.disabled = true;
    await signOut();
    location.href = ROUTES.home;
  });

  // The portal and the staff patient record load core/theme.js; there the
  // header carries the light / dark switch. Public pages stay light.
  if (window.dcTheme) authBox.append(themeToggle());

  authBox.append(pill, out);
}

const MOON_ICON =
  '<svg class="theme-icon theme-icon--moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" /></svg>';
const SUN_ICON =
  '<svg class="theme-icon theme-icon--sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></svg>';

// core/theme.js handles the click (delegated) and keeps the label current.
function themeToggle() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'theme-toggle';
  button.setAttribute('data-theme-toggle', '');
  button.innerHTML = `${MOON_ICON}${SUN_ICON}<span class="theme-toggle-label"></span>`;
  window.dcTheme.sync(button);
  return button;
}

function link(label, href, className = 'btn btn-ghost') {
  const a = document.createElement('a');
  a.className = className;
  a.href = href;
  a.textContent = label;
  return a;
}

settleOAuthFallback()
  .catch(() => false)
  .then((leaving) => {
    if (!leaving && authBox) showSignedIn();
  });
