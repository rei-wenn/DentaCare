// Complete Profile step (account/complete-profile.html)
// Reached after Google OAuth sign-in. Settles the PKCE session, cleans ?code=,
// verifies username availability upfront, captures username/full name/phone/age
// via `complete_patient_profile` RPC, and forwards original ?next= to welcome.html.
import { supabase } from '../core/supabase.js';
import {
  getSession,
  getProfile,
  waitForOAuthSession,
  pathAfterLogin,
  nextParam,
  safeNext,
  signOut,
} from '../core/auth.js';
import { MSG, friendlyError, errorCode } from '../core/errors.js';
import { checkUsername, suggestUsername } from '../core/validate.js';
import { $, setFieldError, setFieldOk, showFieldErrors, setStatus, setBusy } from '../core/form.js';
import { ROUTES, route } from '../core/routes.js';

function resolveNext() {
  const fromQuery = safeNext(nextParam(), '');
  if (fromQuery) return fromQuery;
  try {
    return safeNext(sessionStorage.getItem('dentacare:oauth-next'), '');
  } catch {
    return '';
  }
}

const next = resolveNext();
const username = $('username');
const fullName = $('fullName');
const phone = $('phone');
const age = $('age');
const status = $('status');

function showProblem(title, text, actions) {
  $('waitTitle').textContent = title;
  setStatus($('waitStatus'), text, 'error', actions);
}

const query = new URLSearchParams(location.search);
const hash = new URLSearchParams(location.hash.slice(1));
const oauthCode = query.get('error') || hash.get('error');
const oauthError = query.get('error_description') || hash.get('error_description');

let session = null;
let profile = null;
try {
  session = (await waitForOAuthSession()) || (await getSession());
  if (session) {
    // Remove OAuth code/tokens from the URL bar while keeping ?next=
    const cleaned = new URL(location.href);
    cleaned.searchParams.delete('code');
    cleaned.searchParams.delete('state');
    cleaned.hash = '';
    history.replaceState(null, '', cleaned);
  }
  profile = await getProfile();
} catch (error) {
  showProblem('We couldn’t finish signing you in', friendlyError(error), [
    { href: ROUTES.login, label: 'Back to log in' },
  ]);
}

if (!profile && (oauthError || oauthCode)) {
  const errMsg =
    oauthCode === 'access_denied'
      ? 'Google sign-in was cancelled. You can try again anytime.'
      : friendlyError({ message: oauthError || oauthCode }, MSG.GOOGLE_FAILED);
  showProblem('Google sign-in didn’t finish', errMsg, [
    { href: ROUTES.signup, label: 'Try again' },
  ]);
} else if (!profile && !$('waitStatus').textContent) {
  showProblem('You’re not signed in', 'Log in or create an account first.', [
    { href: ROUTES.login, label: 'Log in' },
    { href: ROUTES.signup, label: 'Create an account' },
  ]);
} else if (profile?.username) {
  // Returning user: nothing left to set up.
  try {
    sessionStorage.removeItem('dentacare:oauth-next');
  } catch {
    // ignore
  }
  location.replace(pathAfterLogin(profile, next));
} else if (profile) {
  await showForm(profile, session);
}

async function resolveAvailableSuggestion(seed) {
  const base = suggestUsername(seed);
  const candidates = [
    base,
    `${base.slice(0, 17)}_${Math.floor(10 + Math.random() * 89)}`,
    `${base.slice(0, 16)}_${Math.floor(100 + Math.random() * 899)}`,
  ];
  for (const cand of candidates) {
    if (checkUsername(cand)) continue;
    const { data, error } = await supabase.rpc('username_available', { p_username: cand });
    if (error || data) return { suggestion: cand, verified: !error && Boolean(data) };
  }
  return { suggestion: base, verified: false };
}

async function showForm(me, activeSession) {
  $('googleEmail').textContent = me.email ?? activeSession?.user?.email ?? 'your Google account';

  const avatarEl = $('googleAvatar');
  const avatarSrc =
    me.avatar_url ||
    activeSession?.user?.user_metadata?.avatar_url ||
    activeSession?.user?.user_metadata?.picture ||
    '';
  if (avatarEl && avatarSrc) {
    avatarEl.src = avatarSrc;
    avatarEl.hidden = false;
  }

  const emailAddress = me.email ?? activeSession?.user?.email ?? '';
  const displaySeed =
    me.full_name ||
    activeSession?.user?.user_metadata?.full_name ||
    activeSession?.user?.user_metadata?.name ||
    (emailAddress ? emailAddress.split('@')[0] : '') ||
    '';
  if (fullName) fullName.value = displaySeed;
  if (phone && me.phone) phone.value = me.phone;
  if (age && me.age != null) age.value = String(me.age);

  const { suggestion, verified } = await resolveAvailableSuggestion(displaySeed || me.email);
  username.value = suggestion;
  $('waitCard').hidden = true;
  $('profileCard').hidden = false;

  if (verified) setFieldOk(username, 'Username is available.');
  username.focus();
  username.select();
}

let saving = false;
username.addEventListener('input', () => setFieldError(username, ''));
fullName?.addEventListener('input', () => setFieldError(fullName, ''));
age?.addEventListener('input', () => setFieldError(age, ''));

username.addEventListener('blur', () =>
  setTimeout(async () => {
    const name = username.value.trim();
    if (saving || !name) return;
    const local = checkUsername(name);
    if (local) return setFieldError(username, local);
    const { data, error } = await supabase.rpc('username_available', { p_username: name });
    if (error || saving) return;
    if (data) setFieldOk(username, 'Username is available.');
    else setFieldError(username, MSG.USERNAME_TAKEN);
  }, 250)
);

$('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  setStatus(status, '');

  const uname = username.value.trim();
  const fname = (fullName?.value ?? '').trim() || uname;
  const phoneVal = (phone?.value ?? '').trim() || null;
  const ageRaw = (age?.value ?? '').trim();
  const ageVal = ageRaw === '' ? null : Number(ageRaw);
  const ageErr =
    ageRaw !== '' && (!Number.isInteger(ageVal) || ageVal < 0 || ageVal > 120)
      ? 'Enter an age between 0 and 120.'
      : '';

  const checks = [[username, checkUsername(uname)]];
  if (fullName) checks.push([fullName, fname ? '' : 'Enter your full name.']);
  if (age) checks.push([age, ageErr]);
  if (!showFieldErrors(checks)) return;

  const btn = $('submitBtn');
  saving = true;
  setBusy(btn, true, 'Saving…');

  let error = null;
  try {
    const rpcRes = await supabase.rpc('complete_patient_profile', {
      p_username: uname,
      p_full_name: fname,
      p_phone: phoneVal,
      p_age: ageVal,
    });
    error = rpcRes.error;

    if (error && /schema cache|does not exist|Could not find the function/i.test(error.message || '')) {
      const legacyRes = await supabase.rpc('set_my_username', { p_username: uname });
      error = legacyRes.error;
      if (!error && session?.user?.id) {
        await supabase
          .from('profiles')
          .update({ full_name: fname, phone: phoneVal, age: ageVal })
          .eq('id', session.user.id);
      }
    }
  } catch (err) {
    error = err;
  }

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

  location.href = route(ROUTES.welcome, next ? { next } : {});
});

$('logoutBtn').addEventListener('click', async () => {
  await signOut();
  location.href = ROUTES.login;
});
