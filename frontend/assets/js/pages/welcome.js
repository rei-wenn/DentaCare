// Welcome page (account/welcome.html)
// Reached after confirming the sign-up email, or after a Google user
// picks a username. Shows the welcome message + booking notice, with
// buttons to book or continue to the home page.
import { getProfile, displayName } from '../core/auth.js';
import { MSG, friendlyError } from '../core/errors.js';
import { $, setStatus } from '../core/form.js';
import { ROUTES } from '../core/routes.js';

function showProblem(title, text, actions) {
  $('waitTitle').textContent = title;
  setStatus($('waitStatus'), text, 'error', actions);
}

// Supabase puts errors from the email link in the URL (e.g. link expired).
const query = new URLSearchParams(location.search);
const hash = new URLSearchParams(location.hash.slice(1));
const linkError = query.get('error_description') || hash.get('error_description');
const linkCode = query.get('error_code') || hash.get('error_code');

try {
  const profile = await getProfile();

  if (!profile) {
    if (linkError) {
      showProblem(
        'This confirmation link didn’t work',
        linkCode === 'otp_expired' ? MSG.LINK_EXPIRED : friendlyError({ message: linkError }),
        [{ href: ROUTES.login, label: 'Log in' }]
      );
    } else {
      showProblem('Please log in first', 'Log in to see your account.', [
        { href: ROUTES.login, label: 'Log in' },
        { href: ROUTES.signup, label: 'Create an account' },
      ]);
    }
  } else if (!profile.username) {
    location.replace(ROUTES.completeProfile);
  } else {
    $('welcomeName').textContent = displayName(profile);
    $('waitCard').hidden = true;
    $('welcomeCard').hidden = false;
    // Remove the one-time tokens from the address bar.
    if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  }
} catch (error) {
  showProblem('We couldn’t load your account', friendlyError(error), [{ href: ROUTES.welcome, label: 'Try again' }]);
}
