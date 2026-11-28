import test from 'node:test';
import assert from 'node:assert/strict';
import {
  manilaDate,
  manilaMinutes,
  lastDays,
  weekDelta,
  weekTrends,
  dayRange,
  dailyCollected,
  billedOn,
  chairTime,
  treatmentMix,
  hourLabel,
} from '../frontend/assets/js/pages/admin-desk.js';

const TODAY = '2026-11-25';
const at = (date, time) => `${date}T${time}:00+08:00`;
const appt = (date, time, extra = {}) => ({
  date,
  starts_at: at(date, time),
  status: 'confirmed',
  dentist_id: 'd1',
  duration: 60,
  service: 'Cleaning',
  ...extra,
});

test('Manila dates and minutes ignore the machine time zone', () => {
  assert.equal(manilaDate('2026-11-24T17:30:00Z'), '2026-11-25');
  assert.equal(manilaMinutes('2026-11-25T01:15:00Z'), 9 * 60 + 15);
  assert.deepEqual(lastDays('2026-03-02', 3), ['2026-02-28', '2026-03-01', '2026-03-02']);
});

test('weekDelta says the change the way the card shows it', () => {
  assert.deepEqual(weekDelta(150, 100), { direction: 'up', label: '+50% vs prior 7 days' });
  assert.deepEqual(weekDelta(90, 100), { direction: 'down', label: '-10% vs prior 7 days' });
  assert.equal(weekDelta(5, 0).label, 'None in prior 7 days');
  assert.equal(weekDelta(100, 100).label, 'Same as prior 7 days');
  assert.equal(weekDelta(0, 0).direction, 'flat');
});

test('weekTrends compares the last 7 Manila days with the 7 before', () => {
  const store = {
    payments: [
      { amount: 1000, created_at: at(TODAY, '10:00') },
      { amount: 500, created_at: at('2026-11-19', '10:00') },
      { amount: 500, created_at: at('2026-11-18', '10:00') }, // the week before
    ],
    appts: [appt(TODAY, '09:00'), appt('2026-11-20', '09:00'), appt(TODAY, '11:00', { status: 'cancelled' })],
    patients: [{ created_at: at('2026-11-24', '08:00') }],
    bills: [
      { total_amount: 1000, status: 'paid', created_at: at(TODAY, '10:00') },
      { total_amount: 3000, status: 'unpaid', created_at: at('2026-11-21', '10:00') },
      { total_amount: 9999, status: 'cancelled', created_at: at(TODAY, '10:00') },
    ],
  };
  const [collected, visits, patients, avgBill] = weekTrends(store, TODAY);
  assert.equal(collected.value, 1500);
  assert.equal(collected.delta.label, '+200% vs prior 7 days');
  assert.equal(collected.series.length, 7);
  assert.equal(collected.series[6], 1000);
  assert.equal(visits.value, 2, 'cancelled visits are left out');
  assert.equal(patients.value, 1);
  assert.equal(avgBill.value, 2000, 'cancelled bills are left out of the average');
  assert.equal(avgBill.series[0], null, 'a day with no bills breaks the line');
});

test('Every trend card names its period and the exact Manila dates', () => {
  assert.equal(dayRange('2026-11-19', '2026-11-25'), 'Nov 19 – Nov 25');
  const cards = weekTrends({}, TODAY);
  assert.deepEqual(
    cards.map((c) => `${c.label} (${c.period})`),
    ['Collected (last 7 days)', 'Visits (last 7 days)', 'New patients (last 7 days)', 'Average bill (last 7 days)']
  );
  assert.equal(cards[0].hint, 'Payments recorded Nov 19 – Nov 25, compared with Nov 12 – Nov 18 (Manila time).');
  for (const c of cards) assert.match(c.hint, /Nov 19 – Nov 25, compared with Nov 12 – Nov 18/);
});

test('Collected sums every payment in the 7-day window, including late-night Manila ones', () => {
  const store = {
    payments: [
      { amount: 1200, created_at: '2026-11-18T16:30:00Z' }, // Nov 19, 00:30 Manila: first day of the window
      { amount: 800, created_at: '2026-11-18T15:30:00Z' }, // Nov 18, 23:30 Manila: the 7 days before
      { amount: '450.50', created_at: '2026-11-25T15:59:00Z' }, // Nov 25, 23:59 Manila: today
      { amount: 300, created_at: '2026-11-25T16:00:00Z' }, // Nov 26 in Manila: after today
    ],
  };
  const [collected] = weekTrends(store, TODAY);
  assert.equal(collected.value, 1650.5);
  assert.equal(collected.delta.label, '+106% vs prior 7 days');
});

test('dailyCollected and billedOn read today in Manila', () => {
  const store = {
    payments: [{ amount: 700, created_at: '2026-11-24T17:00:00Z' }],
    bills: [{ total_amount: 1200, status: 'unpaid', created_at: '2026-11-24T17:00:00Z' }],
  };
  const days = dailyCollected(store, TODAY);
  assert.equal(days.length, 7);
  assert.deepEqual(days.at(-1), { iso: TODAY, value: 700, isToday: true });
  assert.equal(billedOn(store, TODAY), 1200);
});

test('chairTime splits the day into used, booked ahead and free', () => {
  const store = {
    dentists: [
      { id: 'd1', full_name: 'Dr. Lee', specialization: 'Orthodontics' },
      { id: 'd2', full_name: 'Dr. Cruz' },
    ],
    appts: [
      appt(TODAY, '09:00', { status: 'completed' }),
      appt(TODAY, '13:00'),
      appt(TODAY, '15:00', { status: 'cancelled' }),
    ],
  };
  const now = new Date(at(TODAY, '12:00')).getTime();
  const data = chairTime(store, TODAY, now);
  assert.equal(data.capacity, 2 * 600);
  assert.equal(data.usedMin, 60);
  assert.equal(data.aheadMin, 60);
  assert.equal(data.freeMin, 1080);
  const lee = data.dentists[0];
  assert.equal(lee.name, 'Dr. Lee');
  assert.equal(lee.visits, 2);
  assert.equal(lee.bookedPct, 20);
  assert.equal(lee.next, at(TODAY, '13:00'));
  assert.deepEqual(lee.hours.map((on, i) => (on ? i : null)).filter((i) => i !== null), [1, 5]);
  assert.equal(data.dentists[1].visits, 0);
});

test('chairTime stretches the day around visits outside clinic hours', () => {
  const data = chairTime({ dentists: [{ id: 'd1', full_name: 'Dr. Lee' }], appts: [appt(TODAY, '06:30')] }, TODAY, Date.now());
  assert.equal(data.openMin, 6 * 60);
  assert.equal(data.closeMin, 18 * 60);
  assert.equal(data.dentists[0].hours.length, 12);
  assert.equal(hourLabel(data.openMin), '6 AM');
  assert.equal(hourLabel(12 * 60), '12 PM');
});

test('treatmentMix keeps the top four and folds the rest into Other', () => {
  const names = ['A', 'A', 'A', 'B', 'B', 'C', 'D', 'E', 'F'];
  const appts = names.map((service) => appt(TODAY, '09:00', { service }));
  appts.push(appt('2026-10-01', '09:00', { service: 'Z' }));
  const mix = treatmentMix({ appts }, TODAY);
  assert.deepEqual(mix.map((s) => s.label), ['A', 'B', 'C', 'D', 'Other']);
  assert.equal(mix.at(-1).value, 2);
});
