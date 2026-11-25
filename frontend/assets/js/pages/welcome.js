// Welcome page (account/welcome.html)
// Reached after confirming the sign-up email, or after a Google user
// completes their profile. Restores any pending ?next= destination on the CTA.
import {
  getProfile,
  displayName,
  nextParam,
  safeNext,
  waitForOAuthSession,
  extractOAuthError,
  readStoredOAuthNext,
  clearStoredOAuthNext,
} from '../core/auth.js';
import { MSG, friendlyError } from '../core/errors.js';
import { $, setStatus } from '../core/form.js';
import { ROUTES } from '../core/routes.js';

function showProblem(title, text, actions) {
  $('waitTitle').textContent = title;
  setStatus($('waitStatus'), text, 'error', actions);
}

const linkProblem = extractOAuthError(location.search, location.hash);
const next = safeNext(nextParam() || readStoredOAuthNext(), '');

try {
  // A confirmation or OAuth redirect can land here with ?code=: let it settle first.
  await waitForOAuthSession();
  const profile = await getProfile();

  if (!profile) {
    if (linkProblem) {
      showProblem(
        'This confirmation link didn’t work',
        linkProblem.code === 'otp_expired'
          ? MSG.LINK_EXPIRED
          : friendlyError({ code: linkProblem.code, message: linkProblem.description || linkProblem.error }),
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
    const primaryCta = document.querySelector('#welcomeCard .welcome-actions a.ap-btn--primary');
    if (primaryCta && next) {
      primaryCta.setAttribute('href', next);
      if (next !== ROUTES.book) primaryCta.textContent = 'Continue where you left off';
    }
    clearStoredOAuthNext();

    $('waitCard').hidden = true;
    $('welcomeCard').hidden = false;
    // Remove the one-time tokens from the address bar.
    if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  }
} catch (error) {
  showProblem('We couldn’t load your account', friendlyError(error), [{ href: ROUTES.welcome, label: 'Try again' }]);
}
