import test from 'node:test';
import assert from 'node:assert/strict';

import { AppError, errorResponse } from '../../supabase/functions/_shared/errors.ts';
import {
  getAllowedOrigins,
  getCorsHeaders,
  handleCorsPreflight,
  isOriginAllowed,
} from '../../supabase/functions/_shared/cors.ts';
import {
  getCallerProfile,
  requireAdmin,
  requireWebhookOrAdmin,
  verifyWebhookSecret,
} from '../../supabase/functions/_shared/auth.ts';
import {
  checkRateLimit,
  hashIdentifier,
  resetRateLimitMemory,
} from '../../supabase/functions/_shared/rate-limit.ts';

function mockSupabaseAuth({ user = null, authError = null, profile = null } = {}) {
  return {
    auth: {
      async getUser() {
        return { data: { user }, error: authError };
      },
    },
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async single() {
          return { data: profile, error: profile ? null : { code: 'PGRST116' } };
        },
      };
    },
  };
}

test('Shared errors: unexpected errors never leak internal messages or stack traces', async () => {
  const err = new Error('password authentication failed for postgres user at 10.0.0.5');
  const res = errorResponse(err, { Vary: 'Origin' });
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'INTERNAL_ERROR');
  assert.doesNotMatch(body.error.message, /postgres|10\.0\.0\.5/);

  const appErr = new AppError('FORBIDDEN', 'Admin access required.', 403);
  const res403 = errorResponse(appErr);
  assert.equal(res403.status, 403);
  const body403 = await res403.json();
  assert.equal(body403.error.code, 'FORBIDDEN');
});

test('CORS: allows configured origins and blocks untrusted origins on preflight', async () => {
  const allowed = getAllowedOrigins('http://localhost:8080, https://dentacare.clinic');
  assert.deepEqual(allowed, ['http://localhost:8080', 'https://dentacare.clinic']);
  assert.equal(isOriginAllowed('http://localhost:8080', allowed), true);
  assert.equal(isOriginAllowed('https://attacker.example', allowed), false);

  const okPreflight = handleCorsPreflight(
    new Request('https://fn.local/den-chat', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:8080' },
    }),
    allowed
  );
  assert.equal(okPreflight?.status, 204);
  assert.equal(okPreflight?.headers.get('access-control-allow-origin'), 'http://localhost:8080');

  const blockedPreflight = handleCorsPreflight(
    new Request('https://fn.local/den-chat', {
      method: 'OPTIONS',
      headers: { Origin: 'https://attacker.example' },
    }),
    allowed
  );
  assert.equal(blockedPreflight?.status, 403);

  const headersForEvil = getCorsHeaders(
    new Request('https://fn.local/den-chat', {
      method: 'POST',
      headers: { Origin: 'https://attacker.example' },
    }),
    allowed
  );
  assert.equal(headersForEvil['Access-Control-Allow-Origin'], undefined);
});

test('Auth: webhook secret, guest handling, and admin guard enforce access control', async () => {
  const goodSecretReq = new Request('https://fn.local/send', {
    method: 'POST',
    headers: { 'x-webhook-secret': 'super-secret-123' },
  });
  assert.equal(verifyWebhookSecret(goodSecretReq, 'super-secret-123'), true);
  assert.equal(verifyWebhookSecret(goodSecretReq, 'wrong-secret'), false);

  const guestCtx = await getCallerProfile(new Request('https://fn.local/den'));
  assert.equal(guestCtx.user, null);
  assert.equal(guestCtx.isAdmin, false);

  const patientClient = mockSupabaseAuth({
    user: { id: 'u-patient', email: 'patient@example.com' },
    profile: { id: 'u-patient', role: 'patient', username: 'pat1', full_name: 'Pat', email: 'patient@example.com' },
  });
  await assert.rejects(
    async () =>
      requireAdmin(
        new Request('https://fn.local/quack', {
          headers: { Authorization: 'Bearer patient-jwt-token' },
        }),
        patientClient
      ),
    (err) => err instanceof AppError && err.status === 403 && err.code === 'FORBIDDEN'
  );

  const adminClient = mockSupabaseAuth({
    user: { id: 'u-admin', email: 'admin@dentacare.ph' },
    profile: { id: 'u-admin', role: 'admin', username: 'admin1', full_name: 'Admin', email: 'admin@dentacare.ph' },
  });
  const caller = await requireWebhookOrAdmin(
    new Request('https://fn.local/send', {
      headers: { Authorization: 'Bearer admin-jwt-token' },
    }),
    adminClient,
    'expected-secret'
  );
  assert.equal(caller.mode, 'admin');
  assert.equal(caller.user?.id, 'u-admin');
});

test('Rate limit: hashes identifiers cleanly and enforces sliding window cap', async () => {
  resetRateLimitMemory();
  const hash = await hashIdentifier('192.168.1.1');
  assert.equal(hash.length, 64);

  const t0 = new Date('2026-11-22T08:00:00Z');
  const r1 = await checkRateLimit({ bucketKey: 'test:1', maxRequests: 2, now: t0 });
  assert.equal(r1.count, 1);
  assert.equal(r1.remaining, 1);

  const r2 = await checkRateLimit({ bucketKey: 'test:1', maxRequests: 2, now: new Date(t0.getTime() + 1000) });
  assert.equal(r2.count, 2);
  assert.equal(r2.remaining, 0);

  await assert.rejects(
    async () =>
      checkRateLimit({
        bucketKey: 'test:1',
        maxRequests: 2,
        now: new Date(t0.getTime() + 2000),
      }),
    (err) => err instanceof AppError && err.status === 429 && err.code === 'RATE_LIMITED'
  );

  // Window resets after 1 hour
  const rAfterWindow = await checkRateLimit({
    bucketKey: 'test:1',
    maxRequests: 2,
    now: new Date(t0.getTime() + 3600_001),
  });
  assert.equal(rAfterWindow.count, 1);
});

test('CORS: every header the Dr. Quack client sends is allowed by the preflight', async () => {
  const { getCorsHeaders } = await import('../../supabase/functions/_shared/cors.ts');
  const clientSrc = await import('node:fs').then((fs) =>
    fs.readFileSync(new URL('../../frontend/assets/js/components/dr-quack-client.js', import.meta.url), 'utf8')
  );
  const headersBlock = clientSrc.match(/const headers = \{([\s\S]*?)\};/)[1];
  const sent = [...headersBlock.matchAll(/^\s*'?([A-Za-z-]+)'?\s*:/gm)].map((m) => m[1].toLowerCase());
  const req = new Request('https://fn.local/dr-quack', { headers: { Origin: 'http://localhost:8080' } });
  const allowed = getCorsHeaders(req, ['http://localhost:8080'])['Access-Control-Allow-Headers']
    .split(',')
    .map((h) => h.trim().toLowerCase());
  for (const h of sent.filter((h) => h !== 'accept')) {
    assert.ok(allowed.includes(h), `"${h}" is sent by the browser but not allowed by CORS`);
  }
  assert.ok(allowed.includes('x-assistant-role'));
});
