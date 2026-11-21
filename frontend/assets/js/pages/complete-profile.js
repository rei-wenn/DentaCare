// "Choose a username" step (account/complete-profile.html)
// Google sends people here after signing in. New Google users (no
// username yet) pick one, then go to the welcome page. Returning users
// who already have a username skip straight to where they were going.
import { supabase } from '../core/supabase.js';
import { getProfile, waitForOAuthSession, pathAfterLogin, nextParam, signOut } from '../core/auth.js';
import { MSG, friendlyError, errorCode } from '../core/errors.js';
import { checkUsername, suggestUsername } from '../core/validate.js';
import { $, setFieldError, setFieldOk, showFieldErrors, setStatus, setBusy } from '../core/form.js';
import { ROUTES } from '../core/routes.js';

const next = nextParam();
const username = $('username');
const status = $('status');

// ---------- PART 1: Did Google sign-in work? ----------
function showProblem(title, text, actions) {
  $('waitTitle').textContent = title;
  setStatus($('waitStatus'), text, 'error', actions);
}

const query = new URLSearchParams(location.search);
const hash = new URLSearchParams(location.hash.slice(1));
const oauthError = query.get('error_description') || hash.get('error_description');

let profile = null;
try {
  await waitForOAuthSession();
  profile = await getProfile();
} catch (error) {
  showProblem('We couldn’t finish signing you in', friendlyError(error), [{ href: ROUTES.login, label: 'Back to log in' }]);
}

if (!profile && oauthError) {
  showProblem('Google sign-in didn’t finish', friendlyError({ message: oauthError }, MSG.GOOGLE_FAILED), [
    { href: ROUTES.signup, label: 'Try again' },
  ]);
} else if (!profile && !$('waitStatus').textContent) {
  showProblem('You’re not signed in', 'Log in or create an account first.', [
    { href: ROUTES.login, label: 'Log in' },
    { href: ROUTES.signup, label: 'Create an account' },
  ]);
} else if (profile?.username) {
  // Returning user: nothing to set up.
  location.replace(pathAfterLogin(profile, next));
} else if (profile) {
  showForm(profile);
}

// ---------- PART 2: Username form ----------
function showForm(me) {
  $('googleEmail').textContent = me.email ?? 'your Google account';
  username.value = suggestUsername(me.full_name || me.email);
  $('waitCard').hidden = true;
  $('profileCard').hidden = false;
  username.focus();
  username.select();
}

// Clear the message while typing; check availability shortly after leaving
// the field (skipped while saving, so the button never moves mid-click).
let saving = false;
username.addEventListener('input', () => setFieldError(username, ''));
username.addEventListener('blur', () => setTimeout(async () => {
  const name = username.value.trim();
  if (saving || !name) return;
  const local = checkUsername(name);
  if (local) return setFieldError(username, local);
  const { data, error } = await supabase.rpc('username_available', { p_username: name });
  if (error || saving) return;
  if (data) setFieldOk(username, 'Username is available.');
  else setFieldError(username, MSG.USERNAME_TAKEN);
}, 250));

$('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  setStatus(status, '');
  const name = username.value.trim();
  if (!showFieldErrors([[username, checkUsername(name)]])) return;

  const btn = $('submitBtn');
  saving = true;
  setBusy(btn, true, 'Saving…');
  const { error } = await supabase.rpc('set_my_username', { p_username: name });
  setBusy(btn, false);
  saving = false;

  if (error) {
    const code = errorCode(error);
    if (code === 'USERNAME_TAKEN' || code === 'USERNAME_INVALID') {
      setFieldError(username, MSG[code]);
      username.focus();
    } else {
      setStatus(status, friendlyError(error));
    }
    return;
  }
  // Account finished -> welcome message.
  location.href = ROUTES.welcome;
});

$('logoutBtn').addEventListener('click', async () => {
  await signOut();
  location.href = ROUTES.login;
});
