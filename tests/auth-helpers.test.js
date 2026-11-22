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
