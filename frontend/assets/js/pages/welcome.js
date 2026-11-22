// Welcome page (account/welcome.html)
// Reached after confirming the sign-up email, or after a Google user
// completes their profile. Restores any pending ?next= destination on the CTA.
import { getProfile, displayName, nextParam, safeNext } from '../core/auth.js';
import { MSG, friendlyError } from '../core/errors.js';
import { $, setStatus } from '../core/form.js';
import { ROUTES } from '../core/routes.js';

function showProblem(title, text, actions) {
  $('waitTitle').textContent = title;
  setStatus($('waitStatus'), text, 'error', actions);
}

const query = new URLSearchParams(location.search);
const hash = new URLSearchParams(location.hash.slice(1));
const linkError = query.get('error_description') || hash.get('error_description');
const linkCode = query.get('error_code') || hash.get('error_code');

let storedNext = '';
try {
  storedNext = sessionStorage.getItem('dentacare:oauth-next') || '';
} catch {
  storedNext = '';
}
const next = safeNext(nextParam() || storedNext, '');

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
    const primaryCta = document.querySelector('#welcomeCard .welcome-actions a.btn-solid');
    if (primaryCta && next) {
      primaryCta.setAttribute('href', next);
      if (next !== ROUTES.book) primaryCta.textContent = 'Continue where you left off';
    }
    try {
      sessionStorage.removeItem('dentacare:oauth-next');
    } catch {
      // ignore
    }

    $('waitCard').hidden = true;
    $('welcomeCard').hidden = false;
    // Remove the one-time tokens from the address bar.
    if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  }
} catch (error) {
  showProblem('We couldn’t load your account', friendlyError(error), [{ href: ROUTES.welcome, label: 'Try again' }]);
}
