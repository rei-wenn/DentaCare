import test from 'node:test';
import assert from 'node:assert/strict';

import { handler } from '../../supabase/functions/appointment-reminders/index.ts';

function createReminderMockDb(appointments = []) {
  const outboxInserts = [];
  const stampedIds = [];

  return {
    outboxInserts,
    stampedIds,
    from(table) {
      if (table === 'appointments') {
        let mode = 'select';
        let updatePatch = null;
        let filters = [];

        const builder = {
          select() {
            return builder;
          },
          update(patch) {
            mode = 'update';
            updatePatch = patch;
            return builder;
          },
          eq(col, val) {
            filters.push((r) => r[col] === val);
            return builder;
          },
          is(col, val) {
            filters.push((r) => r[col] === val);
            return builder;
          },
          gte(col, val) {
            filters.push((r) => String(r[col]) >= String(val));
            return builder;
          },
          lte(col, val) {
            filters.push((r) => String(r[col]) <= String(val));
            return builder;
          },
          then(resolve, reject) {
            if (mode === 'update') {
              appointments
                .filter((r) => filters.every((fn) => fn(r)))
                .forEach((r) => {
                  Object.assign(r, updatePatch);
                  stampedIds.push(r.id);
                });
              return Promise.resolve({ data: null, error: null }).then(resolve, reject);
            }
            const data = appointments.filter((r) => filters.every((fn) => fn(r)));
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          },
        };
        return builder;
      }

      if (table === 'email_outbox') {
        return {
          async insert(row) {
            outboxInserts.push(row);
            return { data: row, error: null };
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };
}

test('appointment-reminders: requires webhook secret (rejects Bearer/unauthenticated calls with 401)', async () => {
  const res = await handler(
    new Request('https://fn.local/appointment-reminders', {
      method: 'POST',
      headers: { Authorization: 'Bearer some-admin-jwt' },
    }),
    { webhookSecret: 'cron-secret-xyz' }
  );
  assert.equal(res.status, 401);
});

test('appointment-reminders: queues 24h reminders and respects notification opt-outs', async () => {
  const now = new Date('2026-11-22T01:00:00Z'); // 9:00 AM Manila
  const mockDb = createReminderMockDb([
    {
      id: 'appt-in-window',
      status: 'confirmed',
      reminder_sent_at: null,
      starts_at: '2026-11-23T01:00:00Z', // exactly +24h
      ends_at: '2026-11-23T01:30:00Z',
      type: 'scheduled',
      notes: 'Front tooth check',
      patient: {
        id: 'p1',
        full_name: 'Ana Cruz',
        email: 'ana@example.com',
        email_notifications: true,
        reminder_notifications: true,
      },
      dentist: { full_name: 'Dr. Santos' },
      service: { name: 'Check-up', duration_minutes: 30 },
    },
    {
      id: 'appt-opted-out',
      status: 'confirmed',
      reminder_sent_at: null,
      starts_at: '2026-11-23T01:15:00Z',
      type: 'scheduled',
      patient: {
        id: 'p2',
        full_name: 'Ben OptOut',
        email: 'ben@example.com',
        email_notifications: true,
        reminder_notifications: false,
      },
      dentist: { full_name: 'Dr. Reyes' },
      service: { name: 'Cleaning', duration_minutes: 30 },
    },
    {
      id: 'appt-already-reminded',
      status: 'confirmed',
      reminder_sent_at: '2026-11-22T00:00:00Z',
      starts_at: '2026-11-23T01:00:00Z',
      type: 'scheduled',
      patient: { full_name: 'Cara Done', email: 'cara@example.com', email_notifications: true, reminder_notifications: true },
      dentist: { full_name: 'Dr. Cruz' },
      service: { name: 'Cleaning', duration_minutes: 30 },
    },
  ]);

  const res = await handler(
    new Request('https://fn.local/appointment-reminders', {
      method: 'POST',
      headers: { 'x-webhook-secret': 'cron-secret-xyz' },
    }),
    { webhookSecret: 'cron-secret-xyz', serviceClient: mockDb, now }
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.scanned, 2);
  assert.equal(body.queued, 1);
  assert.equal(body.skipped, 1);
  assert.equal(mockDb.outboxInserts.length, 1);
  assert.equal(mockDb.outboxInserts[0].template_key, 'appt_reminder_24h');
  assert.equal(mockDb.outboxInserts[0].recipient_email, 'ana@example.com');
  assert.deepEqual(mockDb.stampedIds, ['appt-in-window']);
});
