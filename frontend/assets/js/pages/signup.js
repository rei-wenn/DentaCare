// Sign-up page (account/signup.html)
//   Email:  username + email + password
//           -> checks: username free, email not registered, email domain
//              really receives mail
//           -> Supabase sends a confirmation email
//           -> the link opens account/welcome.html
//   Google: Google -> account/complete-profile.html (choose a username) -> account/welcome.html
import { supabase } from '../core/supabase.js';
import { getProfile, pageUrl, pathAfterLogin, nextParam, startGoogleSignIn, extractOAuthError } from '../core/auth.js';
import { MSG, friendlyError, errorCode, isSetupError } from '../core/errors.js';
import {
  checkUsername, checkEmail, checkNewPassword, suggestEmailFix, emailDomainAcceptsMail,
} from '../core/validate.js';
import {
  $, setFieldError, setFieldOk, showFieldErrors, setStatus, setBusy, wirePasswordToggles,
} from '../core/form.js';
import { ROUTES } from '../core/routes.js';

const form = $('signupForm');
const username = $('username');
const age = $('age');
const email = $('email');
const password = $('password');
const status = $('status');
const submitBtn = $('submitBtn');
let sentEmail = '';

wirePasswordToggles();

// A Google sign-in that failed or was cancelled, reported in the query or the hash.
const oauthError = extractOAuthError(location.search, location.hash);
if (oauthError) {
  const cancelled = oauthError.error === 'access_denied' || oauthError.code === 'access_denied';
  setStatus(
    status,
    cancelled
      ? MSG.GOOGLE_CANCELLED
      : friendlyError({ code: oauthError.code, message: oauthError.description || oauthError.error }, MSG.GOOGLE_FAILED),
    cancelled ? 'info' : 'error'
  );
}

// Back from Google's account chooser: the page may come from the back/forward
// cache with its buttons still saying "Opening Google…".
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  setBusy($('googleBtn'), false);
  setBusy(submitBtn, false);
});

// ---------- PART 1: Already signed in? Skip this page ----------
try {
  const profile = await getProfile();
  if (profile) location.replace(pathAfterLogin(profile));
} catch {
  /* backend unreachable: the form still works offline-first */
}

// ---------- PART 2: Server checks (each returns '' when fine) ----------
async function usernameProblem(name) {
  const { data, error } = await supabase.rpc('username_available', { p_username: name });
  if (error) return isSetupError(error) ? '' : friendlyError(error);
  return data ? '' : MSG.USERNAME_TAKEN;
}

async function emailProblem(address) {
  const { data, error } = await supabase.rpc('check_email_status', { p_email: address });
  if (error) return isSetupError(error) ? '' : friendlyError(error);
  if (!data?.exists) return '';
  const providers = data.providers ?? [];
  return providers.includes('google') && !providers.includes('email')
    ? MSG.EMAIL_TAKEN_GOOGLE
    : MSG.EMAIL_TAKEN;
}

// ---------- PART 3: Live checks while filling in the form ----------
// Messages clear as soon as the person types. Checks on leaving a field run
// a moment later and are skipped when the form is being sent, so a message
// never appears or vanishes under the cursor while "Create account" is
// being clicked (that layout jump would make the click miss the button).
let submitting = false;
const afterBlur = (fn) => setTimeout(() => { if (!submitting) fn(); }, 250);

for (const input of [username, age, email, password]) {
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true' || $(`${input.id}-msg`)?.textContent) setFieldError(input, '');
  });
}

username.addEventListener('blur', () => afterBlur(async () => {
  const name = username.value.trim();
  if (!name) return;
  const local = checkUsername(name);
  if (local) return setFieldError(username, local);
  const problem = await usernameProblem(name);
  if (submitting) return;
  if (problem) setFieldError(username, problem);
  else setFieldOk(username, 'Username is available.');
}));

email.addEventListener('blur', () => afterBlur(() => {
  const value = email.value.trim();
  if (!value) return;
  const fix = suggestEmailFix(value);
  const problem = checkEmail(value) || (fix ? `Did you mean ${fix}?` : '');
  if (problem) setFieldError(email, problem);
}));

// ---------- PART 4: Create the account ----------
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (submitting) return;
  submitting = true;
  setStatus(status, '');
  const name = username.value.trim();
  const address = email.value.trim().toLowerCase();
  const pw = password.value;
  const ageRaw = age.value.trim();
  const ageValue = ageRaw === '' ? null : Number(ageRaw);
  const ageIssue =
    ageRaw !== '' && (!Number.isInteger(ageValue) || ageValue < 0 || ageValue > 120)
      ? 'Enter an age between 0 and 120.'
      : '';

  const ok = showFieldErrors([
    [username, checkUsername(name)],
    [email, checkEmail(address)],
    [password, checkNewPassword(pw)],
    [age, ageIssue],
  ]);
  if (!ok) {
    submitting = false;
    return;
  }

  setBusy(submitBtn, true, 'Checking your details…');
  try {
    // Run the three checks together.
    const [nameIssue, emailIssue, domainOk] = await Promise.all([
      usernameProblem(name),
      emailProblem(address),
      emailDomainAcceptsMail(address),
    ]);
    const fix = suggestEmailFix(address);
    const domainIssue =
      domainOk === false ? (fix ? `${MSG.EMAIL_NO_MAILBOX} Did you mean ${fix}?` : MSG.EMAIL_NO_MAILBOX) : '';

    if (!showFieldErrors([[username, nameIssue], [email, emailIssue || domainIssue]])) {
      if (emailIssue === MSG.EMAIL_TAKEN) {
        setStatus(status, 'Already registered?', 'info', [{ href: ROUTES.login, label: 'Log in instead' }]);
      }
      return;
    }

    setBusy(submitBtn, true, 'Creating your account…');
    const { data, error } = await supabase.auth.signUp({
      email: address,
      password: pw,
      options: {
        data: { username: name, full_name: name, age: ageValue },
        emailRedirectTo: pageUrl(ROUTES.welcome),
      },
    });

    if (error) {
      const code = errorCode(error);
      if (code === 'user_already_exists' || code === 'email_exists') return setFieldError(email, MSG.EMAIL_TAKEN);
      if (code === 'weak_password') return setFieldError(password, MSG.PASSWORD_WEAK);
      if (code === 'email_address_invalid') return setFieldError(email, MSG.EMAIL_NO_MAILBOX);
      return setStatus(status, friendlyError(error));
    }

    // With email confirmation on, Supabase hides "already registered" by
    // returning a user with no identities.
    if (data.user && data.user.identities?.length === 0) {
      return setFieldError(email, MSG.EMAIL_TAKEN);
    }

    // Email confirmation turned off in Supabase: signed in right away.
    if (data.session) {
      location.href = ROUTES.welcome;
      return;
    }

    sentEmail = address;
    showCheckEmail();
  } catch (error) {
    setStatus(status, friendlyError(error));
  } finally {
    setBusy(submitBtn, false);
    submitting = false;
  }
});

// ---------- PART 5: "Confirm your email" step ----------
function showCheckEmail() {
  $('sentTo').textContent = sentEmail;
  $('signupCard').hidden = true;
  $('checkEmailCard').hidden = false;
  $('checkEmailCard').querySelector('h1').focus?.();
}

$('resendBtn').addEventListener('click', async () => {
  const btn = $('resendBtn');
  setBusy(btn, true, 'Sending…');
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: sentEmail,
    options: { emailRedirectTo: pageUrl(ROUTES.welcome) },
  });
  setBusy(btn, false);
  if (error) setStatus($('resendStatus'), friendlyError(error));
  else setStatus($('resendStatus'), 'A new confirmation email is on its way.', 'success');
});

$('startOverBtn').addEventListener('click', () => {
  $('checkEmailCard').hidden = true;
  $('signupCard').hidden = false;
  setStatus($('resendStatus'), '');
  email.focus();
  email.select();
});

// ---------- PART 6: Continue with Google ----------
$('googleBtn').addEventListener('click', async () => {
  setStatus(status, '');
  setBusy($('googleBtn'), true, 'Opening Google…');
  const problem = await startGoogleSignIn(nextParam());
  if (problem) {
    setBusy($('googleBtn'), false);
    setStatus(status, problem);
  }
});
