// Robi reads the dashboard cards on the screen: matching a question to a card,
// and reading the card out exactly as shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cardReply,
  describeCards,
  isCardReadQuestion,
  keyWords,
  matchCardQuestion,
} from '../frontend/assets/js/components/robi-card-reader.js';
import { formatScreenScan } from '../frontend/assets/js/components/robi-navigator.js';

// The cards as the reader returns them from the Revenue and Analytics views.
const PAYMENT_METHODS = {
  title: 'Payment methods',
  note: 'Share of collected total',
  summary: ['₱26.6k Collected total'],
  rows: ['Bank Transfer: ₱9,700 · 37%', 'Cash: ₱8,050 · 30%', 'Card: ₱5,600 · 21%', 'GCash: ₱3,200 · 12%'],
  more: 0,
  period: 'Showing Dec 1, 2025 to Nov 30, 2026 · Real billing & payment records.',
};
const TOP_SERVICES = {
  title: 'Top services',
  note: 'Estimated value (visits)',
  summary: [],
  rows: ['Teeth Whitening: ₱59,500 (17)', 'Root Canal Treatment: ₱47,500 (19)'],
  more: 0,
  period: '',
};
const PEAK_HOURS = {
  title: 'Peak clinic hours',
  note: 'Bookings by start time, Manila',
  summary: ['Busiest at 10 AM with 26 bookings. 116 bookings in this range.'],
  rows: ['8 AM: 0 bookings', '9 AM: 13 bookings', '10 AM: 26 bookings', '11 AM: 13 bookings', '12 PM: 17 bookings'],
  more: 0,
  period: '',
};
const PATIENTS_CHART = {
  title: 'Patients & appointments',
  note: 'Interactive volume',
  summary: ['Total Appointments: 116 visits'],
  rows: ['Oct: Appointments 10 visits', 'Nov: Appointments 50 visits'],
  more: 0,
  period: '',
};
const TREATMENTS = {
  title: 'Most common treatments',
  note: 'Top requested',
  summary: [],
  rows: ['Root Canal Treatment: 19 visits', 'Teeth Whitening: 17 visits'],
  more: 0,
  period: '',
};
const REVENUE_CARDS = [PAYMENT_METHODS, TOP_SERVICES];
const ANALYTICS_CARDS = [PATIENTS_CHART, PEAK_HOURS, TREATMENTS];

test('card reader: "what is our payment methods" reads the Payment methods card, not the bills', () => {
  const match = matchCardQuestion('What is our payment methods', REVENUE_CARDS);
  assert.equal(match?.card, PAYMENT_METHODS);
  assert.equal(match.strength, 'strong');
  const reply = cardReply(match.card, { focus: match.focus });
  assert.match(reply, /\*\*Payment methods\*\* · share of collected total/);
  assert.match(reply, /₱26\.6k Collected total/);
  for (const row of ['Bank Transfer', 'Cash', 'Card', 'GCash']) assert.match(reply, new RegExp(`\\*\\*${row}\\*\\*`));
  assert.match(reply, /₱9,700 · 37%/);
  assert.doesNotMatch(reply, /EOD|Unpaid/);
});

test('card reader: "what is the peak clinic hours" reads the busiest hour and every hour', () => {
  for (const q of ['What is the peak clinic hours', 'what are the busiest hours?', 'Robi, read the peak clinic hours chart']) {
    const match = matchCardQuestion(q, ANALYTICS_CARDS);
    assert.equal(match?.card, PEAK_HOURS, q);
    assert.equal(match.strength, 'strong', q);
  }
  const reply = cardReply(PEAK_HOURS);
  assert.match(reply, /Busiest at 10 AM with 26 bookings/);
  assert.match(reply, /\*\*10 AM\*\*: 26 bookings/);
  assert.match(reply, /\*\*8 AM\*\*: 0 bookings/);
});

test('card reader: a row the question names is answered first', () => {
  const gcash = matchCardQuestion('how much is gcash in payment methods', REVENUE_CARDS);
  assert.equal(gcash?.card, PAYMENT_METHODS);
  assert.deepEqual(gcash.focus, ['GCash: ₱3,200 · 12%']);
  const reply = cardReply(gcash.card, { focus: gcash.focus });
  assert.match(reply, /^\*\*Payment methods\*\*.*:\n• \*\*GCash\*\*: ₱3,200 · 12%/);
  assert.doesNotMatch(reply, /Bank Transfer/);

  // Only the row named, no card title: still the right card, but loosely,
  // even with an "Appointments" tile on the same view ("bookings" means appointments).
  const APPOINTMENTS_TILE = { title: 'Appointments', note: '', summary: ['116', 'New'], rows: [], more: 0, period: '' };
  const tenAm = matchCardQuestion('how many bookings at 10 AM', [APPOINTMENTS_TILE, ...ANALYTICS_CARDS]);
  assert.equal(tenAm?.card, PEAK_HOURS);
  assert.deepEqual(tenAm.focus, ['10 AM: 26 bookings']);
});

test('card reader: a table row is read with its column names, not bolded as a name', () => {
  const ledger = {
    title: 'Recent sales ledger',
    note: '',
    summary: [],
    rows: ['Date: Sun, Nov 29 · Patient: Ana Cruz · Method: Cash · Status: Paid'],
    more: 0,
    period: '',
  };
  const reply = cardReply(ledger);
  assert.match(reply, /• Date: Sun, Nov 29 · Patient: Ana Cruz · Method: Cash · Status: Paid/);
  assert.doesNotMatch(reply, /\*\*Date\*\*/);
});

test('card reader: questions that are not about a card on the screen find none', () => {
  assert.equal(matchCardQuestion('how many walk-ins today', REVENUE_CARDS), null);
  assert.equal(matchCardQuestion('morning briefing', ANALYTICS_CARDS), null);
  assert.equal(matchCardQuestion('', ANALYTICS_CARDS), null);
  assert.equal(matchCardQuestion('payment methods', []), null);
  // A period the card does not show is for the assistant, not a strong read.
  assert.notEqual(matchCardQuestion('peak clinic hours last week', ANALYTICS_CARDS)?.strength, 'strong');
});

test('card reader: asking Robi to do or judge something is not a plain read', () => {
  assert.equal(isCardReadQuestion('What is our payment methods'), true);
  assert.equal(isCardReadQuestion('what are the peak clinic hours'), true);
  assert.equal(isCardReadQuestion('open payment methods'), false);
  assert.equal(isCardReadQuestion('export the top services'), false);
  assert.equal(isCardReadQuestion('why is 10 AM the busiest?'), false);
  // With the assistant unreachable, the card is the best answer to a "why".
  assert.equal(isCardReadQuestion('why is 10 AM the busiest?', { advice: true }), true);
  assert.equal(isCardReadQuestion('restock the gloves', { advice: true }), false);
});

test('card reader: key words are normalised the way the dashboard names things', () => {
  assert.deepEqual(keyWords('What are the busiest hours?'), ['peak', 'hour']);
  assert.deepEqual(keyWords('Payment methods'), ['payment', 'method']);
  assert.deepEqual(keyWords('Patients & appointments'), ['patient', 'appointment']);
});

test('card reader: a long card says how many rows are left, and an empty one says so', () => {
  const long = { ...TOP_SERVICES, more: 3 };
  assert.match(cardReply(long), /…and 3 more on the screen\./);
  assert.match(cardReply({ title: 'Stock levels', note: '', summary: [], rows: [], more: 0 }), /empty right now/);
});

test('card reader: every card goes to the assistant, ahead of the controls and loose text', () => {
  const cards = describeCards([PAYMENT_METHODS, TOP_SERVICES]);
  assert.match(cards, /^\[Payment methods\] Share of collected total \| ₱26\.6k Collected total \| Bank Transfer: ₱9,700 · 37%/);
  assert.match(cards, /\n\[Top services\] /);
  assert.ok(describeCards([PAYMENT_METHODS, TOP_SERVICES], { maxChars: 120 }).split('\n').length === 1);

  const scan = formatScreenScan(
    {
      pageLabel: 'Staff dashboard',
      view: 'Revenue',
      path: '/admin/',
      headings: [],
      controls: 'x'.repeat(5000),
      visibleText: 'y'.repeat(5000),
      cards,
      whole: true,
    },
    { maxChars: 6000 }
  );
  assert.match(scan, /Cards on this view, every number shown/);
  assert.match(scan, /GCash: ₱3,200 · 12%/);
  assert.ok(scan.indexOf('[Payment methods]') < scan.indexOf('Controls Robi can use'));
});
