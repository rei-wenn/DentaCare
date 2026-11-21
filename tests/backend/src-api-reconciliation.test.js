import test from 'node:test';
import assert from 'node:assert/strict';

import { ROUTES } from '../../frontend/assets/js/core/routes.js';
import { isSupabaseConfigured, supabase } from '../../src/api/supabaseClient.js';
import { resolvePostLoginRoute } from '../../src/api/auth.js';
import { completePatientProfile, submitInquiry } from '../../src/api/account.js';
import { adjustInventory, bulkConfirmAppointments, updateInquiryStatus } from '../../src/api/admin.js';
import { createWalkInAppointment, rescheduleAppointment } from '../../src/api/appointments.js';
import { createBill, normalizeBillStatus, recordPayment } from '../../src/api/billing.js';
import { createInventoryItem, getItemAlert, setInventoryQuantity, stockIn, stockOut } from '../../src/api/inventory.js';

test('src/api/supabaseClient loads cleanly without .env using config.js fallback', () => {
  assert.equal(isSupabaseConfigured(), true);
  assert.ok(supabase);
});

test('src/api/auth resolvePostLoginRoute matches frontend ROUTES', () => {
  assert.equal(resolvePostLoginRoute(null), ROUTES.completeProfile);
  assert.equal(resolvePostLoginRoute({ role: 'patient', username: '' }), ROUTES.completeProfile);
  assert.equal(resolvePostLoginRoute({ role: 'admin', username: 'drquack' }), ROUTES.admin);
  assert.equal(resolvePostLoginRoute({ role: 'patient', username: 'juan_d' }), ROUTES.book);
});

test('src/api input validation prevents unsafe/invalid calls before network transport', async () => {
  await assert.rejects(() => completePatientProfile({ username: 'admin', fullName: 'Test' }));
  await assert.rejects(() => completePatientProfile({ username: 'maria1', fullName: 'Maria', age: -1 }));
  await assert.rejects(() => completePatientProfile({ username: 'maria1', fullName: 'Maria', age: 121 }));
  await assert.rejects(() => submitInquiry({ name: '', email: 'a@b.com', message: 'Long enough message' }));
  await assert.rejects(() => submitInquiry({ name: 'Ana', email: 'bad-email', message: 'Long enough message' }));
  await assert.rejects(() => submitInquiry({ name: 'Ana', email: 'ana@example.com', message: 'short' }));

  await assert.rejects(() => adjustInventory({ itemId: '1', delta: 0 }), /non-zero integer/);
  await assert.rejects(() => bulkConfirmAppointments([]), /non-empty array/);
  await assert.rejects(() => updateInquiryStatus('1', 'invalid_status'), /Invalid inquiry status/);

  await assert.rejects(
    () => createWalkInAppointment({ dentistId: '', serviceId: 's', startsAt: '2026-12-01T09:00:00Z', walkInName: 'A' }),
    /dentistId is required/
  );
  await assert.rejects(
    () => rescheduleAppointment({ id: 'appt-1', startsAt: 'not-a-date' }),
    /valid ISO timestamp/
  );

  assert.equal(normalizeBillStatus('Partially Paid'), 'partial');
  await assert.rejects(() => createBill({ description: 'Checkup', totalAmount: 0 }), /positive number/);
  await assert.rejects(() => recordPayment({ billingId: 'b1', amount: -50, paymentMethod: 'Cash' }), /positive number/);
  await assert.rejects(() => recordPayment({ billingId: 'b1', amount: 50, paymentMethod: 'Crypto' }), /Invalid payment method/);

  await assert.rejects(() => createInventoryItem({ itemName: '   ' }), /Item name is required/);
  await assert.rejects(() => stockIn({ itemId: 'i1', quantityAdded: 0 }), /positive number/);
  await assert.rejects(() => stockOut({ itemId: 'i1', quantityUsed: -1 }), /positive number/);
  await assert.rejects(() => setInventoryQuantity({ itemId: 'i1', quantity: -2 }), /non-negative/);
});

test('src/api/inventory getItemAlert handles expiry boundary and null items accurately', () => {
  assert.equal(getItemAlert(null, '2026-11-22'), 'out_of_stock');
  assert.equal(
    getItemAlert({ quantity: 10, min_stock_level: 5, expiry_date: '2026-11-22' }, '2026-11-22'),
    'expired'
  );
  assert.equal(
    getItemAlert({ quantity: 10, min_stock_level: 5, expiry_date: '2026-12-05' }, '2026-11-22'),
    'near_expiration'
  );
  assert.equal(
    getItemAlert({ quantity: 5, min_stock_level: 5, expiry_date: null }, '2026-11-22'),
    'low_stock'
  );
  assert.equal(
    getItemAlert({ quantity: 20, min_stock_level: 5, expiry_date: '2027-05-01' }, '2026-11-22'),
    'in_stock'
  );
});
