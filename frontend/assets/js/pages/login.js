// Log-in page (account/login.html)
// Clear messages for every case:
//   no account with that email   -> "No account uses this email" + sign-up link
//   account made with Google     -> "Use Continue with Google"
//   wrong password               -> "Incorrect password"
//   email not confirmed yet      -> explanation + "Resend confirmation email"
// After login: no username -> complete-profile, admin -> dashboard,
// patient -> ?next= page (default: booking).
import { supabase } from '../core/supabase.js';
import { getProfile, pageUrl, pathAfterLogin, nextParam, safeNext } from '../core/auth.js';
import { MSG, friendlyError, errorCode, isSetupError } from '../core/errors.js';
import { checkEmail } from '../core/validate.js';
import { $, setFieldError, showFieldErrors, setStatus, setBusy, wirePasswordToggles } from '../core/form.js';
import { ROUTES, route } from '../core/routes.js';

const form = $('loginForm');
const email = $('email');
const password = $('password');
const status = $('status');
const submitBtn = $('submitBtn');
const next = nextParam();

wirePasswordToggles();

// ---------- PART 1: Notices passed in the link ----------
const params = new URLSearchParams(location.search);
if (params.get('notice') === 'book' || next === ROUTES.book) {
  setStatus($('notice'), 'Please log in or create an account to book an appointment.', 'info');
}
if (params.get('reset') === 'ok') {
  setStatus($('notice'), 'Your password has been updated. Log in with your new password.', 'success');
}
if (params.get('error_description')) {
  setStatus($('notice'), friendlyError({ message: params.get('error_description') }, MSG.GOOGLE_FAILED));
}

// ---------- PART 2: Already signed in? Skip this page ----------
try {
  const profile = await getProfile();
  if (profile) location.replace(pathAfterLogin(profile, next));
} catch {
  /* backend unreachable: show the form anyway */
}

// ---------- PART 3: Work out why a login failed ----------
async function explainLoginFailure(address) {
  const { data, error } = await supabase.rpc('check_email_status', { p_email: address });
  if (error) {
    // Older database without the helper: give the safe combined message.
    return { field: password, text: isSetupError(error) ? 'Email or password is incorrect.' : friendlyError(error) };
  }
  if (!data?.exists) {
    return {
      field: email,
      text: MSG.NO_ACCOUNT,
      actions: [{ href: ROUTES.signup, label: 'Create an account' }],
    };
  }
  const providers = data.providers ?? [];
  if (!providers.includes('email') && providers.includes('google')) {
    return { field: null, text: MSG.GOOGLE_ONLY };
  }
  return { field: password, text: MSG.WRONG_PASSWORD };
}

// ---------- PART 4: Log in with email + password ----------
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  setStatus(status, '');
  const address = email.value.trim().toLowerCase();
  const pw = password.value;

  const ok = showFieldErrors([
    [email, checkEmail(address)],
    [password, pw ? '' : MSG.PASSWORD_REQUIRED],
  ]);
  if (!ok) return;

  setBusy(submitBtn, true, 'Logging in…');
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: address, password: pw });

    if (error) {
      const code = errorCode(error);
      if (code === 'invalid_credentials' || /invalid login credentials/i.test(error.message ?? '')) {
        const why = await explainLoginFailure(address);
        if (why.field === email) {
          setFieldError(email, why.text);
          setStatus(status, 'New to DentaCare?', 'info', why.actions);
        } else if (why.field) {
          setFieldError(why.field, why.text);
          why.field.focus();
        } else {
          setStatus(status, why.text, 'info');
        }
        return;
      }
      if (code === 'email_not_confirmed' || /email not confirmed/i.test(error.message ?? '')) {
        setStatus(status, MSG.EMAIL_NOT_CONFIRMED, 'info', [
          { label: 'Resend confirmation email', onClick: () => resendConfirmation(address) },
        ]);
        return;
      }
      setStatus(status, friendlyError(error));
      return;
    }

    const profile = await getProfile();
    location.href = pathAfterLogin(profile, next);
  } catch (error) {
    setStatus(status, friendlyError(error));
  } finally {
    setBusy(submitBtn, false);
  }
});

async function resendConfirmation(address) {
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: address,
    options: { emailRedirectTo: pageUrl(ROUTES.welcome) },
  });
  if (error) setStatus(status, friendlyError(error));
  else setStatus(status, `We sent a new confirmation link to ${address}.`, 'success');
}

// Typing again clears the old message for that field.
for (const input of [email, password]) {
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true') setFieldError(input, '');
  });
}

// ---------- PART 5: Continue with Google ----------
$('googleBtn').addEventListener('click', async () => {
  setStatus(status, '');
  setBusy($('googleBtn'), true, 'Opening Google…');
  const safeRedirect = safeNext(next, '');
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (safeRedirect) sessionStorage.setItem('dentacare:oauth-next', safeRedirect);
      else sessionStorage.removeItem('dentacare:oauth-next');
    }
    const target = route(ROUTES.completeProfile, safeRedirect ? { next: safeRedirect } : {});
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: pageUrl(target),
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) {
      setBusy($('googleBtn'), false);
      setStatus(status, friendlyError(error, MSG.GOOGLE_FAILED));
    }
  } catch (err) {
    setBusy($('googleBtn'), false);
    setStatus(status, friendlyError(err, MSG.GOOGLE_FAILED));
  }
});
