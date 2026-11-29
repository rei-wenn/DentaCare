// Robi never reads a server error out as it is ("Invalid or expired
// authentication token."): a stale sign-in is renewed and the question asked
// again, an ended one moves Robi to the visitor's front desk, and every other
// refusal gets plain words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { MSG } from '../frontend/assets/js/core/errors.js';
import { supabase } from '../frontend/assets/js/core/supabase.js';
import { callRobi } from '../frontend/assets/js/components/robi-client.js';
import {
  GENERIC_TROUBLE,
  SESSION_EXPIRED,
  isReadable,
  robiErrorReply,
  robiErrorText,
} from '../frontend/assets/js/components/robi-errors.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
// What a receptionist would never say.
const DEVELOPER_TALK = /token|jwt|authenticat|authoriz|base64|mime|config|supabase|caller|webhook|payload|origin|[a-z][A-Z]|\b[A-Z]+_[A-Z_]+\b/;

test('the expired sign-in reply is plain words with a way to sign in again', () => {
  for (const error of [
    { code: 'UNAUTHORIZED', message: 'Invalid or expired authentication token.' },
    { code: SESSION_EXPIRED, message: 'The sign-in has ended.' },
  ]) {
    const reply = robiErrorReply({ ok: false, status: 401, error });
    assert.match(reply.text, /^Your sign-in has expired, so I can’t open your account/);
    assert.doesNotMatch(reply.text, DEVELOPER_TALK);
    assert.equal(reply.signIn, true);
    assert.deepEqual(reply.cards.map((c) => [c.type, c.label]), [['cta', 'Sign in again']]);
    assert.match(reply.cards[0].href, /^account\/login\.html/);
  }
  const staff = robiErrorReply(
    { ok: false, status: 401, error: { code: 'UNAUTHORIZED', message: 'Invalid or expired authentication token.' } },
    { staff: true }
  );
  assert.match(staff.text, /can’t reach the clinic’s records/);
});

test('each refusal gets its own plain words; a message written for people passes through', () => {
  const said = (status, code, message, opts) => robiErrorText({ ok: false, status, error: { code, message } }, opts);
  assert.equal(said(401, 'FORBIDDEN', 'Please sign in to use this assistant feature.'), 'Please sign in first, then I can help with that.');
  assert.match(said(429, 'RATE_LIMITED', 'Rate limit exceeded. Please wait before trying again.'), /lot of questions/);
  assert.match(said(403, 'FORBIDDEN', 'This conversation belongs to the patient assistant.'), /isn’t something I can do/);
  assert.match(said(400, 'VALIDATION_ERROR', 'appointmentId is required.'), /say it another way/);
  assert.match(said(400, 'INVALID_CONFIRMATION_TOKEN', 'Confirmation token is invalid or does not match the requested action.'), /timed out/);
  assert.equal(said(400, 'BOOKING_FAILED', 'DENTIST_UNAVAILABLE'), MSG.DENTIST_UNAVAILABLE);
  assert.equal(
    said(400, 'VALIDATION_ERROR', 'That recording is too long. Keep voice messages under a minute.'),
    'That recording is too long. Keep voice messages under a minute.'
  );
  assert.equal(said(500, 'CONFIG_ERROR', 'Supabase client configuration is missing.'), GENERIC_TROUBLE);
  // Nothing came back at all: the caller's own fallback.
  assert.equal(robiErrorText({ ok: false, status: 0, error: null }, { fallback: 'Try again.' }), 'Try again.');
});

test('no message the robi server can send reaches the person as developer talk', () => {
  const sources = [
    'supabase/functions/_shared/auth.ts',
    'supabase/functions/_shared/errors.ts',
    'supabase/functions/robi/index.ts',
    'supabase/functions/robi/roles.ts',
    ...fs
      .readdirSync(path.join(root, 'supabase/functions/robi'), { recursive: true })
      .filter((f) => String(f).endsWith('.ts'))
      .map((f) => `supabase/functions/robi/${String(f).replace(/\\/g, '/')}`),
  ].filter((f) => fs.existsSync(path.join(root, f)));
  const found = [];
  for (const file of new Set(sources)) {
    for (const m of read(file).matchAll(/new AppError\(\s*'([A-Z_]+)',\s*(['"`])((?:(?!\2).)+)\2,\s*(\d{3})/gs)) {
      found.push({ code: m[1], message: m[3], status: Number(m[4]) });
    }
  }
  assert.ok(found.length >= 15, `expected the server's refusals, found ${found.length}`);
  assert.ok(found.some((e) => e.message === 'Invalid or expired authentication token.'));
  for (const { code, message, status } of found) {
    const text = robiErrorText({ ok: false, status, error: { code, message } });
    assert.doesNotMatch(text, DEVELOPER_TALK, `${code}: ${message} -> ${text}`);
  }
});

test('isReadable tells plain sentences from developer messages', () => {
  for (const ok of ['Name is required.', 'Message must be at least 10 characters.', 'Voice is not available for your account.']) {
    assert.equal(isReadable(ok), true, ok);
  }
  for (const no of [
    'Invalid or expired authentication token.',
    'appointmentId is required.',
    'goal or steps is required.',
    'audio (base64) and a supported mimeType are required.',
    'Supabase client configuration is missing.',
    'new row violates row-level security policy for table "inventory"',
    '',
  ]) {
    assert.equal(isReadable(no), false, no);
  }
});

/** callRobi against a fake server and a fake stored sign-in. */
async function withFakes({ server, renew, stored = 'old-token', network = false }, run) {
  const auth = supabase.auth;
  const saved = { getSession: auth.getSession, refreshSession: auth.refreshSession, signOut: auth.signOut, fetch: globalThis.fetch };
  const seen = { tokens: [], signOuts: [] };
  let current = stored;
  auth.getSession = async () => ({ data: { session: current ? { access_token: current } : null }, error: null });
  auth.refreshSession = async () => {
    if (network) return { data: { session: null }, error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 }) };
    if (!renew) return { data: { session: null, user: null }, error: Object.assign(new Error('Invalid Refresh Token'), { name: 'AuthApiError', status: 400 }) };
    current = renew;
    return { data: { session: { access_token: renew } }, error: null };
  };
  auth.signOut = async (opts) => {
    seen.signOuts.push(opts);
    current = null;
    return { error: null };
  };
  globalThis.fetch = async (_url, init) => {
    const token = init.headers.Authorization.replace(/^Bearer /, '');
    seen.tokens.push(token);
    const [status, body] = server(token);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  try {
    await run(seen);
  } finally {
    Object.assign(auth, { getSession: saved.getSession, refreshSession: saved.refreshSession, signOut: saved.signOut });
    globalThis.fetch = saved.fetch;
  }
}

const expired = [401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid or expired authentication token.' } }];
const answered = [200, { ok: true, reply: 'We open at 9 AM.', role: 'patient' }];

test('a stale sign-in is renewed and the question asked again, unseen', async () => {
  await withFakes({ server: (t) => (t === 'new-token' ? answered : expired), renew: 'new-token' }, async (seen) => {
    const res = await callRobi({ message: 'When do you open?' }, { roleHint: 'patient' });
    assert.equal(res.ok, true);
    assert.equal(res.data.reply, 'We open at 9 AM.');
    assert.deepEqual(seen.tokens, ['old-token', 'new-token']);
    assert.deepEqual(seen.signOuts, []);
  });
});

test('an ended sign-in is cleared on this device and reported as SESSION_EXPIRED', async () => {
  await withFakes({ server: () => expired, renew: null }, async (seen) => {
    const res = await callRobi({ message: 'Show my visits' }, { roleHint: 'patient' });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, SESSION_EXPIRED);
    assert.deepEqual(seen.tokens, ['old-token']);
    assert.deepEqual(seen.signOuts, [{ scope: 'local' }]);
  });
});

test('no sign-in service to renew with: treated as unreachable, nothing cleared', async () => {
  await withFakes({ server: () => expired, network: true }, async (seen) => {
    const res = await callRobi({ message: 'Hi' }, { roleHint: 'patient' });
    assert.deepEqual(res, { ok: false, status: 0, error: null });
    assert.deepEqual(seen.signOuts, []);
  });
});

test('nothing is renewed for a visitor, the front desk, or a "please sign in" refusal', async () => {
  const signInFirst = [401, { ok: false, error: { code: 'FORBIDDEN', message: 'Please sign in to use this assistant feature.' } }];
  await withFakes({ server: () => signInFirst, renew: 'new-token' }, async (seen) => {
    const res = await callRobi({ message: 'Book me in' }, { roleHint: 'patient' });
    assert.equal(res.error.code, 'FORBIDDEN');
    assert.deepEqual(seen.tokens, ['old-token']);
  });
  await withFakes({ server: () => expired, renew: 'new-token' }, async (seen) => {
    await callRobi({ message: 'Hi' }, { roleHint: 'guest', asGuest: true });
    assert.equal(seen.tokens.length, 1);
    assert.notEqual(seen.tokens[0], 'old-token');
  });
});

test('the modes show Robi’s words, never the server’s, and Robi moves to the front desk on sign-out', () => {
  const patient = read('frontend/assets/js/components/robi-patient.js');
  const staff = read('frontend/assets/js/components/robi-staff.js');
  for (const [name, src] of [['patient', patient], ['staff', staff]]) {
    assert.doesNotMatch(src, /add(?:Bot|Staff)Reply\(\s*res\.error\.message/, name);
    assert.doesNotMatch(src, /\.error\??\.message \|\|/, name);
    assert.match(src, /robiErrorReply\(/, name);
  }
  const robi = read('frontend/assets/js/components/robi.js');
  assert.match(robi, /res\.error\?\.code === SESSION_EXPIRED/);
  assert.match(robi, /askAgainAsVisitor\(question\)/);
  assert.match(robi, /You’ve been signed out, so this is a fresh conversation\./);
  // Asked again only for a patient whose question the sign-out cut off, never for staff.
  assert.match(robi, /callRole === 'patient' && turn && roleSwitchTurn === turn/);
});
