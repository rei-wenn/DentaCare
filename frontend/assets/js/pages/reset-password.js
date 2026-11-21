// Forgot / Reset Password flow (account/reset-password.html)
import { supabase } from '../core/supabase.js';
import { pageUrl, waitForOAuthSession } from '../core/auth.js';
import { friendlyError } from '../core/errors.js';
import { checkEmail, checkNewPassword } from '../core/validate.js';
import { $, setFieldError, showFieldErrors, setStatus, setBusy, wirePasswordToggles } from '../core/form.js';
import { ROUTES, route } from '../core/routes.js';

wirePasswordToggles();

const requestCard = $('requestCard');
const updateCard = $('updateCard');
const requestForm = $('requestResetForm');
const updateForm = $('updatePasswordForm');
const resetEmail = $('resetEmail');
const newPassword = $('newPassword');
const confirmPassword = $('confirmPassword');

function switchToUpdateMode() {
  if (requestCard) requestCard.hidden = true;
  if (updateCard) updateCard.hidden = false;
  newPassword?.focus();
}

// Detect recovery redirect via URL params/hash or Supabase PASSWORD_RECOVERY event.
const hashParams = new URLSearchParams(location.hash.slice(1));
const queryParams = new URLSearchParams(location.search);
const isRecoveryHint =
  hashParams.get('type') === 'recovery' ||
  queryParams.get('type') === 'recovery' ||
  queryParams.has('code') ||
  hashParams.has('access_token');

supabase.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') switchToUpdateMode();
});

if (isRecoveryHint) {
  const session = await waitForOAuthSession({ timeoutMs: 5000 });
  if (session) switchToUpdateMode();
  else {
    setStatus(
      $('requestStatus'),
      'This password reset link may have expired. Request a fresh link below.',
      'error'
    );
  }
}

// Mode A: Request reset email
requestForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  setStatus($('requestStatus'), '');
  const address = resetEmail.value.trim().toLowerCase();
  if (!showFieldErrors([[resetEmail, checkEmail(address)]])) return;

  const btn = $('requestBtn');
  setBusy(btn, true, 'Sending link…');
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(address, {
      redirectTo: pageUrl(ROUTES.resetPassword),
    });
    if (error) {
      setStatus($('requestStatus'), friendlyError(error));
      return;
    }
    setStatus(
      $('requestStatus'),
      `If an account exists for ${address}, a password reset link is on its way. Check your inbox and Spam folder.`,
      'success'
    );
    requestForm.reset();
  } catch (err) {
    setStatus($('requestStatus'), friendlyError(err));
  } finally {
    setBusy(btn, false);
  }
});

// Mode B: Save new password
updateForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  setStatus($('updateStatus'), '');
  const pw = newPassword.value;
  const confirm = confirmPassword.value;
  const matchError = pw !== confirm ? 'Passwords do not match.' : '';

  if (
    !showFieldErrors([
      [newPassword, checkNewPassword(pw)],
      [confirmPassword, matchError],
    ])
  ) {
    return;
  }

  const btn = $('updateBtn');
  setBusy(btn, true, 'Updating…');
  try {
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) {
      setStatus($('updateStatus'), friendlyError(error));
      return;
    }
    location.replace(route(ROUTES.login, { reset: 'ok' }));
  } catch (err) {
    setStatus($('updateStatus'), friendlyError(err));
  } finally {
    setBusy(btn, false);
  }
});

for (const input of [resetEmail, newPassword, confirmPassword].filter(Boolean)) {
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true') setFieldError(input, '');
  });
}
