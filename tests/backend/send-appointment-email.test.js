import test from 'node:test';
import assert from 'node:assert/strict';

import { generateAppointmentIcs } from '../../supabase/functions/send-appointment-email/ics.ts';
import {
  formatManilaDateTime,
  renderEmailTemplate,
} from '../../supabase/functions/send-appointment-email/templates.ts';
import { handler } from '../../supabase/functions/send-appointment-email/index.ts';

function createMockOutboxClient(initialRows = []) {
  const outbox = initialRows.map((r) => ({ ...r }));
  const events = [];

  return {
    outbox,
    events,
    from(table) {
      if (table === 'appointment_events') {
        return {
          async insert(payload) {
            events.push(payload);
            return { data: payload, error: null };
          },
        };
      }

      if (table === 'email_outbox') {
        let state = { op: 'select', patch: null, filters: [], limit: 25 };
        const builder = {
          select() {
            return builder;
          },
          update(patch) {
            state.op = 'update';
            state.patch = patch;
            return builder;
          },
          eq(col, val) {
            state.filters.push((r) => r[col] === val);
            return builder;
          },
          in(col, vals) {
            state.filters.push((r) => vals.includes(r[col]));
            return builder;
          },
          lt(col, val) {
            state.filters.push((r) => Number(r[col] ?? 0) < val);
            return builder;
          },
          lte(col, val) {
            state.filters.push((r) => String(r[col] ?? '') <= String(val));
            return builder;
          },
          order() {
            return builder;
          },
          limit(n) {
            state.limit = n;
            return builder;
          },
          _run() {
            const matched = outbox.filter((r) => state.filters.every((fn) => fn(r)));
            if (state.op === 'update') {
              const updated = matched.map((r) => {
                Object.assign(r, state.patch);
                return { ...r };
              });
              return { data: updated, error: null };
            }
            return { data: matched.slice(0, state.limit).map((r) => ({ ...r })), error: null };
          },
          async maybeSingle() {
            const res = builder._run();
            return { data: res.data[0] ?? null, error: null };
          },
          then(resolve, reject) {
            return Promise.resolve(builder._run()).then(resolve, reject);
          },
        };
        return builder;
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

test('Templates: renders all 7 templates in Asia/Manila time with XSS escaping', () => {
  const formatted = formatManilaDateTime('2026-12-01T02:30:00Z'); // 10:30 AM Manila
  assert.match(formatted.timeLabel, /10:30 AM.*Asia\/Manila/);

  const keys = [
    'appt_pending',
    'appt_confirmed',
    'appt_rescheduled',
    'appt_cancelled',
    'appt_completed',
    'appt_no_show',
    'appt_reminder_24h',
  ];

  for (const key of keys) {
    const rendered = renderEmailTemplate(key, {
      patient_name: '<script>alert(1)</script> Maria',
      service_name: 'Teeth Cleaning',
      dentist_name: 'Dr. Santos',
      starts_at: '2026-12-01T02:30:00Z',
      status_reason: 'Patient requested',
    });
    assert.ok(rendered.subject.includes('Teeth Cleaning'));
    assert.doesNotMatch(rendered.html, /<script>/);
    assert.match(rendered.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; Maria/);
    assert.match(rendered.text, /10:30 AM/);
    assert.match(rendered.html, /account\/portal\.html#preferences/);
    assert.match(rendered.text, /account\/portal\.html#preferences/);
  }

  const rescheduled = renderEmailTemplate('appt_rescheduled', {
    patient_name: 'Maria',
    service_name: 'Teeth Cleaning',
    dentist_name: 'Dr. Santos',
    old_starts_at: '2026-12-01T01:00:00Z', // 9:00 AM Manila
    starts_at: '2026-12-01T03:00:00Z',     // 11:00 AM Manila
    site_url: 'https://dentacare.clinic',
  });
  assert.match(rescheduled.html, /Previous Time/);
  assert.match(rescheduled.html, /9:00 AM.*Asia\/Manila/);
  assert.match(rescheduled.html, /11:00 AM.*Asia\/Manila/);
  assert.match(rescheduled.text, /Previous Time:.*New Time:/);
  assert.match(rescheduled.html, /https:\/\/dentacare\.clinic\/account\/portal\.html#preferences/);

  assert.equal(renderEmailTemplate('appt_confirmed', {}).attachIcs, true);
  assert.equal(renderEmailTemplate('appt_confirmed', {}).icsMethod, 'REQUEST');
  assert.equal(renderEmailTemplate('appt_cancelled', {}).icsMethod, 'CANCEL');
  assert.equal(renderEmailTemplate('appt_pending', {}).attachIcs, false);
});

test('ICS: generates valid RFC 5545 calendar payload for confirmed and cancelled visits', () => {
  const ics = generateAppointmentIcs({
    appointmentId: 'appt-42',
    summary: 'Dental Check-up',
    description: 'Dr. Cruz, Room 1',
    startsAt: '2026-12-01T09:30:00+08:00',
    durationMinutes: 45,
    method: 'CANCEL',
    status: 'CANCELLED',
    now: new Date('2026-11-22T00:00:00Z'),
  });

  assert.ok(ics.includes('\r\nBEGIN:VEVENT\r\n'));
  assert.ok(ics.includes('TZID:Asia/Manila'));
  assert.ok(ics.includes('METHOD:CANCEL'));
  assert.ok(ics.includes('STATUS:CANCELLED'));
  assert.ok(ics.includes('DTSTART:20261201T013000Z'));
  assert.ok(ics.includes('DTEND:20261201T021500Z'));
  assert.ok(ics.includes('DESCRIPTION:Dr. Cruz\\, Room 1'));
});

test('send-appointment-email handler: skips walk-ins without email, delivers with .ics, and caps retries', async () => {
  const now = new Date('2026-11-22T08:00:00Z');
  const db = createMockOutboxClient([
    {
      id: 'out-1',
      appointment_id: 'appt-1',
      recipient_email: 'patient@example.com',
      recipient_name: 'Maria',
      template_key: 'appt_confirmed',
      status: 'queued',
      attempts: 0,
      scheduled_for: '2026-11-22T07:59:00Z',
      payload: {
        patient_name: 'Maria',
        service_name: 'Cleaning',
        dentist_name: 'Dr. Santos',
        starts_at: '2026-11-25T09:00:00+08:00',
        duration_minutes: 30,
      },
    },
    {
      id: 'out-walkin',
      appointment_id: 'appt-2',
      recipient_email: '',
      recipient_name: 'Walk-in Guest',
      template_key: 'appt_confirmed',
      status: 'queued',
      attempts: 0,
      scheduled_for: '2026-11-22T07:59:00Z',
      payload: { type: 'walk-in', starts_at: '2026-11-25T10:00:00+08:00' },
    },
    {
      id: 'out-delayed',
      appointment_id: 'appt-3',
      recipient_email: 'undo@example.com',
      recipient_name: 'Undo Check',
      template_key: 'appt_confirmed',
      status: 'queued',
      attempts: 0,
      scheduled_for: '2026-11-22T08:00:05Z',
      payload: { starts_at: '2026-11-25T11:00:00+08:00' },
    },
    {
      id: 'out-fail-5xx',
      appointment_id: 'appt-4',
      recipient_email: 'retry@example.com',
      recipient_name: 'Retry Patient',
      template_key: 'appt_pending',
      status: 'failed',
      attempts: 2,
      scheduled_for: '2026-11-22T07:00:00Z',
      payload: { starts_at: '2026-11-25T12:00:00+08:00' },
    },
    {
      id: 'out-capped',
      appointment_id: 'appt-5',
      recipient_email: 'capped@example.com',
      recipient_name: 'Capped Patient',
      template_key: 'appt_pending',
      status: 'failed',
      attempts: 3,
      scheduled_for: '2026-11-22T07:00:00Z',
      payload: { starts_at: '2026-11-25T13:00:00+08:00' },
    },
  ]);

  const sentRequests = [];
  const res = await handler(
    new Request('https://fn.local/send-appointment-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-secret': 'wh-secret',
      },
      body: JSON.stringify({ limit: 10 }),
    }),
    {
      webhookSecret: 'wh-secret',
      serviceClient: db,
      now,
      async sendEmail(payload) {
        sentRequests.push(payload);
        if (payload.to === 'retry@example.com') {
          const e = new Error('Provider 503 unavailable');
          e.status = 503;
          throw e;
        }
        return { id: 'msg-123' };
      },
    }
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.processedCount, 3); // out-1, out-walkin, out-fail-5xx (delayed & capped untouched)

  assert.equal(sentRequests.length, 2);
  assert.equal(sentRequests[0].to, 'patient@example.com');
  assert.equal(sentRequests[0].attachments.length, 1);

  assert.equal(db.outbox.find((r) => r.id === 'out-1').status, 'sent');
  assert.equal(db.outbox.find((r) => r.id === 'out-walkin').status, 'skipped');
  assert.equal(db.outbox.find((r) => r.id === 'out-delayed').status, 'queued');
  assert.equal(db.outbox.find((r) => r.id === 'out-fail-5xx').attempts, 3);
  assert.equal(db.outbox.find((r) => r.id === 'out-fail-5xx').status, 'failed');

  assert.equal(db.events.length, 2);
  assert.equal(db.events[0].event_type, 'email_sent');
  assert.equal(db.events[1].event_type, 'email_failed');
});

test('Templates & manual retry: renders inquiry_reply cleanly and allows admin forceImmediate retry past 3 attempts', async () => {
  const inquiryEmail = renderEmailTemplate('inquiry_reply', {
    recipient_name: 'Ana Cruz',
    replyBody: 'Hi Ana,\nWe have <10:00 AM> open on Saturday!',
    site_url: 'https://dentacare.clinic',
  });
  assert.match(inquiryEmail.subject, /Reply to Your Inquiry/);
  assert.equal(inquiryEmail.attachIcs, false);
  assert.match(inquiryEmail.html, /&lt;10:00 AM&gt;/);
  assert.doesNotMatch(inquiryEmail.html, /Scheduled date TBD/);

  const db = createMockOutboxClient([
    {
      id: 'out-exhausted',
      appointment_id: null,
      recipient_email: 'ana@example.com',
      recipient_name: 'Ana Cruz',
      template_key: 'inquiry_reply',
      status: 'failed',
      attempts: 3,
      last_error: 'Temporary outage',
      scheduled_for: '2026-11-22T07:00:00Z',
      payload: {
        recipient_name: 'Ana Cruz',
        replyBody: 'See you Saturday at 10:00 AM!',
      },
    },
  ]);

  const adminUserClient = {
    auth: {
      async getUser() {
        return { data: { user: { id: 'admin-1', email: 'admin@dentacare.ph' } }, error: null };
      },
    },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async single() {
          return {
            data: { id: 'admin-1', role: 'admin', username: 'admin', full_name: 'Staff', email: 'admin@dentacare.ph' },
            error: null,
          };
        },
      };
    },
  };

  const sent = [];
  const res = await handler(
    new Request('https://fn.local/send-appointment-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({ outboxId: 'out-exhausted', forceImmediate: true }),
    }),
    {
      userClient: adminUserClient,
      serviceClient: db,
      now: new Date('2026-11-22T08:00:00Z'),
      async sendEmail(payload) {
        sent.push(payload);
        return { id: 'msg-retry-ok' };
      },
    }
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.processedCount, 1);
  assert.equal(sent.length, 1);
  assert.equal(db.outbox[0].status, 'sent');
  assert.equal(db.outbox[0].attempts, 1);
  assert.equal(db.outbox[0].last_error, null);
});
