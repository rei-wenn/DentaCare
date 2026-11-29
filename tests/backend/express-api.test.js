// Express API (backend/app.js): every route, input check and error path,
// run on a random port against a fake Supabase client.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createApp } from '../../backend/app.js';

const DENTIST = '11111111-1111-4111-8111-111111111111';
const SERVICE = '22222222-2222-4222-8222-222222222222';

// ---------- Fake Supabase ----------
function fakeSupabase(overrides = {}) {
  const calls = { from: [], rpc: [], inserts: [], tokens: [] };
  const tables = {
    clinic_info: { data: { id: 1, name: 'DentaCare Clinic' }, error: null },
    services: { data: [{ id: SERVICE, name: 'Cleaning', duration_minutes: 30, is_featured: true }], error: null },
    dentists: { data: [{ id: DENTIST, full_name: 'Maria Santos', specialization: 'General' }], error: null },
    dentist_schedules: { data: [{ dentist_id: DENTIST, day_of_week: 1, start_time: '09:00', end_time: '17:00' }], error: null },
    inquiries: { data: null, error: null },
    ...overrides.tables,
  };
  const rpcs = {
    get_available_slots: { data: [{ slot_start: '2026-12-01T01:00:00Z', slot_end: '2026-12-01T01:30:00Z' }], error: null },
    book_appointment: { data: { id: 'appt-1', status: 'pending' }, error: null },
    ...overrides.rpcs,
  };

  function client(token = null) {
    return {
      from(table) {
        calls.from.push(table);
        const result = () => {
          const r = tables[table];
          return typeof r === 'function' ? r() : r;
        };
        const builder = {
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          limit: () => builder,
          insert(row) {
            calls.inserts.push({ table, row });
            return Promise.resolve(result());
          },
          maybeSingle: () => Promise.resolve(result()),
          then: (ok, fail) => Promise.resolve(result()).then(ok, fail),
        };
        return builder;
      },
      rpc(name, params) {
        calls.rpc.push({ name, params, token });
        return Promise.resolve(rpcs[name]);
      },
    };
  }

  return {
    calls,
    factory: {
      publicClient: () => client(),
      clientForUser: (token) => {
        calls.tokens.push(token);
        return client(token);
      },
    },
  };
}

async function start(fake, options = {}) {
  const app = createApp({ supabase: fake.factory, logRequests: false, ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

const json = (body, headers = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

// ---------- Tests ----------
test('GET /api/health reports server and database status', async () => {
  const srv = await start(fakeSupabase());
  try {
    const res = await fetch(`${srv.base}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'ok');
  } finally {
    await srv.close();
  }

  const down = await start(fakeSupabase({ tables: { services: { data: null, error: { message: 'boom' } } } }));
  try {
    const res = await fetch(`${down.base}/api/health`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).status, 'degraded');
  } finally {
    await down.close();
  }
});

test('GET /api/clinic returns clinic info, services and dentists with schedules', async () => {
  const srv = await start(fakeSupabase());
  try {
    const res = await fetch(`${srv.base}/api/clinic`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.clinicInfo.name, 'DentaCare Clinic');
    assert.equal(body.services.length, 1);
    assert.equal(body.dentists[0].full_name, 'Maria Santos');
    assert.deepEqual(body.dentists[0].schedules, [{ day_of_week: 1, start_time: '09:00', end_time: '17:00' }]);
  } finally {
    await srv.close();
  }
});

test('GET /api/clinic answers 503 when the database returns nothing', async () => {
  const err = { data: null, error: { message: 'fetch failed' } };
  const srv = await start(
    fakeSupabase({ tables: { clinic_info: err, services: err, dentists: err, dentist_schedules: err } })
  );
  try {
    const res = await fetch(`${srv.base}/api/clinic`);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, 'DATABASE_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('GET /api/services, /api/dentists and /api/clinic/info return JSON', async () => {
  const srv = await start(fakeSupabase());
  try {
    const services = await (await fetch(`${srv.base}/api/services?featured=true`)).json();
    assert.equal(services[0].name, 'Cleaning');
    const dentists = await (await fetch(`${srv.base}/api/dentists`)).json();
    assert.equal(dentists[0].schedules.length, 1);
    const info = await (await fetch(`${srv.base}/api/clinic/info`)).json();
    assert.equal(info.id, 1);
  } finally {
    await srv.close();
  }
});

test('GET /api/slots checks its input before calling the database', async () => {
  const fake = fakeSupabase();
  const srv = await start(fake);
  try {
    let res = await fetch(`${srv.base}/api/slots?dentistId=nope&serviceId=${SERVICE}&date=2026-12-01`);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.details.field, 'dentistId');

    res = await fetch(`${srv.base}/api/slots?dentistId=${DENTIST}&serviceId=${SERVICE}&date=2026-02-30`);
    assert.equal(res.status, 400);
    assert.equal(fake.calls.rpc.length, 0, 'invalid input never reaches the database');

    res = await fetch(`${srv.base}/api/slots?dentistId=${DENTIST}&serviceId=${SERVICE}&date=2026-12-01`);
    assert.equal(res.status, 200);
    assert.equal((await res.json())[0].slot_start, '2026-12-01T01:00:00Z');
    assert.deepEqual(fake.calls.rpc[0].params, { p_dentist_id: DENTIST, p_service_id: SERVICE, p_date: '2026-12-01' });
  } finally {
    await srv.close();
  }
});

test('POST /api/appointments needs a login token and forwards it to the database', async () => {
  const fake = fakeSupabase();
  const srv = await start(fake);
  const booking = { dentistId: DENTIST, serviceId: SERVICE, startsAt: '2026-12-01T01:00:00Z', notes: 'First visit' };
  try {
    let res = await fetch(`${srv.base}/api/appointments`, json(booking));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'NOT_AUTHENTICATED');

    res = await fetch(`${srv.base}/api/appointments`, json({ ...booking, startsAt: 'soon' }, { Authorization: 'Bearer abc' }));
    assert.equal(res.status, 400);

    res = await fetch(`${srv.base}/api/appointments`, json(booking, { Authorization: 'Bearer abc' }));
    assert.equal(res.status, 201);
    assert.equal((await res.json()).id, 'appt-1');
    assert.deepEqual(fake.calls.tokens, ['abc']);
    assert.equal(fake.calls.rpc.at(-1).name, 'book_appointment');
    assert.equal(fake.calls.rpc.at(-1).params.p_notes, 'First visit');
  } finally {
    await srv.close();
  }
});

test('POST /api/appointments passes database rule errors through (e.g. DENTIST_UNAVAILABLE)', async () => {
  const fake = fakeSupabase({
    rpcs: { book_appointment: { data: null, error: { code: 'P0001', message: 'DENTIST_UNAVAILABLE' } } },
  });
  const srv = await start(fake);
  try {
    const res = await fetch(
      `${srv.base}/api/appointments`,
      json({ dentistId: DENTIST, serviceId: SERVICE, startsAt: '2026-12-01T01:00:00Z' }, { Authorization: 'Bearer t' })
    );
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'P0001');
    assert.equal(body.error.message, 'DENTIST_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('POST /api/inquiries validates, saves, and returns a reference', async () => {
  const fake = fakeSupabase();
  const srv = await start(fake);
  try {
    let res = await fetch(`${srv.base}/api/inquiries`, json({ name: 'Ana', email: 'not-an-email', message: 'Hello there, a question' }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.details.field, 'email');

    res = await fetch(`${srv.base}/api/inquiries`, json({ name: 'Ana', email: 'ANA@Example.com', message: 'Do you accept walk-ins?', subject: 'Walk-ins' }));
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.reference, /^INQ-[0-9A-F]{8}$/);
    const saved = fake.calls.inserts[0].row;
    assert.equal(saved.email, 'ana@example.com');
    assert.equal(saved.subject, 'Walk-ins');
    assert.equal(saved.id, body.id);
  } finally {
    await srv.close();
  }
});

test('POST /api/inquiries folds phone/subject into the message on an older database', async () => {
  let attempt = 0;
  const fake = fakeSupabase({
    tables: {
      inquiries: () =>
        attempt++ === 0
          ? { data: null, error: { code: 'PGRST204', message: "Could not find the 'phone' column" } }
          : { data: null, error: null },
    },
  });
  const srv = await start(fake);
  try {
    const res = await fetch(`${srv.base}/api/inquiries`, json({ name: 'Ana', email: 'ana@example.com', phone: '0917 123 4567', message: 'Please call me back.' }));
    assert.equal(res.status, 201);
    assert.equal(fake.calls.inserts.length, 2);
    assert.match(fake.calls.inserts[1].row.message, /^Phone: 0917 123 4567\n\nPlease call me back\.$/);
    assert.equal(fake.calls.inserts[1].row.phone, undefined);
  } finally {
    await srv.close();
  }
});

test('POST /api/inquiries is rate limited per visitor', async () => {
  const srv = await start(fakeSupabase(), { inquiryLimit: { windowMs: 60_000, max: 2 } });
  const msg = { name: 'Ana', email: 'ana@example.com', message: 'A question about braces.' };
  try {
    assert.equal((await fetch(`${srv.base}/api/inquiries`, json(msg))).status, 201);
    assert.equal((await fetch(`${srv.base}/api/inquiries`, json(msg))).status, 201);
    const res = await fetch(`${srv.base}/api/inquiries`, json(msg));
    assert.equal(res.status, 429);
    assert.ok(res.headers.get('retry-after'));
  } finally {
    await srv.close();
  }
});

test('API errors are JSON: bad JSON, unknown route, and unexpected crashes hide internals', async () => {
  const crashing = fakeSupabase();
  crashing.factory.publicClient = () => {
    throw new Error('secret internal detail');
  };
  const srv = await start(crashing);
  const originalError = console.error;
  console.error = () => {};
  try {
    let res = await fetch(`${srv.base}/api/inquiries`, json('{bad json'));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'INVALID_JSON');

    res = await fetch(`${srv.base}/api/nothing-here`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'NOT_FOUND');

    res = await fetch(`${srv.base}/api/services`);
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error.code, 'INTERNAL_ERROR');
    assert.ok(!JSON.stringify(body).includes('secret'), 'internal error text never reaches the browser');
  } finally {
    console.error = originalError;
    await srv.close();
  }
});

test('Express serves the website: home page at /, pages, assets, 404 page, security headers', async () => {
  const srv = await start(fakeSupabase());
  try {
    let res = await fetch(`${srv.base}/`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<title>DentaCare Clinic<\/title>/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    // The contact page's "Locate me" button must be allowed to ask for location.
    assert.match(res.headers.get('permissions-policy'), /geolocation=\(self\)/);
    // Robi's voice and wake word need the microphone.
    assert.doesNotMatch(res.headers.get('permissions-policy'), /microphone=\(\)/);

    res = await fetch(`${srv.base}/pages/about.html`);
    assert.equal(res.status, 200);

    res = await fetch(`${srv.base}/assets/js/core/api.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /javascript/);

    res = await fetch(`${srv.base}/no-such-page`);
    assert.equal(res.status, 404);
    assert.match(await res.text(), /<html/i);
  } finally {
    await srv.close();
  }
});

test('Website pages use the Express API helpers for data', () => {
  const read = (p) => fs.readFileSync(p, 'utf8');
  assert.match(read('frontend/assets/js/core/clinic-data.js'), /fetchClinic\(\)/);
  const booking = read('frontend/assets/js/pages/booking.js');
  for (const fn of ['getDentistsList', 'getServicesList', 'getAvailableSlots', 'bookAppointment']) {
    assert.ok(booking.includes(`${fn}(`), `booking.js should call ${fn}()`);
  }
  assert.ok(read('frontend/assets/js/pages/contact.js').includes('sendInquiry('), 'contact.js should call sendInquiry()');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies.express, 'express is a dependency');
  assert.match(pkg.scripts.start, /backend\/server\.js/);
});
