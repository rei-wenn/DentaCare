import test from 'node:test';
import assert from 'node:assert/strict';

import { buildEmailPayload, handler } from '../../supabase/functions/process-emails/index.ts';

const SECRET = 'test-secret';
const NOW = new Date('2026-11-25T10:00:00.000Z');

function request(secret = SECRET) {
  return new Request('http://localhost/functions/v1/process-emails', {
    method: 'POST',
    headers: secret ? { 'x-webhook-secret': secret } : {},
    body: '{}',
  });
}

// Minimal stand-in for the Supabase client: email_outbox reads/updates and one appointment lookup.
function createMockClient(rows, appointments = {}) {
  const outbox = rows.map((r) => ({ attempts: 0, scheduled_for: '2026-11-25T09:00:00.000Z', ...r }));

  function outboxBuilder() {
    const state = { op: 'select', patch: null, filters: [], limit: Infinity };
    const run = () => {
      const matched = outbox.filter((r) => state.filters.every((fn) => fn(r)));
      if (state.op === 'update') {
        matched.forEach((r) => Object.assign(r, state.patch));
        return { data: matched.map((r) => ({ ...r })), error: null };
      }
      return { data: matched.slice(0, state.limit).map((r) => ({ ...r })), error: null };
    };
    const b = {
      select: () => b,
      update(patch) { state.op = 'update'; state.patch = patch; return b; },
      eq(col, val) { state.filters.push((r) => r[col] === val); return b; },
      lte(col, val) { state.filters.push((r) => String(r[col]) <= String(val)); return b; },
      order: () => b,
      limit(n) { state.limit = n; return b; },
      async maybeSingle() { return { data: run().data[0] ?? null, error: null }; },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
    };
    return b;
  }

  return {
    outbox,
    from(table) {
      if (table === 'email_outbox') return outboxBuilder();
      if (table === 'appointments') {
        let id;
        const b = {
          select: () => b,
          eq(_col, val) { id = val; return b; },
          async maybeSingle() { return { data: appointments[id] ?? null, error: null }; },
        };
        return b;
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

const APPOINTMENT = {
  starts_at: '2026-11-26T02:00:00.000Z',
  ends_at: '2026-11-26T02:30:00.000Z',
  status: 'confirmed',
  type: 'online',
  patient: { full_name: 'Juan Dela Cruz' },
  dentist: { full_name: 'Dr. Santos' },
  service: { name: 'Teeth Cleaning', duration_minutes: 30 },
};

// Shape written by the live patient trigger: ids, status and time only.
function queuedRow(id, extra = {}) {
  return {
    id,
    appointment_id: 'appt-1',
    recipient_email: 'juan@example.com',
    template_key: 'appointment_status_changed',
    status: 'queued',
    payload: { appointment_id: 'appt-1', status: 'confirmed', starts_at: APPOINTMENT.starts_at },
    ...extra,
  };
}

test('process-emails: rejects calls without the webhook secret', async () => {
  const client = createMockClient([queuedRow('a')]);
  const res = await handler(request(null), { serviceClient: client, webhookSecret: SECRET, sendMail: async () => ({ id: 'x' }) });
  assert.equal(res.status, 401);
  assert.equal(client.outbox[0].status, 'queued', 'nothing processed');
});

test('process-emails: sends a queued email with names from the appointment, then marks it sent', async () => {
  const client = createMockClient([queuedRow('a')], { 'appt-1': APPOINTMENT });
  const sent = [];
  const res = await handler(request(), {
    serviceClient: client,
    webhookSecret: SECRET,
    now: NOW,
    sendMail: async (msg) => { sent.push(msg); return { id: 'm1' }; },
  });
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.equal(body.processedCount, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'juan@example.com');
  assert.match(sent[0].subject, /Appointment Confirmed: Teeth Cleaning/);
  assert.match(sent[0].text, /^Hi Juan Dela Cruz,/);
  assert.match(sent[0].text, /Dentist: Dr\. Santos/);
  assert.match(sent[0].html, /Teeth Cleaning/);
  assert.equal(sent[0].attachments[0].filename, 'invite.ics', 'confirmed visits get a calendar invite');

  const row = client.outbox[0];
  assert.equal(row.status, 'sent');
  assert.ok(row.sent_at, 'sent_at is set');
  assert.equal(row.last_error, null);
  assert.equal(row.attempts, 1);
});

test('process-emails: a send error marks the row failed with last_error', async () => {
  const client = createMockClient([queuedRow('a')], { 'appt-1': APPOINTMENT });
  await handler(request(), {
    serviceClient: client,
    webhookSecret: SECRET,
    now: NOW,
    sendMail: async () => { throw new Error('535 Username and Password not accepted'); },
  });
  assert.equal(client.outbox[0].status, 'failed');
  assert.match(client.outbox[0].last_error, /535 Username and Password not accepted/);
});

test('process-emails: handles at most 5 rows per run and only due, queued rows', async () => {
  const rows = [
    ...Array.from({ length: 7 }, (_, i) => queuedRow(`q${i}`)),
    queuedRow('future', { scheduled_for: '2026-11-25T11:00:00.000Z' }),
    queuedRow('done', { status: 'sent' }),
  ];
  const client = createMockClient(rows, { 'appt-1': APPOINTMENT });
  const res = await handler(request(), {
    serviceClient: client, webhookSecret: SECRET, now: NOW, sendMail: async () => ({ id: 'm' }),
  });
  const body = await res.json();

  assert.equal(body.processedCount, 5);
  assert.equal(client.outbox.filter((r) => r.status === 'sent').length, 6, '5 new + the one already sent');
  assert.equal(client.outbox.find((r) => r.id === 'future').status, 'queued', 'not due yet');
});

test('process-emails: skips rows without a usable email instead of failing them', async () => {
  const client = createMockClient([queuedRow('a', { recipient_email: 'not-an-email' })]);
  const sent = [];
  await handler(request(), {
    serviceClient: client, webhookSecret: SECRET, now: NOW, sendMail: async (m) => { sent.push(m); return { id: 'x' }; },
  });
  assert.equal(sent.length, 0);
  assert.equal(client.outbox[0].status, 'skipped');
});

test('process-emails: an empty queue returns before connecting to Gmail', async () => {
  const client = createMockClient([]);
  // No sendMail and no Gmail secrets: connecting would throw, so success means it never tried.
  const res = await handler(request(), { serviceClient: client, webhookSecret: SECRET, now: NOW });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, processedCount: 0, processed: [] });
});

test('process-emails: payload values win over appointment values; fallbacks fill the gaps', () => {
  const merged = buildEmailPayload(
    { status: 'cancelled', starts_at: '2026-11-20T01:00:00.000Z' },
    { ...APPOINTMENT, patient: null, walk_in_name: 'Walk-in Ana' }
  );
  assert.equal(merged.status, 'cancelled', 'status at the time of the change');
  assert.equal(merged.starts_at, '2026-11-20T01:00:00.000Z');
  assert.equal(merged.patient_name, 'Walk-in Ana');
  assert.equal(merged.service_name, 'Teeth Cleaning');

  const bare = buildEmailPayload({}, null);
  assert.equal(bare.patient_name, 'Valued Patient');
  assert.equal(bare.service_name, 'Dental Visit');
});
