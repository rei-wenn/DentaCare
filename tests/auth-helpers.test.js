import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROUTES, route } from '../frontend/assets/js/core/routes.js';
import {
  safeNext,
  pathAfterLogin,
  getAuthProviders,
  hasProvider,
  pageUrl,
  waitForOAuthSession,
  hasOAuthCallbackParams,
  extractOAuthError,
} from '../frontend/assets/js/core/auth-helpers.js';

test('ROUTES includes portal and resetPassword and safeNext blocks external URLs', () => {
  assert.equal(ROUTES.portal, 'account/portal.html');
  assert.equal(ROUTES.resetPassword, 'account/reset-password.html');
  assert.equal(route(ROUTES.portal, { tab: 'bills' }), 'account/portal.html?tab=bills');

  assert.equal(safeNext('account/portal.html?tab=records', ROUTES.home), 'account/portal.html?tab=records');
  assert.equal(
    safeNext('/pages/appointment.html?dentist=Montalbo&service=Check-up', ROUTES.home),
    'pages/appointment.html?dentist=Montalbo&service=Check-up'
  );
  assert.equal(safeNext('https://evil.example/phish', ROUTES.home), ROUTES.home);
  assert.equal(safeNext('javascript:alert(1)', ROUTES.home), ROUTES.home);
  assert.equal(safeNext('//evil.example', ROUTES.book), ROUTES.book);

  const configToml = fs.readFileSync(path.resolve('supabase/config.toml'), 'utf8');
  assert.match(configToml, /\[auth\.external\.google\]/);
  assert.match(configToml, /http:\/\/localhost:8080\/\*\*/);
});

test('pathAfterLogin routes incomplete users, admins, and patients accurately', () => {
  assert.equal(pathAfterLogin({ username: null, role: 'patient' }, ROUTES.portal), 'account/complete-profile.html?next=account%2Fportal.html');
  assert.equal(pathAfterLogin({ username: 'staff1', role: 'admin' }, null), ROUTES.admin);
  assert.equal(pathAfterLogin({ username: 'ana', role: 'patient' }, ROUTES.portal), ROUTES.portal);
  assert.equal(pathAfterLogin({ username: 'ana', role: 'patient' }, 'https://bad.site'), ROUTES.book);
});

test('getAuthProviders & hasProvider normalize app_metadata and identities', () => {
  const session = {
    user: {
      app_metadata: { provider: 'email', providers: ['email', 'Google'] },
      identities: [{ provider: 'google' }],
    },
  };
  assert.deepEqual(getAuthProviders(session), ['email', 'google']);
  assert.equal(hasProvider(session, 'google'), true);
  assert.equal(hasProvider(session, 'github'), false);
  assert.equal(pageUrl(ROUTES.resetPassword, 'https://dentacare.example/account/'), 'https://dentacare.example/account/account/reset-password.html');
});

test('waitForOAuthSession resolves on PKCE SIGNED_IN callback event', async () => {
  let listener = null;
  const mockSession = { user: { id: 'patient-1' } };
  const mockClient = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: (cb) => {
        listener = cb;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  };

  const promise = waitForOAuthSession({
    client: mockClient,
    search: '?code=pkce_123',
    timeoutMs: 500,
  });

  setTimeout(() => listener?.('SIGNED_IN', mockSession), 15);
  const resolved = await promise;
  assert.deepEqual(resolved, mockSession);
});

test('hasOAuthCallbackParams spots PKCE, email-link and implicit callbacks only', () => {
  assert.equal(hasOAuthCallbackParams('?code=abc123', ''), true);
  assert.equal(hasOAuthCallbackParams('?next=pages%2Fappointment.html&code=abc', ''), true);
  assert.equal(hasOAuthCallbackParams('?token_hash=xyz&type=signup', ''), true);
  assert.equal(hasOAuthCallbackParams('', '#access_token=t&refresh_token=r'), true);
  assert.equal(hasOAuthCallbackParams('', ''), false);
  assert.equal(hasOAuthCallbackParams('?next=pages%2Fappointment.html', ''), false);
  assert.equal(hasOAuthCallbackParams('?promocode=SMILE', ''), false);
});

test('extractOAuthError reads errors from the query string or the hash', () => {
  assert.deepEqual(extractOAuthError('?error=access_denied&error_description=User+denied', ''), {
    error: 'access_denied',
    code: 'access_denied',
    description: 'User denied',
  });
  assert.deepEqual(extractOAuthError('', '#error=server_error&error_code=bad_oauth_state&error_description=OAuth+state+missing'), {
    error: 'server_error',
    code: 'bad_oauth_state',
    description: 'OAuth state missing',
  });
  assert.equal(extractOAuthError('?code=abc', '#'), null);
  assert.equal(extractOAuthError('', ''), null);
});

test('waitForOAuthSession settles at once when a failed exchange emits INITIAL_SESSION null', async () => {
  const mockClient = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: (cb) => {
        // auth-js replays INITIAL_SESSION to new subscribers once init has finished.
        setTimeout(() => cb('INITIAL_SESSION', null), 5);
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  };
  const started = Date.now();
  const resolved = await waitForOAuthSession({ client: mockClient, search: '?code=expired', timeoutMs: 5000 });
  assert.equal(resolved, null);
  assert.ok(Date.now() - started < 1000, 'must not wait for the timeout');
});

test('Google sign-in contract: clean redirectTo and bfcache button resets', () => {
  const authJs = fs.readFileSync(path.resolve('frontend/assets/js/core/auth.js'), 'utf8');
  assert.match(authJs, /redirectTo:\s*pageUrl\(ROUTES\.completeProfile\)/, 'redirectTo must be the bare complete-profile URL');
  assert.doesNotMatch(authJs, /route\(ROUTES\.completeProfile/, 'no ?next= on the OAuth redirect URL');
  assert.match(authJs, /prompt:\s*'select_account'/);
  assert.match(authJs, /export const OAUTH_NEXT_KEY = 'dentacare:oauth-next'/);

  for (const page of ['login', 'signup']) {
    const js = fs.readFileSync(path.resolve(`frontend/assets/js/pages/${page}.js`), 'utf8');
    assert.match(js, /addEventListener\('pageshow'/, `${page}.js must reset buttons on back/forward navigation`);
    assert.match(js, /setBusy\(\$\('googleBtn'\), false\)/);
    assert.match(js, /extractOAuthError\(/);
  }
});
