// Header sign-in state (every page). Signed out: Log in / Sign up / Book an
// appointment (drawn by components/site-layout.js).
// Signed in: My Portal (for patients), Book, Dashboard (for admins),
// "Finish sign-up" (for Google users without a username), the light / dark
// switch, and last the account menu (initials, name, Log out).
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

  // The light / dark switch (drawn by site-layout.js) survives the swap.
  const themeButton = authBox.querySelector('[data-theme-toggle]');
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

  if (themeButton) authBox.append(themeButton);
  authBox.append(accountMenu(profile));
}

// The signed-in person, last in the bar: the initials disc and name open a
// small menu saying who is signed in, with Log out. In the phone menu the
// trigger steps aside and the card shows as it is (layout.css "Account").
function accountMenu(profile) {
  const name = displayName(profile);
  const initials = initialsFor(profile.full_name || name);
  const role = profile.role === 'admin' ? 'Clinic staff' : 'Patient';

  const wrap = document.createElement('div');
  wrap.className = 'acct';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'acct-btn';
  trigger.id = 'acctBtn';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', 'acctMenu');
  trigger.setAttribute('aria-label', `Account: ${name}`);
  trigger.append(avatarDisc(initials), textSpan('hello', name));
  trigger.insertAdjacentHTML(
    'beforeend',
    '<svg class="acct-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>'
  );

  const menu = document.createElement('div');
  menu.className = 'acct-menu';
  menu.id = 'acctMenu';
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-labelledby', 'acctBtn');

  const who = document.createElement('p');
  who.className = 'acct-who';
  const whoText = document.createElement('span');
  whoText.className = 'acct-who-text';
  whoText.append(textSpan('acct-name', name), textSpan('acct-role', role));
  who.append(avatarDisc(initials), whoText);

  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'acct-out';
  out.textContent = 'Log out';
  out.addEventListener('click', async () => {
    out.disabled = true;
    await signOut();
    location.href = ROUTES.home;
  });

  menu.append(who, out);
  wrap.append(trigger, menu);

  const setOpen = (open) => {
    wrap.classList.toggle('is-open', open);
    trigger.setAttribute('aria-expanded', String(open));
  };
  trigger.addEventListener('click', () => setOpen(!wrap.classList.contains('is-open')));
  document.addEventListener('click', (event) => {
    if (wrap.classList.contains('is-open') && !wrap.contains(event.target)) setOpen(false);
  });
  // Escape closes the menu first (before the phone menu's own Escape).
  wrap.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && wrap.classList.contains('is-open')) {
      event.stopPropagation();
      setOpen(false);
      trigger.focus();
    }
  });
  return wrap;
}

function avatarDisc(initials) {
  const disc = textSpan('user-avatar', initials);
  disc.setAttribute('aria-hidden', 'true');
  return disc;
}

function textSpan(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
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
