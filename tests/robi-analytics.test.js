// Robi as the admin's analytics partner (robi-analytics.js), and Robi as the
// front desk for an admin who is viewing the public website.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  analyticsDigest,
  analyticsIntent,
  analyticsReply,
  analyzeClinic,
} from '../frontend/assets/js/components/robi-analytics.js';
import { computeRevenueSummary } from '../frontend/assets/js/pages/admin-analytics.js';
import {
  buildStaffPageContext,
  patientScopeRefusal,
  staffWorkOnDashboard,
  tryInstantPatientReply,
} from '../frontend/assets/js/components/robi-instant.js';
import { ROUTES } from '../frontend/assets/js/core/routes.js';
import { MAX_PAGE_CONTEXT_CHARS } from '../supabase/functions/robi/suggestions.ts';

// Friday 20 November 2026, 10 AM Manila. November so far = Nov 1–20 (17 clinic days of 25).
const NOW = new Date('2026-11-20T10:00:00+08:00');

const appt = (id, patient, dentist, service, iso, hour, status, extra = {}) => ({
  id,
  patient,
  name: patient ? `Name ${patient}` : 'Lito',
  dentist_id: dentist === 'Dr. Amor' ? 'd1' : 'd2',
  dentist,
  service,
  date: iso,
  starts_at: `${iso}T${String(hour).padStart(2, '0')}:00:00+08:00`,
  created_at: extra.created_at || `${iso}T00:00:00+08:00`,
  status,
  type: extra.type || 'online',
  duration: 30,
});

function clinicStore() {
  return {
    loadedAt: new Date(),
    stats: null,
    today: [],
    services: [
      { name: 'Cleaning', price: 800 },
      { name: 'Braces', price: 3000 },
    ],
    dentists: [
      { id: 'd1', full_name: 'Dr. Amor' },
      { id: 'd2', full_name: 'Dr. Bautista' },
    ],
    appts: [
      appt('a1', 'p1', 'Dr. Amor', 'Cleaning', '2026-11-03', 9, 'completed', { created_at: '2026-10-30T08:00:00+08:00' }),
      appt('a2', 'p2', 'Dr. Amor', 'Braces', '2026-11-05', 10, 'no_show', { created_at: '2026-11-01T08:00:00+08:00' }),
      appt('a3', 'p1', 'Dr. Bautista', 'Cleaning', '2026-11-10', 9, 'completed'),
      appt('a4', null, 'Dr. Bautista', 'Cleaning', '2026-11-12', 14, 'completed', { type: 'walk-in' }),
      appt('a5', 'p3', 'Dr. Amor', 'Braces', '2026-11-25', 10, 'pending', { created_at: '2026-11-15T08:00:00+08:00' }),
      appt('a6', 'p2', 'Dr. Amor', 'Cleaning', '2026-10-06', 9, 'completed'),
      appt('a7', 'p2', 'Dr. Bautista', 'Cleaning', '2026-10-08', 11, 'cancelled'),
      appt('a8', 'p4', 'Dr. Amor', 'Cleaning', '2026-04-10', 9, 'completed'),
      appt('a9', 'p1', 'Dr. Amor', 'Cleaning', '2026-11-18', 9, 'confirmed'),
    ],
    bills: [
      { id: 'b1', patientName: 'Ana One', total_amount: 800, amount_paid: 800, balance: 0, status: 'paid', created_at: '2026-11-03T10:00:00+08:00' },
      { id: 'b2', patientName: 'Ben Two', total_amount: 3000, amount_paid: 1000, balance: 2000, status: 'partial', created_at: '2026-08-01T10:00:00+08:00' },
      { id: 'b3', patientName: 'Ben Two', total_amount: 800, amount_paid: 0, balance: 800, status: 'unpaid', created_at: '2026-11-10T10:00:00+08:00' },
      { id: 'b4', patientName: 'Ana One', total_amount: 800, amount_paid: 800, balance: 0, status: 'paid', created_at: '2026-10-06T10:00:00+08:00' },
      { id: 'b5', patientName: 'Ana One', total_amount: 5000, amount_paid: 5000, balance: 0, status: 'cancelled', created_at: '2026-11-11T10:00:00+08:00' },
    ],
    payments: [
      { id: 'pay1', billing_id: 'b1', amount: 800, payment_method: 'gcash', created_at: '2026-11-03T11:00:00+08:00' },
      { id: 'pay2', billing_id: 'b2', amount: 1000, payment_method: 'cash', created_at: '2026-08-01T11:00:00+08:00' },
      { id: 'pay3', billing_id: 'b4', amount: 800, payment_method: 'cash', created_at: '2026-10-06T11:00:00+08:00' },
      // A payment on a cancelled bill is never counted.
      { id: 'pay4', billing_id: 'b5', amount: 5000, payment_method: 'cash', created_at: '2026-11-11T11:00:00+08:00' },
    ],
    patients: [
      { id: 'p1', name: 'Ana One', email: 'p1@x.com', age: 30, created_at: '2026-03-01T00:00:00+08:00' },
      { id: 'p2', name: 'Ben Two', email: 'p2@x.com', age: 45, created_at: '2026-07-01T00:00:00+08:00' },
      { id: 'p3', name: 'Cy Three', email: 'p3@x.com', age: 12, created_at: '2026-11-02T00:00:00+08:00' },
      { id: 'p4', name: 'Di Four', email: 'p4@x.com', age: 60, created_at: '2026-02-01T00:00:00+08:00' },
      { id: 'p5', name: 'Ed Five', email: 'p5@x.com', age: null, created_at: '2026-11-15T00:00:00+08:00' },
    ],
    stock: [
      { id: 's1', name: 'Gloves', qty: 2, min: 10, unit: 'boxes', expiry_date: '' },
      { id: 's2', name: 'Lidocaine', qty: 0, min: 5, unit: 'vials', expiry_date: '' },
      { id: 's3', name: 'Masks', qty: 50, min: 10, unit: 'boxes', expiry_date: '2026-12-01' },
      { id: 's4', name: 'Old Paste', qty: 5, min: 1, unit: 'tubes', expiry_date: '2026-11-01' },
    ],
    inquiries: [
      { id: 'q1', name: 'Ana', email: 'p1@x.com', status: 'replied', date: '2026-11-02T09:00:00+08:00' },
      { id: 'q2', name: 'Zed', email: 'z@x.com', status: 'new', date: '2026-11-14T09:00:00+08:00' },
    ],
  };
}

const ask = (q, opts = {}) => analyticsReply(q, clinicStore(), { now: NOW, ...opts });

test('analytics: the report matches the dashboard’s own formulas', () => {
  const store = clinicStore();
  const r = analyzeClinic(store, { now: NOW });
  const dashboard = computeRevenueSummary({ ...store, unit: 'month', nowDate: NOW });

  // Revenue: the Revenue view's 12-month figures, exactly.
  assert.equal(r.revenue.year.billed, dashboard.grossBilled);
  assert.equal(r.revenue.year.collected, dashboard.collectedRevenue);
  assert.equal(r.revenue.year.rate, dashboard.collectionRate);
  assert.equal(r.revenue.year.billed, 5400);
  assert.equal(r.revenue.year.collected, 2600); // the payment on the cancelled bill is left out
  assert.equal(r.revenue.year.rate, 48);
  // Like for like: Nov 1–20 against Oct 1–20.
  assert.equal(r.revenue.mtd, 800);
  assert.equal(r.revenue.lastSame, 800);
  // Owed, by age: ₱2,000 over 90 days, ₱800 under 30.
  assert.equal(r.revenue.open.balance, 2800);
  assert.equal(r.revenue.open.over60.amount, 2000);
  assert.equal(r.revenue.open.debtors[0].name, 'Ben Two');
  // Run-rate: ₱800 over 17 clinic days, 25 in November.
  assert.equal(r.revenue.projection.daysGone, 17);
  assert.equal(r.revenue.projection.daysAll, 25);
  assert.equal(r.revenue.projection.projected, 1176);

  // Appointments: the status mix and its rates.
  assert.deepEqual(r.appointments.status, { completed: 5, confirmed: 1, pending: 1, cancelled: 1, no_show: 1 });
  assert.equal(r.appointments.noShowRate, 17); // 1 ÷ (5 + 1)
  assert.equal(r.appointments.cancelRate, 11); // 1 ÷ 9
  assert.equal(r.appointments.mtd, 5);
  assert.equal(r.appointments.lastSame, 1);
  assert.equal(r.appointments.stalePending, 1);
  assert.equal(r.appointments.unclosed, 1); // the past visit still marked confirmed

  // Patients: returning, lapsed (6+ months, nothing booked), never booked.
  assert.equal(r.patients.newMtd, 2);
  assert.equal(r.patients.returningRate, 33);
  assert.equal(r.patients.lapsed, 1);
  assert.equal(r.patients.neverBooked, 1);

  // Dentists and services: visits (cancelled left out) × list price, as on the Revenue view.
  assert.equal(r.dentists[0].name, 'Dr. Amor');
  assert.equal(r.dentists[0].revenue, 9200);
  assert.equal(r.dentists[0].share, 75);
  assert.equal(r.dentists[0].revenue, dashboard.topDentists[0].revenue);
  assert.equal(r.services[0].name, 'Braces');
  assert.equal(r.services[0].revenueShare, 56);

  // Stock: the Stock view's rules.
  assert.equal(r.stock.lowOrOut, 2);
  assert.deepEqual(r.stock.out, ['Lidocaine']);
  assert.deepEqual(r.stock.expired, ['Old Paste']);
  assert.equal(r.stock.expiring.length, 1);

  // Inquiries: reply rate, and senders who became patients.
  assert.equal(r.inquiries.unread, 1);
  assert.equal(r.inquiries.oldestUnreadDays, 6);
  assert.equal(r.inquiries.conversionRate, 50);

  // What stands out comes first, and every next step is grounded in a number.
  assert.equal(r.findings[0].tone, 'watch');
  assert.match(r.recommendations[0].text, /older than 60 days \(₱2,000\).*Ben Two/);
});

test('analytics: questions are routed to the right analysis', () => {
  const cases = [
    ['Business review', { kind: 'review' }],
    ['How is the clinic doing?', { kind: 'review' }],
    ['Analyze revenue', { kind: 'area', area: 'revenue' }],
    ['Which dentist is the busiest?', { kind: 'area', area: 'dentists' }],
    ['What is collection rate?', { kind: 'metric', metric: 'collectionRate' }],
    ['What does the vs prior mean?', { kind: 'metric', metric: 'vsPrior' }],
    ['How is the no-show rate calculated?', { kind: 'metric', metric: 'noShowRate' }],
    ['Forecast this month', { kind: 'forecast', area: '' }],
    ['Compare this month vs last month', { kind: 'compare', area: '' }],
    ['Why did revenue drop?', { kind: 'drivers', area: 'revenue' }],
    ['How can we reduce no-shows?', { kind: 'recommend', area: 'appointments' }],
    ['Explain the dashboard', { kind: 'explain-view', view: '' }],
    ['How much did we collect last month?', { kind: 'fact', fact: 'collected' }],
    ['Who owes us the most?', { kind: 'fact', fact: 'owed' }],
  ];
  for (const [q, want] of cases) assert.deepEqual(analyticsIntent(q), want, q);
  // "This page" is the dashboard view on screen.
  assert.deepEqual(analyticsIntent('Explain this page', { view: 'revenue' }), { kind: 'explain-view', view: 'revenue' });
  assert.deepEqual(analyticsIntent('Give me insights', { view: 'stock' }), { kind: 'area', area: 'stock', view: 'stock' });

  // Changes, playbooks, greetings and today's lists are not analysis questions.
  for (const q of [
    'Morning Front-Desk Briefing',
    'Stock & Expiry Sweep',
    'Confirm all pending',
    'Add 10 boxes of gloves',
    'Restock gloves by 20',
    'Hi Robi',
    'What is on today’s schedule?',
    'How many appointments today?',
  ]) {
    assert.equal(analyticsIntent(q), null, q);
  }
});

test('analytics: answers lead with the number, show the method, and end with a next step', () => {
  const review = ask('Business review');
  assert.match(review.text, /^\*\*Business review, November 2026\*\*/);
  assert.match(review.text, /Collection rate \*\*48%\*\*/);
  assert.match(review.text, /What I’d do next\*\*\n1\. Follow up/);
  assert.ok(review.suggestions.length >= 2);

  const rate = ask('What is collection rate?');
  assert.match(rate.text, /^\*\*Collection rate: 48%\*\* \(the last 12 months/);
  assert.match(rate.text, /How it’s worked out:\*\* collected revenue ÷ gross billed sales × 100 = ₱2,600 ÷ ₱5,400/);
  assert.match(rate.text, /Below the usual 90% goal/);

  const forecast = ask('Forecast this month');
  assert.match(forecast.text, /about ₱1,176 collected by the end of November/);
  assert.match(forecast.text, /17 of 25 clinic days/);
  assert.match(forecast.text, /Method: run-rate/);

  const compare = ask('Compare this month vs last month');
  assert.match(compare.text, /November so far vs the same days of October\*\* \(Nov 1–20 vs Oct 1–20; like for like\)/);
  assert.match(compare.text, /Visits \(not cancelled\): 5 vs 1 \(\+400%\)/);

  const fact = ask('How much did we collect last month?');
  assert.equal(fact.text, '**₱800** collected in October from 1 payment, up from none for September.');

  const revenue = ask('Analyze revenue', { view: 'analytics' });
  assert.equal(revenue.nav, 'revenue');
  assert.match(revenue.text, /over 90 days ₱2,000/);
  // Already on that view: no button to open it.
  assert.equal(ask('Analyze revenue', { view: 'revenue' }).nav, '');

  const tour = ask('Explain the dashboard');
  for (const view of ['Today', 'Appointments', 'Patients', 'Inquiries', 'Revenue', 'Bills', 'Stock', 'Analytics']) {
    assert.match(tour.text, new RegExp(`\\*\\*${view}:\\*\\*`), view);
  }

  // Said out loud: speaks the actual explanation (headline + key numbers), never "The rest is in the chat."
  assert.match(review.speech, /^Business review, November 2026/);
  assert.match(review.speech, /800 pesos/);
  assert.doesNotMatch(review.speech, /The rest is in the chat/i);
  assert.equal(fact.speech, null);
  // Nothing to analyse before the dashboard's data has loaded.
  assert.equal(analyticsReply('Business review', null), null);
});

test('analytics: "What factors contribute to appointment cancellations" gives real diagnostic factors + spoken explanation', () => {
  const res = ask('What factors contribute to appointment cancellations');
  assert.equal(res.kind, 'drivers');
  assert.match(res.text, /\*\*Direct Answer:\*\*/);
  assert.match(res.text, /1 bookings were cancelled|1 booking/i);
  assert.match(res.text, /Schedule timing:\*\* Most cancellations fall on \*\*Thursday\*\*/);
  assert.match(res.text, /Service mix:\*\* \*\*Cleaning\*\*/);
  assert.match(res.text, /Data reliability:/);
  assert.ok(Array.isArray(res.visuals) && res.visuals[0]?.type === 'bar');
  // Spoken version explains the factors out loud without deflecting to chat
  assert.ok(res.speech && res.speech.includes('Thursday'));
  assert.doesNotMatch(res.speech, /The rest is in the chat/i);
});

test('analytics: supports appointment forecast, supply depletion forecast, non-returning patients, and chart visuals', () => {
  const store = clinicStore();
  store.inventoryLogs = [
    { id: 'l1', item_id: 's1', action: 'stock_out', change_amount: -18, created_at: '2026-11-10T09:00:00+08:00' },
  ];

  // Appointment volume forecast + forecast visual
  const apptForecast = analyticsReply('Predict our appointment volume for next month', store, { now: NOW });
  assert.equal(apptForecast.kind, 'forecast');
  assert.match(apptForecast.text, /Appointment volume forecast:/);
  assert.match(apptForecast.text, /December/);
  assert.ok(Array.isArray(apptForecast.visuals) && apptForecast.visuals[0]?.type === 'forecast');

  // Supply depletion forecast using inventoryLogs burn rate + bar visual
  const stockForecast = analyticsReply('Which supplies are likely to run out soon?', store, { now: NOW });
  assert.equal(stockForecast.kind, 'forecast');
  assert.match(stockForecast.text, /Supply depletion outlook:/);
  assert.match(stockForecast.text, /Lidocaine.*out of stock/i);
  assert.match(stockForecast.text, /Gloves.*~10 days/);
  assert.ok(Array.isArray(stockForecast.visuals) && stockForecast.visuals[0]?.type === 'bar');

  // Non-returning patients fact
  const nonRet = analyticsReply('How many patients have not returned for another appointment?', store, { now: NOW });
  assert.equal(nonRet.kind, 'fact');
  assert.match(nonRet.text, /2 treated patients.*have not returned/i);

  // Business review includes KPI + line visuals
  const review = analyticsReply('Business review', store, { now: NOW });
  assert.ok(review.visuals.some((v) => v.type === 'kpi'));
  assert.ok(review.visuals.some((v) => v.type === 'line'));
});

test('analytics: the digest gives the AI the whole analysis, within what the server keeps', () => {
  const digest = analyticsDigest(analyzeClinic(clinicStore(), { now: NOW }));
  assert.match(digest, /^Clinic analytics/);
  for (const part of ['Revenue:', 'Appointments:', 'Patients:', 'Dentists', 'Services', 'Stock:', 'Inquiries:', 'Findings:', 'Definitions:']) {
    assert.ok(digest.includes(part), part);
  }
  assert.ok(digest.length <= 3400);

  const store = clinicStore();
  // An analysis question: the digest leads, so a size limit never cuts it.
  const first = buildStaffPageContext(store, 'S'.repeat(9000), { analysis: digest, analysisFirst: true });
  assert.ok(first.startsWith('Clinic analytics'));
  assert.ok(first.length <= MAX_PAGE_CONTEXT_CHARS);
  // Anything else: the screen first, the digest after.
  const later = buildStaffPageContext(store, 'Screen: Stock view', { analysis: digest });
  assert.ok(later.startsWith('Screen: Stock view'));
  assert.ok(later.includes('Clinic analytics'));
});

test('front desk for an admin on the website: staff work is pointed to the dashboard', () => {
  const staff = tryInstantPatientReply('Morning briefing', null, { role: 'admin' });
  assert.match(staff.reply, /staff work, so it's done on the dashboard/);
  assert.deepEqual(staff.richCards, [{ type: 'cta', label: 'Open the dashboard', href: ROUTES.admin }]);
  assert.deepEqual(patientScopeRefusal('Show me revenue', { role: 'admin' }), staffWorkOnDashboard());
  // A staff account has no patient bills of its own.
  assert.match(staffWorkOnDashboard({ personal: true }).reply, /no patient visits or bills of its own/);
  // Visitors still get the staff log-in.
  assert.match(patientScopeRefusal('Show me revenue', { role: 'guest' }).reply, /log in with your staff account/);
  // Hello is the front desk's own.
  assert.match(tryInstantPatientReply('Hi Robi', null, { role: 'admin' }).reply, /DentaCare's virtual front desk/);
});

test('front desk for an admin on the website: wired as a visitor, never loading clinic records', () => {
  const robi = fs.readFileSync('frontend/assets/js/components/robi.js', 'utf8');
  // Staff mode only on the staff pages; the website gets the front desk.
  assert.match(robi, /const nextFrontDesk = nextRole === 'admin' && !isStaffPage\(currentPageKey\(\), location\.pathname\);/);
  assert.match(robi, /mode = role === 'admin' && !frontDesk \? createStaffMode\(ui\) : createPatientMode\(ui\);/);
  // The server is asked as a visitor (public tools only) and answers as one.
  assert.match(robi, /const serverRole = \(\) => \(frontDesk \? 'guest' : role\);/);
  assert.match(robi, /roleHint: serverRole\(\),\s*asGuest: frontDesk,/);
  assert.match(robi, /res\.data\.role !== serverRole\(\)/);
  // The dashboard copilot and the website's front desk never share a conversation.
  assert.match(robi, /const sameRole = carry\.role === role && Boolean\(carry\.frontDesk\) === frontDesk;/);

  const client = fs.readFileSync('frontend/assets/js/components/robi-client.js', 'utf8');
  assert.match(client, /const session = asGuest \? null : await getSession\(\)/);

  // Nothing on the website loads the dashboard's data.
  assert.ok(!fs.existsSync('frontend/assets/js/core/admin-data.js'));
  const staff = fs.readFileSync('frontend/assets/js/components/robi-staff.js', 'utf8');
  assert.doesNotMatch(staff, /from\('(appointments|billing|payments|inventory|profiles)'\)\.select/);
});
