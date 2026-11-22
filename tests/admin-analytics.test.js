import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimeBuckets,
  computeDeltaPercent,
  computeAnalyticsSeries,
  computeRevenueSummary,
  buildAnalyticsCsv,
  buildRevenueCsv,
} from '../frontend/assets/js/pages/admin-analytics.js';

const NOW = new Date('2026-11-22T10:00:00+08:00');

test('buildTimeBuckets builds expected bucket counts across day, week, month, and year', () => {
  assert.equal(buildTimeBuckets('day', NOW).length, 14);
  assert.equal(buildTimeBuckets('week', NOW).length, 12);
  assert.equal(buildTimeBuckets('month', NOW).length, 12);
  assert.equal(buildTimeBuckets('year', NOW).length, 5);
});

test('computeDeltaPercent handles up, down, flat, and zero prior cases safely', () => {
  assert.deepEqual(computeDeltaPercent(150, 100), { pct: 50, direction: 'up', label: '+50% vs prior' });
  assert.deepEqual(computeDeltaPercent(60, 100), { pct: -40, direction: 'down', label: '-40% vs prior' });
  assert.deepEqual(computeDeltaPercent(100, 100), { pct: 0, direction: 'flat', label: '0% vs prior' });
  assert.deepEqual(computeDeltaPercent(500, 0), { pct: 100, direction: 'up', label: 'New' });
  assert.deepEqual(computeDeltaPercent(0, 0), { pct: 0, direction: 'none', label: 'No prior data' });
});

test('computeAnalyticsSeries excludes cancelled records and prefers real payments over billing fallback', () => {
  const appts = [
    { id: 'a1', patient: 'p1', date: '2026-11-20', status: 'completed', service: 'Cleaning' },
    { id: 'a2', patient: 'p2', date: '2026-11-21', status: 'confirmed', service: 'Filling' },
    { id: 'a3', patient: 'p3', date: '2026-11-22', status: 'cancelled', service: 'Whitening' },
  ];
  const bills = [
    { id: 'b1', status: 'paid', total_amount: 1000, amount_paid: 1000, balance: 0, created_at: '2026-11-20T09:00:00+08:00' },
    { id: 'b2', status: 'partial', total_amount: 2000, amount_paid: 500, balance: 1500, created_at: '2026-11-21T11:00:00+08:00' },
    { id: 'b3', status: 'cancelled', total_amount: 5000, amount_paid: 0, balance: 0, created_at: '2026-11-22T12:00:00+08:00' },
  ];
  const payments = [
    { id: 'pay1', billing_id: 'b1', amount: 1000, payment_method: 'gcash', created_at: '2026-11-20T10:00:00+08:00' },
    { id: 'pay2', billing_id: 'b2', amount: 500, payment_method: 'cash', created_at: '2026-11-21T12:00:00+08:00' },
    // Orphan/cancelled bill payment should be ignored
    { id: 'pay3', billing_id: 'b3', amount: 9999, payment_method: 'cash', created_at: '2026-11-22T12:00:00+08:00' },
  ];

  const series = computeAnalyticsSeries({ appts, bills, payments, unit: 'month', nowDate: NOW });
  assert.equal(series.totals.appointments, 2);
  assert.equal(series.totals.uniquePatients, 2);
  assert.equal(series.totals.billedSales, 3000);
  assert.equal(series.totals.collectedRevenue, 1500);
  assert.equal(series.totals.avgTicket, 750);
  assert.equal(series.rows.length, 12);

  const empty = computeAnalyticsSeries({ appts: [], bills: [], payments: [], unit: 'month', nowDate: NOW });
  assert.equal(empty.totals.appointments, 0);
  assert.equal(empty.totals.collectedRevenue, 0);
});

test('computeRevenueSummary calculates balances, collection rate, methods, services, and transactions', () => {
  const bills = [
    {
      id: 'b1',
      patientName: 'Ana Reyes',
      description: 'Tooth Extraction',
      status: 'paid',
      total_amount: 1500,
      amount_paid: 1500,
      balance: 0,
      created_at: '2026-11-20T09:00:00+08:00',
    },
    {
      id: 'b2',
      patientName: 'Ben Cruz',
      description: 'Root Canal',
      status: 'partial',
      total_amount: 3500,
      amount_paid: 1000,
      balance: 2500,
      created_at: '2026-11-21T14:00:00+08:00',
    },
  ];
  const payments = [
    { id: 'p1', billing_id: 'b1', amount: 1500, payment_method: 'gcash', created_at: '2026-11-20T09:30:00+08:00' },
    { id: 'p2', billing_id: 'b2', amount: 1000, payment_method: 'cash', created_at: '2026-11-21T14:30:00+08:00' },
  ];
  const appts = [
    { date: '2026-11-20', status: 'completed', service: 'Tooth Extraction', dentist: 'Dr. Santos' },
    { date: '2026-11-21', status: 'completed', service: 'Root Canal', dentist: 'Dr. Reyes' },
  ];
  const services = [
    { name: 'Tooth Extraction', price: 1500 },
    { name: 'Root Canal', price: 3500 },
  ];

  const summary = computeRevenueSummary({ bills, payments, appts, services, unit: 'month', nowDate: NOW });
  assert.equal(summary.grossBilled, 5000);
  assert.equal(summary.collectedRevenue, 2500);
  assert.equal(summary.outstandingBalance, 2500);
  assert.equal(summary.collectionRate, 50);
  assert.equal(summary.avgBillValue, 2500);
  assert.equal(summary.counts.paid, 1);
  assert.equal(summary.counts.partial, 1);
  assert.equal(summary.paymentMethods[0].method, 'GCash');
  assert.equal(summary.paymentMethods[0].share, 60);
  assert.equal(summary.topServices[0].name, 'Root Canal');
  assert.equal(summary.topDentists[0].name, 'Dr. Reyes');
  assert.equal(summary.transactions.length, 2);
});

test('CSV builders escape commas, quotes, and formula injection prefixes', () => {
  const analyticsCsv = buildAnalyticsCsv([
    { period: 'Nov', patients: 4, appointments: 6, billed_php: 5000, revenue_php: 4200 },
  ]);
  assert.match(analyticsCsv, /Period,Unique Patients,Appointments,Billed Sales \(PHP\),Collected Revenue \(PHP\)/);
  assert.match(analyticsCsv, /Nov,4,6,5000,4200/);

  const revenueCsv = buildRevenueCsv([
    {
      date: '2026-11-21',
      patientName: 'Cruz, Ana',
      description: '=SUM(A1)',
      method: 'GCash',
      total: 1500,
      paid: 1500,
      balance: 0,
      status: 'paid',
    },
  ]);
  assert.match(revenueCsv, /"Cruz, Ana"/);
  assert.match(revenueCsv, /'=SUM\(A1\)/);
});
