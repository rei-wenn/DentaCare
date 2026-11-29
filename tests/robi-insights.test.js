// Robi as the admin's analytics partner: insights from the cards on screen,
// and the dashboard's switches named in everyday words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyticsInsights, insightsReply, isInsightQuestion, numberIn } from '../frontend/assets/js/components/robi-insights.js';
import { parseSiteAction, toggleWant } from '../frontend/assets/js/components/robi-actions.js';

// The Analytics view as the card reader returns it (numbers from the dashboard screenshot).
const ANALYTICS = [
  { title: 'Unique patients', note: '', summary: ['3', '+1600% vs prior'], rows: [], more: 0, period: 'Showing Monday, December 1, 2025 to Monday, November 30, 2026 · Interactive chart breakdown (Manila time).' },
  { title: 'Collected revenue', note: '', summary: ['₱26,550', 'New · Billed: ₱33,900'], rows: [], more: 0, period: '' },
  {
    title: 'Patients & appointments',
    note: 'Interactive volume',
    summary: ['Total Appointments: 116 visits'],
    rows: ['Sep: Appointments 13 visits, Unique Patients 2 visits', 'Oct: Appointments 10 visits, Unique Patients 3 visits', 'Nov: Appointments 50 visits, Unique Patients 3 visits'],
    more: 0,
    period: '',
  },
  {
    title: 'Appointment status mix',
    note: 'Hover slice to inspect',
    summary: ['123 Total bookings'],
    rows: ['Completed: 94 visits · 76%', 'Confirmed: 8 visits · 7%', 'Pending: 3 visits · 2%', 'Cancelled: 7 visits · 6%', 'No-show: 11 visits · 9%'],
    more: 0,
    period: '',
  },
  {
    title: 'Peak clinic hours',
    note: 'Bookings by start time, Manila',
    summary: ['Busiest at 10 AM with 26 bookings. 116 bookings in this range.'],
    rows: ['8 AM: 0 bookings', '9 AM: 13 bookings', '10 AM: 26 bookings', '11 AM: 13 bookings', '6 PM: 0 bookings'],
    more: 0,
    period: '',
  },
  { title: 'Most common treatments', note: 'Top requested', summary: [], rows: ['Root Canal Treatment: 19 visits', 'Teeth Whitening: 17 visits', 'Dental X-ray: 15 visits'], more: 0, period: '' },
  { title: 'Stock levels', note: 'Supply health', summary: [], rows: ['Masks: 0 box (out of stock)', 'Gloves: 2 box (low)', 'Floss: 40 pcs'], more: 0, period: '' },
];

test('insights: the questions an admin asks for them', () => {
  for (const q of ['Give me insights', 'any insights on the analytics?', 'How are we doing?', 'what stands out', 'Summarize this page', 'what should we focus on', 'analyze the dashboard', 'what needs attention']) {
    assert.equal(isInsightQuestion(q), true, q);
  }
  for (const q of ['what is the peak clinic hours', 'change the period to weeks', 'how many walk-ins today']) {
    assert.equal(isInsightQuestion(q), false, q);
  }
});

test('insights: numbers are read the way the dashboard writes them', () => {
  assert.equal(numberIn('₱26,550'), 26550);
  assert.equal(numberIn('₱23.5k Collected total'), 23500);
  assert.equal(numberIn('37%'), 37);
  assert.equal(numberIn('no number'), null);
});

test('insights: what stands out on Analytics, things to act on first', () => {
  const insights = analyticsInsights(ANALYTICS);
  const text = insights.map((i) => i.text).join('\n');
  // Appointments: 50 in Nov against 10 in Oct.
  assert.match(text, /Appointments are up 400%:\*\* 50 in Nov, against 10 in Oct/);
  // Collected 26,550 of 33,900 billed = 78%.
  assert.match(text, /Collected ₱26,550 of ₱33,900 billed \(78%\)\.\*\* ₱7,350 is still to be collected/);
  // Cancelled 7 + no-show 11 of 123 = 15%.
  assert.match(text, /15% of bookings were cancelled or no-shows\*\* \(18 of 123\)/);
  assert.match(text, /Busiest at 10 AM\*\* \(26 bookings\)\. 8 AM and 6 PM had no bookings/);
  assert.match(text, /\*\*Root Canal Treatment\*\* is the most requested treatment \(19 visits, 37% of the total\)/);
  assert.match(text, /\*\*Stock:\*\* Masks is out; Gloves is running low/);
  // The ones to act on come first.
  const tones = insights.map((i) => i.tone);
  assert.equal(tones.lastIndexOf('watch') < tones.indexOf('info'), true);
});

test('insights: the reply names the view and the period, and says what needs attention', () => {
  const reply = insightsReply(ANALYTICS, { viewLabel: 'Analytics' });
  assert.match(reply, /^Here’s what stands out on Analytics \(Monday, December 1, 2025 to Monday, November 30, 2026\):/);
  assert.match(reply, /3 things need attention, listed first\./);
  assert.equal(insightsReply([]), null);
});

test('insights: payment methods are not given their share twice', () => {
  const text = analyticsInsights([
    { title: 'Payment methods', note: '', summary: [], rows: ['Bank Transfer: ₱9,700 · 37%', 'Cash: ₱8,050 · 30%'], more: 0, period: '' },
  ])[0].text;
  assert.equal(text, '**Bank Transfer** is the most used payment method (₱9,700 · 37%).');
});

test('switches: "change the period to weeks" and friends are commands, not questions for the assistant', () => {
  const staff = { role: 'admin', pageKey: 'admin', staffPage: true };
  assert.deepEqual(parseSiteAction('Change the period to weeks', staff), { kind: 'action', action: 'choose', target: 'weeks', loose: true, within: 'period' });
  assert.equal(parseSiteAction('show as bars', staff)?.target, 'bars');
  assert.equal(parseSiteAction('show the charts by week', staff)?.target, 'week');
  assert.equal(parseSiteAction('display it monthly', staff)?.target, 'monthly');
  // The words name the same switch setting as the button's own label.
  assert.equal(toggleWant('weekly view'), toggleWant('Weeks'));
  assert.equal(toggleWant('a bar chart'), toggleWant('Bars'));
  assert.equal(toggleWant('daily'), toggleWant('Days'));
  assert.equal(toggleWant('line graph'), toggleWant('Area'));
  assert.equal(toggleWant('annually'), toggleWant('Years'));
});
