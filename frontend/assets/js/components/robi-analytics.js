// Robi as the admin's analytics partner, on the staff dashboard.
//
// Every number on the dashboard, and the analysis behind it, worked out from
// the dashboard's own live data (the admin store) with the dashboard's own
// formulas (admin-analytics.js, admin-desk.js), so what Robi says always
// matches the screen:
//
//   analyzeClinic(store)          one report: revenue, appointments, patients,
//                                 dentists, services, stock, inquiries and today,
//                                 with ranked findings and recommendations
//   analyticsIntent(question)     what kind of analysis is asked for, or null
//   analyticsReply(question, store, { view })   Robi's answer, or null
//   analyticsDigest(report)       the report as compact text for the AI model
//
// Answers say what the number is, how it was worked out and what it means,
// with the method stated (a business analyst's habit, not a guess).
// Plain data in, text out: tested without a browser.
import { computeRevenueSummary } from '../pages/admin-analytics.js';
import { chairTime, manilaDate, treatmentMix, weekTrends } from '../pages/admin-desk.js';
import { stockLevel } from '../pages/admin-stock-filter.js';

const DAY_MS = 86_400_000;
const TZ = 'Asia/Manila';
/** A clinic's usual target for collected ÷ billed. */
const COLLECTION_GOAL = 90;

// ---------- Small helpers ----------
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const peso = (n) => `₱${Math.round(num(n)).toLocaleString('en-US')}`;
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const count = (n, one, many = `${one}s`) => `${Math.round(n).toLocaleString('en-US')} ${Math.round(n) === 1 ? one : many}`;
const listOf = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '';
const arr = (v) => (Array.isArray(v) ? v : []);

/** "up 12% on ₱23,700", "down 5% on 40", "up from none", "the same as ₱500". */
function changeWords(cur, prev, fmt = (v) => String(Math.round(v))) {
  if (!(prev > 0)) return cur > 0 ? 'up from none' : 'none in either period';
  const c = Math.round(((cur - prev) / prev) * 100);
  if (c === 0) return `the same as ${fmt(prev)}`;
  return `${c > 0 ? 'up' : 'down'} ${Math.abs(c)}% on ${fmt(prev)}`;
}
const changePct = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);

// ---------- Manila dates ----------
const isoOf = (v) => {
  if (!v) return '';
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : manilaDate(v);
};
const utc = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const addDays = (iso, n) => new Date(utc(iso) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (fromIso, toIso) => Math.round((utc(toIso) - utc(fromIso)) / DAY_MS);
const monthOf = (iso) => iso.slice(0, 7);
function shiftMonth(key, n) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
function monthDays(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const monthEnd = (key) => `${key}-${String(monthDays(key)).padStart(2, '0')}`;
const monthName = (key) => new Date(`${key}-15T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const monthShort = (key) => new Date(`${key}-15T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
const monthYear = (key) =>
  new Date(`${key}-15T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayShort = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
function spanLabel(from, to) {
  if (from === to) return dayShort(from);
  if (monthOf(from) === monthOf(to)) return `${dayShort(from)}–${Number(to.slice(8))}`;
  return `${dayShort(from)} – ${dayShort(to)}`;
}
/** Days the clinic opens (Monday to Saturday) from `from` to `to`, both included. */
function clinicDays(from, to) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (weekday(d) !== 0) n += 1;
  return n;
}
function hourOf(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return Number(d.toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false })) % 24;
}
const hourName = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
const balanceOf = (b) =>
  Math.max(0, b.balance != null ? num(b.balance) : num(b.total_amount) - num(b.amount_paid));

// ---------- The data, in one shape ----------
function prepare(store = {}) {
  const bills = arr(store.bills);
  const cancelledBills = new Set(bills.filter((b) => b.status === 'cancelled').map((b) => b.id));
  const payments = arr(store.payments).filter(
    (p) => num(p.amount) > 0 && p.created_at && !cancelledBills.has(p.billing_id)
  );
  const liveBills = bills.filter((b) => b.status !== 'cancelled' && b.created_at);
  // Money in: real payments; without any, the bills' paid amounts (as the dashboard does).
  const money = payments.length
    ? payments.map((p) => ({ iso: isoOf(p.created_at), amount: num(p.amount) }))
    : liveBills.filter((b) => num(b.amount_paid) > 0).map((b) => ({ iso: isoOf(b.created_at), amount: num(b.amount_paid) }));
  const billed = liveBills.map((b) => ({ iso: isoOf(b.created_at), amount: num(b.total_amount) }));
  const priceOf = new Map(arr(store.services).map((s) => [String(s.name || '').toLowerCase(), num(s.price)]));
  const appts = arr(store.appts)
    .map((a) => ({
      ...a,
      iso: a.date || isoOf(a.starts_at),
      status: String(a.status || 'pending').toLowerCase(),
      // Estimated fee: the service's list price (the dashboard's service and dentist cards use the same).
      fee: priceOf.get(String(a.service || '').toLowerCase()) ?? num(a.price),
    }))
    .filter((a) => a.iso);
  return {
    money,
    billed,
    appts,
    bills,
    liveBills,
    openBills: bills.filter((b) => (b.status === 'unpaid' || b.status === 'partial') && balanceOf(b) > 0),
    patients: arr(store.patients).map((p) => ({ ...p, iso: isoOf(p.created_at) })),
    inquiries: arr(store.inquiries).map((q) => ({ ...q, iso: isoOf(q.date || q.created_at) })),
    stock: arr(store.stock),
    inventoryLogs: arr(store.inventoryLogs).map((l) => ({ ...l, iso: isoOf(l.created_at) })),
    services: arr(store.services),
  };
}

/** The figures for any run of Manila days (both ends included). */
function periodMetrics(d, from, to) {
  const inP = (iso) => Boolean(iso) && iso >= from && iso <= to;
  const moneyRows = d.money.filter((r) => inP(r.iso));
  const collected = moneyRows.reduce((s, r) => s + r.amount, 0);
  const bookings = d.appts.filter((a) => inP(a.iso));
  const visits = bookings.filter((a) => a.status !== 'cancelled');
  const by = (status) => bookings.filter((a) => a.status === status).length;
  return {
    from,
    to,
    collected,
    billed: d.billed.filter((r) => inP(r.iso)).reduce((s, r) => s + r.amount, 0),
    payments: moneyRows.length,
    avgPayment: moneyRows.length ? collected / moneyRows.length : 0,
    bookings: bookings.length,
    // Bookings not cancelled: the dashboard's "Appointments" figure.
    visits: visits.length,
    completed: by('completed'),
    noShows: by('no_show'),
    cancelled: by('cancelled'),
    walkIns: visits.filter((a) => a.type === 'walk-in').length,
    estValue: visits.reduce((s, a) => s + a.fee, 0),
    newPatients: d.patients.filter((p) => inP(p.iso)).length,
    inquiries: d.inquiries.filter((q) => inP(q.iso)).length,
  };
}

// =====================================================================
// The report
// =====================================================================

/** Everything on the dashboard, analysed. `now` is for tests. */
export function analyzeClinic(store, { now = new Date() } = {}) {
  const d = prepare(store);
  const today = manilaDate(now);
  const thisMonth = monthOf(today);
  const lastMonth = shiftMonth(thisMonth, -1);
  const dom = Number(today.slice(8, 10));
  const sameDayLast = `${lastMonth}-${String(Math.min(dom, monthDays(lastMonth))).padStart(2, '0')}`;
  const nowMs = now.getTime();

  const mtd = periodMetrics(d, `${thisMonth}-01`, today);
  const lastSame = periodMetrics(d, `${lastMonth}-01`, sameDayLast);
  const lastFull = periodMetrics(d, `${lastMonth}-01`, monthEnd(lastMonth));
  const months = Array.from({ length: 12 }, (_, i) => {
    const key = shiftMonth(thisMonth, i - 11);
    return { key, label: monthShort(key), current: key === thisMonth, ...periodMetrics(d, `${key}-01`, monthEnd(key)) };
  });
  const recent = months.slice(-6);

  // The 12-month window the Revenue and Analytics views show by default ("Months").
  const winFrom = `${shiftMonth(thisMonth, -11)}-01`;
  const winTo = monthEnd(thisMonth);
  const windowInfo = { from: winFrom, to: winTo, label: `the last 12 months, ${monthYear(shiftMonth(thisMonth, -11))} – ${monthYear(thisMonth)}` };
  const summary = computeRevenueSummary({
    bills: arr(store?.bills),
    payments: arr(store?.payments),
    appts: arr(store?.appts),
    services: arr(store?.services),
    unit: 'month',
    nowDate: now,
  });

  // ----- Revenue -----
  const openBalance = d.openBills.reduce((s, b) => s + balanceOf(b), 0);
  const aging = [
    ['0–30 days', 0, 30],
    ['31–60 days', 31, 60],
    ['61–90 days', 61, 90],
    ['over 90 days', 91, Infinity],
  ].map(([label, min, max]) => {
    const rows = d.openBills.filter((b) => {
      const age = daysBetween(isoOf(b.created_at) || today, today);
      return age >= min && age <= max;
    });
    return { label, count: rows.length, amount: rows.reduce((s, b) => s + balanceOf(b), 0) };
  });
  const debtorMap = new Map();
  for (const b of d.openBills) {
    const name = b.patientName || b.patient?.full_name || 'Patient';
    const cur = debtorMap.get(name) || { name, amount: 0, bills: 0, oldest: isoOf(b.created_at) };
    cur.amount += balanceOf(b);
    cur.bills += 1;
    if (isoOf(b.created_at) < cur.oldest) cur.oldest = isoOf(b.created_at);
    debtorMap.set(name, cur);
  }
  const debtors = [...debtorMap.values()].sort((a, b) => b.amount - a.amount);
  const over60 = { count: aging[2].count + aging[3].count, amount: aging[2].amount + aging[3].amount };

  const daysGone = clinicDays(`${thisMonth}-01`, today);
  const daysAll = clinicDays(`${thisMonth}-01`, monthEnd(thisMonth));
  const perDay = daysGone ? mtd.collected / daysGone : 0;
  const stillBooked = d.appts.filter(
    (a) => a.iso > today && a.iso <= monthEnd(thisMonth) && (a.status === 'pending' || a.status === 'confirmed')
  );
  const fullMonths = months.filter((m) => !m.current).slice(-3);
  const nextKey = shiftMonth(thisMonth, 1);
  const nextBooked = d.appts.filter((a) => monthOf(a.iso) === nextKey && (a.status === 'pending' || a.status === 'confirmed'));
  const best = months.reduce((m, x) => (x.collected > m.collected ? x : m), months[0]);
  const yearCompleted = months.reduce((s, m) => s + m.completed, 0);
  const collectedToday = store?.stats?.revenue_today != null ? num(store.stats.revenue_today) : periodMetrics(d, today, today).collected;

  const revenue = {
    mtd: mtd.collected,
    lastSame: lastSame.collected,
    lastFull: lastFull.collected,
    billedMtd: mtd.billed,
    billedLastSame: lastSame.billed,
    months: recent.map((m) => ({ key: m.key, label: m.label, current: m.current, collected: m.collected, billed: m.billed })),
    best: best && best.collected > 0 ? { label: monthYear(best.key), collected: best.collected } : null,
    year: {
      billed: summary.grossBilled,
      collected: summary.collectedRevenue,
      rate: summary.collectionRate,
      avgBill: summary.avgBillValue,
      bills: summary.counts,
      outstanding: summary.outstandingBalance,
      deltas: summary.series.deltas,
    },
    methods: summary.paymentMethods,
    open: { balance: openBalance, count: d.openBills.length, aging, debtors, over60 },
    perVisit: yearCompleted ? summary.collectedRevenue / yearCompleted : 0,
    today: { collected: collectedToday, billed: periodMetrics(d, today, today).billed },
    projection: {
      daysGone,
      daysAll,
      perDay,
      projected: Math.round(perDay * daysAll),
      stillBooked: stillBooked.length,
      stillBookedValue: stillBooked.reduce((s, a) => s + a.fee, 0),
    },
    next: {
      key: nextKey,
      basis: fullMonths.map((m) => ({ label: m.label, collected: m.collected })),
      avg: fullMonths.length ? fullMonths.reduce((s, m) => s + m.collected, 0) / fullMonths.length : 0,
      low: fullMonths.length ? Math.min(...fullMonths.map((m) => m.collected)) : 0,
      high: fullMonths.length ? Math.max(...fullMonths.map((m) => m.collected)) : 0,
      booked: nextBooked.length,
      bookedValue: nextBooked.reduce((s, a) => s + a.fee, 0),
    },
  };

  // ----- Appointments -----
  const win = d.appts.filter((a) => a.iso >= winFrom && a.iso <= winTo);
  const status = { completed: 0, confirmed: 0, pending: 0, cancelled: 0, no_show: 0 };
  for (const a of win) status[a.status] = (status[a.status] || 0) + 1;
  const live = win.filter((a) => a.status !== 'cancelled');
  const byWeekday = new Array(7).fill(0);
  const byHour = new Map();
  for (let h = 8; h <= 18; h += 1) byHour.set(h, 0);
  for (const a of live) {
    byWeekday[weekday(a.iso)] += 1;
    const h = a.starts_at ? hourOf(a.starts_at) : null;
    if (byHour.has(h)) byHour.set(h, byHour.get(h) + 1);
  }
  const hours = [...byHour.entries()].map(([hour, n]) => ({ hour, label: hourName(hour), count: n }));
  const maxHour = Math.max(0, ...hours.map((h) => h.count));
  const openDays = [1, 2, 3, 4, 5, 6].map((i) => ({ day: DAY_NAMES[i], count: byWeekday[i] }));
  const maxDay = Math.max(0, ...openDays.map((x) => x.count));
  const minDay = Math.min(...openDays.map((x) => x.count));
  const leadDays = live
    .filter((a) => a.type !== 'walk-in' && a.created_at && a.starts_at)
    .map((a) => (new Date(a.starts_at).getTime() - new Date(a.created_at).getTime()) / DAY_MS)
    .filter((x) => x >= 0);
  const upcoming7 = d.appts.filter((a) => {
    if (a.status !== 'pending' && a.status !== 'confirmed') return false;
    const t = new Date(a.starts_at || `${a.iso}T12:00:00+08:00`).getTime();
    return t >= nowMs && t < nowMs + 7 * DAY_MS;
  });
  const pendingAhead = d.appts.filter((a) => a.status === 'pending' && a.iso >= today);
  // Appointment volume forecast: run-rate for current month + 3-month moving average for next month.
  const visitsPerDay = daysGone ? mtd.visits / daysGone : 0;
  const fullMonthVisits = fullMonths.map((m) => ({ label: m.label, visits: m.visits }));
  const nextApptAvg = fullMonths.length ? Math.round(fullMonths.reduce((s, m) => s + m.visits, 0) / fullMonths.length) : 0;
  const nextApptLow = fullMonths.length ? Math.min(...fullMonths.map((m) => m.visits)) : 0;
  const nextApptHigh = fullMonths.length ? Math.max(...fullMonths.map((m) => m.visits)) : 0;
  // Cancellations & no-shows diagnostic breakdown across schedule, service, lead time, and notes.
  const lostByDay = [1, 2, 3, 4, 5, 6].map((i) => {
    const dayAppts = win.filter((a) => weekday(a.iso) === i);
    const cancelled = dayAppts.filter((a) => a.status === 'cancelled').length;
    const noShows = dayAppts.filter((a) => a.status === 'no_show').length;
    const lost = cancelled + noShows;
    return { day: DAY_NAMES[i], total: dayAppts.length, cancelled, noShows, lost, rate: pct(lost, dayAppts.length) };
  });
  const cancelledRows = win.filter((a) => a.status === 'cancelled');
  const noShowRows = win.filter((a) => a.status === 'no_show');
  const lostRows = [...cancelledRows, ...noShowRows];
  const groupCount = (rows, keyFn) => {
    const map = new Map();
    for (const row of rows) {
      const k = keyFn(row);
      if (!k) continue;
      map.set(k, (map.get(k) || 0) + 1);
    }
    return [...map.entries()].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count);
  };
  const leadOf = (rows) =>
    median(
      rows
        .filter((a) => a.type !== 'walk-in' && a.created_at && a.starts_at)
        .map((a) => (new Date(a.starts_at).getTime() - new Date(a.created_at).getTime()) / DAY_MS)
        .filter((x) => x >= 0)
    );
  const cancelNotes = cancelledRows
    .map((a) => String(a.notes || '').trim())
    .filter((n) => n.length >= 4);
  const cancellations = {
    count: cancelledRows.length,
    noShows: noShowRows.length,
    lostTotal: lostRows.length,
    byDay: [...lostByDay].filter((d) => d.cancelled > 0).sort((a, b) => b.cancelled - a.cancelled),
    lostByDayRanked: [...lostByDay].filter((d) => d.lost > 0).sort((a, b) => b.lost - a.lost),
    byHour: groupCount(cancelledRows, (a) => {
      const h = a.starts_at ? hourOf(a.starts_at) : null;
      return h != null ? hourName(h) : '';
    }),
    byService: groupCount(cancelledRows, (a) => a.service || 'Dental Visit').map((s) => {
      const totalSvc = win.filter((a) => (a.service || 'Dental Visit') === s.label).length;
      return { ...s, total: totalSvc, rate: pct(s.count, totalSvc) };
    }),
    byDentist: groupCount(cancelledRows, (a) => (a.dentist && a.dentist !== '—' ? a.dentist : 'Clinic Team')),
    onlineCount: cancelledRows.filter((a) => a.type !== 'walk-in').length,
    cancelledLeadDays: leadOf(cancelledRows),
    completedLeadDays: leadOf(win.filter((a) => a.status === 'completed')),
    notesRecorded: cancelNotes.length,
    sampleNotes: cancelNotes.slice(0, 3),
  };
  const appointments = {
    mtd: mtd.visits,
    lastSame: lastSame.visits,
    lastFull: lastFull.visits,
    thisMonthBooked: months[months.length - 1].visits,
    months: recent.map((m) => ({ label: m.label, current: m.current, visits: m.visits, completed: m.completed })),
    total: win.length,
    visits: live.length,
    status,
    completionShare: pct(status.completed, win.length),
    noShowRate: pct(status.no_show, status.completed + status.no_show),
    cancelRate: pct(status.cancelled, win.length),
    walkIns: live.filter((a) => a.type === 'walk-in').length,
    walkInShare: pct(live.filter((a) => a.type === 'walk-in').length, live.length),
    leadDays: median(leadDays),
    hours,
    busiestHours: maxHour > 0 ? hours.filter((h) => h.count === maxHour).map((h) => h.label) : [],
    peakCount: maxHour,
    quietHours: hours.filter((h) => h.count === 0 && h.hour < 18).map((h) => h.label),
    days: openDays,
    busiestDays: maxDay > 0 ? openDays.filter((x) => x.count === maxDay).map((x) => x.day) : [],
    quietestDays: maxDay > 0 ? openDays.filter((x) => x.count === minDay).map((x) => x.day) : [],
    lostByDay,
    cancellations,
    upcoming7: upcoming7.length,
    upcoming7Pending: upcoming7.filter((a) => a.status === 'pending').length,
    pendingAhead: pendingAhead.length,
    stalePending: pendingAhead.filter((a) => a.created_at && nowMs - new Date(a.created_at).getTime() > 2 * DAY_MS).length,
    // Past visits still marked pending or confirmed: the numbers are only as right as the statuses.
    unclosed: d.appts.filter((a) => a.iso < today && (a.status === 'pending' || a.status === 'confirmed')).length,
    projection: {
      daysGone,
      daysAll,
      perDay: visitsPerDay,
      projected: Math.round(visitsPerDay * daysAll),
      stillBooked: stillBooked.length,
    },
    next: {
      key: nextKey,
      basis: fullMonthVisits,
      avg: nextApptAvg,
      low: nextApptLow,
      high: nextApptHigh,
      booked: nextBooked.length,
    },
  };

  // ----- Patients -----
  const byPatient = new Map();
  for (const a of d.appts) {
    if (!a.patient) continue;
    const e = byPatient.get(a.patient) || { completed: 0, lastCompleted: '', upcoming: false };
    if (a.status === 'completed') {
      e.completed += 1;
      if (a.iso > e.lastCompleted) e.lastCompleted = a.iso;
    }
    if ((a.status === 'pending' || a.status === 'confirmed') && a.iso >= today) e.upcoming = true;
    byPatient.set(a.patient, e);
  }
  const treated = [...byPatient.values()].filter((e) => e.completed >= 1);
  const returning = treated.filter((e) => e.completed >= 2);
  const lapsed = d.patients.filter((p) => {
    const e = byPatient.get(p.id);
    return e && e.lastCompleted && daysBetween(e.lastCompleted, today) > 180 && !e.upcoming;
  });
  const neverBooked = d.patients.filter((p) => !byPatient.has(p.id));
  const seen90 = new Set(
    d.appts
      .filter((a) => a.iso >= addDays(today, -90) && a.iso <= today && a.status !== 'cancelled' && a.status !== 'no_show')
      .map((a) => a.patient || a.name)
  );
  const ages = d.patients.map((p) => p.age).filter((a) => a != null && Number.isFinite(Number(a))).map(Number);
  const ageBands = [
    ['under 18', 0, 17],
    ['18–34', 18, 34],
    ['35–54', 35, 54],
    ['55 and over', 55, 200],
  ].map(([label, lo, hi]) => ({ label, count: ages.filter((a) => a >= lo && a <= hi).length }));
  const unique12 = new Set(live.map((a) => a.patient || a.patient_id || a.name)).size;
  const patients = {
    total: d.patients.length,
    newMtd: mtd.newPatients,
    newLastSame: lastSame.newPatients,
    newLastFull: lastFull.newPatients,
    months: recent.map((m) => ({ label: m.label, current: m.current, count: m.newPatients })),
    active90: seen90.size,
    unique12,
    visitsPerPatient: unique12 ? live.length / unique12 : 0,
    treated: treated.length,
    returning: returning.length,
    oneTime: treated.length - returning.length,
    returningRate: pct(returning.length, treated.length),
    lapsed: lapsed.length,
    lapsedNames: lapsed.slice(0, 3).map((p) => p.name),
    neverBooked: neverBooked.length,
    ageBands,
    agesKnown: ages.length,
  };

  // ----- Dentists (same window and estimate as the "Dentist performance" card) -----
  const dentMap = new Map();
  for (const a of win) {
    const name = a.dentist && a.dentist !== '—' ? a.dentist : 'Clinic Team';
    const e = dentMap.get(name) || { name, visits: 0, completed: 0, noShows: 0, cancelled: 0, revenue: 0, upcoming7: 0 };
    if (a.status === 'cancelled') e.cancelled += 1;
    else {
      e.visits += 1;
      e.revenue += a.fee;
    }
    if (a.status === 'completed') e.completed += 1;
    if (a.status === 'no_show') e.noShows += 1;
    dentMap.set(name, e);
  }
  for (const a of upcoming7) {
    const name = a.dentist && a.dentist !== '—' ? a.dentist : 'Clinic Team';
    if (dentMap.has(name)) dentMap.get(name).upcoming7 += 1;
  }
  const dentists = [...dentMap.values()]
    .map((e) => ({ ...e, share: pct(e.visits, live.length), noShowRate: pct(e.noShows, e.completed + e.noShows) }))
    .sort((a, b) => b.revenue - a.revenue || b.visits - a.visits);

  // ----- Services (the "Top services" and "Most common treatments" cards) -----
  const svcMap = new Map();
  for (const a of live) {
    const name = a.service || 'Dental Visit';
    const e = svcMap.get(name) || { name, visits: 0, revenue: 0 };
    e.visits += 1;
    e.revenue += a.fee;
    svcMap.set(name, e);
  }
  const estTotal = [...svcMap.values()].reduce((s, e) => s + e.revenue, 0);
  const last90 = (name) => d.appts.filter((a) => a.service === name && a.status !== 'cancelled' && a.iso > addDays(today, -90) && a.iso <= today).length;
  const prior90 = (name) =>
    d.appts.filter((a) => a.service === name && a.status !== 'cancelled' && a.iso > addDays(today, -180) && a.iso <= addDays(today, -90)).length;
  const services = [...svcMap.values()]
    .map((e) => ({ ...e, visitShare: pct(e.visits, live.length), revenueShare: pct(e.revenue, estTotal), recent: last90(e.name), before: prior90(e.name) }))
    .sort((a, b) => b.revenue - a.revenue || b.visits - a.visits);
  const movers = services.filter((s) => s.recent + s.before >= 3).map((s) => ({ ...s, change: s.recent - s.before }));
  const growing = movers.filter((s) => s.change > 0).sort((a, b) => b.change - a.change)[0] || null;
  const slowing = movers.filter((s) => s.change < 0).sort((a, b) => a.change - b.change)[0] || null;

  // ----- Stock (the Stock view's own rules) -----
  const soonLimit = addDays(today, 30);
  const stockItems = d.stock.map((i) => ({ ...i, level: stockLevel(i) }));
  const out = stockItems.filter((i) => i.level === 'out');
  const low = stockItems.filter((i) => i.level === 'low');
  const expired = stockItems.filter((i) => i.expiry_date && i.expiry_date <= today);
  const expiring = stockItems.filter((i) => i.expiry_date && i.expiry_date > today && i.expiry_date <= soonLimit);
  const atRisk = new Set([...out, ...low, ...expired].map((i) => i.id));
  // Consumption velocity & depletion forecast from inventory_logs (last 90 days).
  const logsSince = addDays(today, -90);
  const recentLogs = d.inventoryLogs.filter((l) => !l.iso || l.iso >= logsSince);
  const usageByItem = new Map();
  for (const l of recentLogs) {
    const amt = num(l.change_amount);
    const act = String(l.action || '').toLowerCase();
    if (amt < 0 || act.includes('out')) {
      usageByItem.set(l.item_id, (usageByItem.get(l.item_id) || 0) + Math.abs(amt));
    }
  }
  const depletion = stockItems
    .map((i) => {
      const consumed90 = usageByItem.get(i.id) || 0;
      const dailyBurn = consumed90 > 0 ? consumed90 / 90 : 0;
      const daysLeft = dailyBurn > 0 ? Math.round(num(i.qty) / dailyBurn) : null;
      return {
        id: i.id,
        name: i.name,
        qty: num(i.qty),
        min: num(i.min),
        unit: i.unit || 'pcs',
        level: i.level,
        consumed90,
        dailyBurn: Number(dailyBurn.toFixed(2)),
        daysLeft,
      };
    })
    .filter((i) => i.level === 'out' || i.level === 'low' || (i.daysLeft != null && i.daysLeft <= 30))
    .sort((a, b) => {
      const aScore = a.qty <= 0 ? -1 : (a.daysLeft ?? 9999);
      const bScore = b.qty <= 0 ? -1 : (b.daysLeft ?? 9999);
      return aScore - bScore || a.qty - b.qty;
    });
  const stock = {
    total: stockItems.length,
    out: out.map((i) => i.name),
    low: low.map((i) => `${i.name} (${i.qty} ${i.unit || 'pcs'}, min ${i.min})`),
    lowNames: low.map((i) => i.name),
    expired: expired.map((i) => i.name),
    expiring: expiring.map((i) => `${i.name} (${dayShort(i.expiry_date)})`),
    healthy: stockItems.length - atRisk.size,
    healthPct: pct(stockItems.length - atRisk.size, stockItems.length),
    // The dashboard's "Low or out of stock" figure: quantity at or below its minimum.
    lowOrOut: stockItems.filter((i) => num(i.qty) <= num(i.min)).length,
    logsCount: recentLogs.length,
    depletion,
  };

  // ----- Inquiries -----
  const inq = d.inquiries;
  const unread = inq.filter((q) => q.status === 'new');
  const emailsWithVisits = new Set(
    d.patients.filter((p) => p.email && byPatient.has(p.id)).map((p) => String(p.email).toLowerCase())
  );
  const withEmail = inq.filter((q) => q.email);
  const converted = withEmail.filter((q) => emailsWithVisits.has(String(q.email).toLowerCase()));
  const inquiries = {
    total: inq.length,
    unread: unread.length,
    replied: inq.filter((q) => q.status === 'replied').length,
    replyRate: pct(inq.filter((q) => q.status === 'replied').length, inq.length),
    oldestUnreadDays: unread.length ? Math.max(...unread.map((q) => daysBetween(q.iso || today, today))) : 0,
    mtd: mtd.inquiries,
    lastSame: lastSame.inquiries,
    converted: converted.length,
    conversionRate: pct(converted.length, withEmail.length),
  };

  // ----- Today (the Today view) -----
  const chair = chairTime(store || {}, today, nowMs);
  const todayRows = d.appts.filter((a) => a.iso === today);
  const todayView = {
    visits: Array.isArray(store?.today) ? store.today.length : todayRows.length,
    done: todayRows.filter((a) => a.status === 'completed').length,
    planned: todayRows.filter((a) => a.status !== 'cancelled' && a.status !== 'no_show').length,
    pending: todayRows.filter((a) => a.status === 'pending').length,
    walkIns: todayRows.filter((a) => a.type === 'walk-in').length,
    walkInsWaiting: todayRows.filter((a) => a.type === 'walk-in' && (a.status === 'pending' || a.status === 'confirmed')).length,
    chairPct: pct(chair.usedMin + chair.aheadMin, chair.capacity),
    chairFreeHours: Math.round(chair.freeMin / 60),
    trends: weekTrends(store || {}, today).map((t) => ({ label: t.label, display: t.display, delta: t.delta.label })),
    mix: treatmentMix(store || {}, today),
  };

  const report = {
    asOf: today,
    period: {
      today,
      thisMonth,
      thisMonthName: monthName(thisMonth),
      lastMonth,
      lastMonthName: monthName(lastMonth),
      sameSpan: `${spanLabel(`${thisMonth}-01`, today)} vs ${spanLabel(`${lastMonth}-01`, sameDayLast)}`,
      dom,
    },
    window: windowInfo,
    mtd,
    lastSame,
    lastFull,
    revenue,
    appointments,
    patients,
    dentists,
    services,
    servicesTrend: { growing, slowing },
    stock,
    inquiries,
    today: todayView,
  };
  report.findings = findingsOf(report);
  report.recommendations = recommendationsOf(report);
  return report;
}

// ---------- What stands out ----------
function findingsOf(r) {
  const out = [];
  const add = (tone, area, text) => out.push({ tone, area, text });
  const { revenue: rev, appointments: ap, patients: pa, stock: st, inquiries: iq, period } = r;

  if (rev.lastSame > 0 || rev.mtd > 0) {
    const c = changePct(rev.mtd, rev.lastSame);
    add(
      c == null ? 'info' : c >= 0 ? 'good' : 'watch',
      'revenue',
      `Collected ${peso(rev.mtd)} in ${period.thisMonthName} so far, ${changeWords(rev.mtd, rev.lastSame, peso)} for the same days of ${period.lastMonthName}.`
    );
  }
  if (rev.year.billed > 0) {
    add(
      rev.year.rate >= COLLECTION_GOAL ? 'good' : rev.year.rate >= 80 ? 'info' : 'watch',
      'revenue',
      `Collection rate is ${rev.year.rate}% over ${r.window.label} (${peso(rev.year.collected)} of ${peso(rev.year.billed)} billed); the usual goal is ${COLLECTION_GOAL}%+.`
    );
  }
  if (rev.open.over60.amount > 0) {
    add('watch', 'revenue', `${peso(rev.open.over60.amount)} is owed on ${count(rev.open.over60.count, 'bill')} older than 60 days: the hardest money to collect.`);
  } else if (rev.open.balance > 0) {
    add('info', 'revenue', `${peso(rev.open.balance)} is owed on ${count(rev.open.count, 'open bill')}, none older than 60 days.`);
  }
  if (ap.mtd || ap.lastSame) {
    const c = changePct(ap.mtd, ap.lastSame);
    add(c == null ? 'info' : c >= 0 ? 'good' : 'watch', 'appointments', `${count(ap.mtd, 'visit')} so far this month, ${changeWords(ap.mtd, ap.lastSame)} for the same days last month.`);
  }
  if (ap.status.completed + ap.status.no_show >= 5) {
    add(
      ap.noShowRate >= 10 ? 'watch' : 'good',
      'appointments',
      `No-show rate is ${ap.noShowRate}% (${ap.status.no_show} of ${ap.status.completed + ap.status.no_show} visits that were due)${ap.noShowRate >= 10 ? ', above the 10% most clinics aim to stay under' : ''}.`
    );
  }
  if (ap.total >= 5 && ap.cancelRate >= 10) {
    add('watch', 'appointments', `${ap.cancelRate}% of bookings were cancelled (${ap.status.cancelled} of ${ap.total}).`);
  }
  if (ap.stalePending) add('watch', 'appointments', `${count(ap.stalePending, 'booking')} has waited over 2 days for confirmation.`.replace('bookings has', 'bookings have'));
  if (ap.unclosed) {
    add('watch', 'appointments', `${count(ap.unclosed, 'past visit')} ${ap.unclosed === 1 ? 'is' : 'are'} still marked pending or confirmed, so ${ap.unclosed === 1 ? 'it isn’t' : 'they aren’t'} counted as completed or no-show yet.`);
  }
  if (ap.busiestDays.length && ap.busiestHours.length) {
    add('info', 'appointments', `Busiest on ${listOf(ap.busiestDays)}, and at ${listOf(ap.busiestHours)}${ap.quietestDays.length && ap.quietestDays.length < 6 ? `; quietest on ${listOf(ap.quietestDays)}` : ''}.`);
  }
  if (pa.treated >= 3) {
    add(
      pa.returningRate >= 40 ? 'good' : 'watch',
      'patients',
      `${pa.returningRate}% of treated patients came back for another completed visit (${pa.returning} of ${pa.treated}).`
    );
  }
  if (pa.lapsed) add('watch', 'patients', `${count(pa.lapsed, 'patient')} last came over 6 months ago and ${pa.lapsed === 1 ? 'has' : 'have'} nothing booked: due a check-up recall.`);
  if (pa.neverBooked) add('info', 'patients', `${count(pa.neverBooked, 'registered patient')} ${pa.neverBooked === 1 ? 'has' : 'have'} never booked a visit.`);
  if (pa.newMtd || pa.newLastSame) {
    add('info', 'patients', `${count(pa.newMtd, 'new patient')} this month, ${changeWords(pa.newMtd, pa.newLastSame)} for the same days last month.`);
  }
  const topDent = r.dentists[0];
  if (topDent && r.dentists.length > 1 && topDent.share >= 50) {
    add('info', 'dentists', `${topDent.name} handles ${topDent.share}% of visits: the workload is uneven.`);
  }
  const topSvc = r.services[0];
  if (topSvc && r.services.length > 1 && topSvc.revenueShare >= 40) {
    add('info', 'services', `${topSvc.name} brings ${topSvc.revenueShare}% of estimated treatment value: the clinic leans on one service.`);
  }
  if (r.servicesTrend.growing) {
    const g = r.servicesTrend.growing;
    add('good', 'services', `${g.name} is growing: ${g.recent} visits in the last 90 days against ${g.before} in the 90 before.`);
  }
  if (st.out.length || st.lowNames.length || st.expired.length) {
    const parts = [
      st.out.length ? `${listOf(st.out.slice(0, 3))} out` : '',
      st.lowNames.length ? `${listOf(st.lowNames.slice(0, 3))} low` : '',
      st.expired.length ? `${listOf(st.expired.slice(0, 3))} expired` : '',
    ].filter(Boolean);
    add('watch', 'stock', `Stock: ${parts.join('; ')}.`);
  } else if (st.total) {
    add('good', 'stock', `All ${st.total} stock items are above their minimum and in date.`);
  }
  if (iq.unread) {
    add('watch', 'inquiries', `${count(iq.unread, 'inquiry', 'inquiries')} unread, the oldest ${count(iq.oldestUnreadDays, 'day')} old.`);
  }
  const rank = { watch: 0, good: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

// ---------- What to do next ----------
function recommendationsOf(r) {
  const out = [];
  const add = (area, text, prompt = null) => out.push({ area, text, prompt });
  const { revenue: rev, appointments: ap, patients: pa, stock: st, inquiries: iq } = r;

  if (rev.open.over60.amount > 0) {
    const names = rev.open.debtors.slice(0, 2).map((x) => `${x.name} (${peso(x.amount)})`);
    add('revenue', `Follow up the ${count(rev.open.over60.count, 'bill')} older than 60 days (${peso(rev.open.over60.amount)}), starting with ${listOf(names)}.`, 'EOD Bills & Revenue');
  } else if (rev.open.balance > 0 && rev.year.rate < COLLECTION_GOAL) {
    add('revenue', `Collect at checkout: ${peso(rev.open.balance)} is open on ${count(rev.open.count, 'bill')}, and the collection rate (${rev.year.rate}%) is under the ${COLLECTION_GOAL}% goal.`, 'EOD Bills & Revenue');
  }
  if (ap.stalePending || ap.pendingAhead) {
    add('appointments', `Confirm the ${count(ap.pendingAhead, 'pending booking')} so patients get their reminder${ap.stalePending ? ` (${ap.stalePending} waiting over 2 days)` : ''}.`, 'Morning Front-Desk Briefing');
  }
  if (ap.noShowRate >= 10 && ap.status.completed + ap.status.no_show >= 5) {
    add('appointments', `Cut no-shows (${ap.noShowRate}%): call patients the day before, on top of the 24-hour reminder email.`);
  }
  if (ap.unclosed) add('appointments', `Close the ${count(ap.unclosed, 'past visit')} still open (mark completed or no-show) so the reports stay right.`);
  if (pa.lapsed) add('patients', `Run a check-up recall for the ${count(pa.lapsed, 'patient')} not seen in 6+ months${pa.lapsedNames.length ? `, such as ${listOf(pa.lapsedNames)}` : ''}.`);
  if (pa.neverBooked >= 3) add('patients', `Send a first-visit invitation to the ${count(pa.neverBooked, 'registered patient')} who never booked.`);
  if (ap.quietHours.length && ap.quietHours.length <= 6 && ap.busiestHours.length) {
    add('appointments', `Fill quiet hours (${listOf(ap.quietHours.slice(0, 3))}) by steering walk-ins and follow-ups there, away from the ${listOf(ap.busiestHours)} peak.`);
  }
  const topDent = r.dentists[0];
  if (topDent && r.dentists.length > 1 && topDent.share >= 50) {
    add('dentists', `Spread new bookings to the other dentists: ${topDent.name} carries ${topDent.share}% of visits.`);
  }
  if (st.out.length || st.lowNames.length) add('stock', `Restock ${listOf([...st.out, ...st.lowNames].slice(0, 3))} before they hold up treatment.`, 'Stock & Expiry Sweep');
  if (st.expired.length) add('stock', `Remove the expired ${listOf(st.expired.slice(0, 3))} from use.`);
  if (iq.unread) add('inquiries', `Reply to the ${count(iq.unread, 'unread inquiry', 'unread inquiries')}: each one is a possible new patient.`, 'Inquiry Triage');
  const topSvc = r.services[0];
  if (topSvc && r.services.length > 1 && topSvc.revenueShare >= 40) {
    add('services', `Promote the next services after ${topSvc.name} (${listOf(r.services.slice(1, 3).map((s) => s.name))}) so revenue doesn't depend on one treatment.`);
  }
  return out;
}

// =====================================================================
// Understanding the question
// =====================================================================

const PLAYBOOK_NAMES = new Set([
  'morning front-desk briefing',
  'conflict & reschedule helper',
  'stock & expiry sweep',
  'inquiry triage',
  'eod bills & revenue',
]);

/** Asking Robi to change or move something: never an analysis question. */
const DO_RE =
  /\b(add|create|delete|remove|update|edit|confirm|approve|send|restock|reschedule|register|retry|adjust|draft|export|download|print|click|press|tap|navigate|go to|take me|switch to|open the|open my|cancel (?:the|this|that|her|his|their|all|it)|book (?:a|an|me|her|him|them)|record (?:a|the)|mark (?:it|the|this|that|as)|reply to|email (?:the|her|him|them))\b/;
const EXPLAIN_RE =
  /\b(what(?:'s| is| are| does| do)|explain|meaning|means?|define|definition|stand for|how (?:is|are|do you|does it|do we) (?:it |that |this )?(?:calculated|computed|measured|worked out|counted|derived)|calculated|computed|formula)\b/;
const REVIEW_RE =
  /\b(business review|executive summary|exec summary|big picture|health check|state of (?:the )?(?:clinic|business)|overall (?:performance|picture|analysis|summary|review)|full (?:report|analysis|review)|analy[sz]e (?:everything|all|the (?:whole |entire )?(?:dashboard|clinic|business|data)|our (?:data|business|clinic)|the numbers)|how (?:is|are|was|were) (?:the clinic|the business|our clinic|our business|business|we|things) (?:doing|going|performing)|how did we do|how(?:'s| is) business|business (?:performance|health|insights?|analytics|analysis))\b/;
const ANALYZE_RE =
  /\b(analy[sz]\w*|insights?|trends?|trending|breakdown|break (?:it )?down|deep dive|dig into|performance|performing|report|review|stats|statistics|metrics|kpis?|stand(?:s)? out|highlights?|summar(?:y|ize|ise)|overview|tell me about|how (?:are|is|did|were|was) .{0,30}\b(?:doing|going|performing|perform|looking|trending))\b/;
const TOUR_RE =
  /\b(explain|walk me through|tour|guide me|describe|what am i looking at|what(?:'s| is| does) (?:on |in )?(?:this|the) (?:page|view|screen|dashboard|tab)(?: show| mean)?|how (?:do i|to) read)\b/;
const HERE_RE = /\b(this (?:page|view|screen|tab|section|dashboard)|here|on (?:my|the) screen)\b/;
const DASH_RE = /\b(dashboard|admin (?:page|panel)|every (?:view|page|tab|card|number)|everything|all (?:the )?(?:views|pages|tabs|cards|numbers))\b/;
const FORECAST_RE =
  /\b(forecast\w*|projection|projected|project|predict\w*|on (?:track|pace)|run[- ]?rate|end of (?:the )?month|month[- ]end|next month|expect(?:ed)?|outlook|pipeline|run(?:ning)? out(?: soon)?|deplet\w*|stock[- ]?out)\b/;
const COMPARE_RE = /\b(compare\w*|comparison|versus|vs\.?|month[- ]over[- ]month|against last|than last|year[- ]over[- ]year)\b/;
const DRIVERS_RE = /\b(why|what caused|causes?d?|reasons?|drivers?|driving|factors?|contribut\w*|behind the (?:drop|dip|rise|increase|decrease|change|jump|fall))\b/;
const RECOMMEND_RE =
  /\b(recommend\w*|suggest\w*|advi[cs]e|what should (?:we|i)|what (?:can|could) (?:we|i) do|how (?:can|could|do|should) (?:we|i) (?:improve|increase|grow|boost|raise|reduce|lower|cut|get|fix|attract|keep|fill)|action (?:items?|plan)|next steps?|opportunit\w*|priorit\w*|focus on|where to focus|strateg\w*)\b/;
const RANK_RE = /\b(which|who|what)\b.*\b(busiest|top|best|most|highest|lowest|least|leading|worst|growing|declining|slowest|fastest)\b/;
const QUICK_RE = /\b(who owes|how (?:many|much)|what(?:'s| is| was| were) (?:our|the|my) (?:total |)(?:revenue|income|sales|collections?|billing|number))\b/;

const AREAS = [
  ['revenue', /\b(revenue|sales|income|earnings|cash ?flow|collect\w*|billing|billed|money|financ\w*|profit\w*|payments?|receivables?|owes?|owed|owing|unpaid|outstanding|balances?|aging|ageing|invoices?)\b/],
  ['stock', /\b(stock|inventory|supplies|supply|expir\w*|reorder)\b/],
  ['inquiries', /\b(inquir\w*|enquir\w*|leads?|contact form)\b/],
  ['dentists', /\b(dentists?|doctors?|providers?|productivity|workload)\b/],
  ['services', /\b(services?|treatments?|procedures?|service mix|offerings?)\b/],
  ['patients', /\b(patients?|retention|returning|recall|lapsed|loyal\w*|acquisition|demographics?|ages?|customers?)\b/],
  ['appointments', /\b(appointments?|bookings?|visits?|schedul\w*|demand|no[- ]?shows?|cancell?ations?|peak|busiest|busy|quiet|hours|walk[- ]?ins?|utili[sz]ation|capacity|chair)\b/],
];
const areaOf = (q) => AREAS.find(([, re]) => re.test(q))?.[0] || '';

const VIEWS = [
  ['overview', /\b(today(?:'s)? (?:view|page|tab|desk)|today view|overview|front desk)\b/],
  ['appointments', /\bappointments? (?:view|page|tab|list|table)\b/],
  ['patients', /\bpatients? (?:view|page|tab|list|directory)\b/],
  ['inquiries', /\binquir(?:y|ies) (?:view|page|tab|inbox)\b/],
  ['revenue', /\brevenue (?:view|page|tab)\b|\brevenue (?:&|and) sales\b/],
  ['bills', /\bbills? (?:view|page|tab)\b|\bbills (?:&|and) payments\b/],
  ['stock', /\b(?:stock|inventory) (?:view|page|tab)\b/],
  ['analytics', /\banalytics(?: (?:view|page|tab|dashboard))?\b/],
];
const viewOf = (q) => VIEWS.find(([, re]) => re.test(q))?.[0] || '';

// ---------- Every metric on the dashboard, explained ----------
const METRICS = [
  {
    key: 'collectionRate',
    re: /\bcollection (?:rate|ratio|percent\w*)\b/,
    label: 'Collection rate',
    where: 'Revenue view, the “Collection rate” card',
    value: (r) => `${r.revenue.year.rate}%`,
    scope: (r) => r.window.label,
    meaning: 'the share of what the clinic billed that has actually been paid',
    formula: (r) => `collected revenue ÷ gross billed sales × 100 = ${peso(r.revenue.year.collected)} ÷ ${peso(r.revenue.year.billed)}`,
    read: (r) =>
      r.revenue.year.rate >= COLLECTION_GOAL
        ? `Healthy: at or above the usual ${COLLECTION_GOAL}% goal.`
        : `Below the usual ${COLLECTION_GOAL}% goal: ${peso(r.revenue.open.balance)} is still owed on ${count(r.revenue.open.count, 'open bill')}. Collecting at checkout and following up old bills lifts it fastest.`,
  },
  {
    key: 'outstanding',
    re: /\b(outstanding(?: balance)?|owed|owing|receivables?|unpaid balance|open bills?)\b/,
    label: 'Outstanding balance',
    where: 'Revenue view (“Outstanding balance”), the Today view’s “Unpaid” figure and the Bills view',
    value: (r) => peso(r.revenue.open.balance),
    scope: () => 'all open bills',
    meaning: 'money patients still owe on unpaid or part-paid bills',
    formula: (r) => `the sum of the balances on ${count(r.revenue.open.count, 'open bill')}`,
    read: (r) =>
      `By age: ${r.revenue.open.aging.filter((a) => a.count).map((a) => `${a.label} ${peso(a.amount)}`).join(', ') || 'none open'}. The older a bill, the less likely it is paid. (The Revenue card counts only bills raised in the period shown.)`,
  },
  {
    key: 'grossBilled',
    re: /\b(gross billed|billed sales|gross sales|billed)\b/,
    label: 'Gross billed sales',
    where: 'Revenue view, “Gross billed sales”, and the Analytics “Revenue vs billed sales” chart',
    value: (r) => peso(r.revenue.year.billed),
    scope: (r) => r.window.label,
    meaning: 'the total value of every bill raised, paid or not (cancelled bills left out)',
    formula: (r) => `the sum of bill totals: ${count(r.revenue.year.bills.total, 'bill')}`,
    read: (r) => `Billed shows the work done; collected shows the cash in. The gap between them (${peso(Math.max(0, r.revenue.year.billed - r.revenue.year.collected))}) is money still to come.`,
  },
  {
    key: 'collected',
    re: /\b(collected (?:revenue|cashflow|cash)|collections?|cash ?flow)\b/,
    label: 'Collected revenue',
    where: 'Revenue and Analytics views, and the Today view’s “Collected” card',
    value: (r) => peso(r.revenue.year.collected),
    scope: (r) => r.window.label,
    meaning: 'money actually received: every payment recorded (payments on cancelled bills left out)',
    formula: () => 'the sum of payments.amount by payment date (Manila time)',
    read: (r) => `${r.period.thisMonthName} so far: ${peso(r.revenue.mtd)}, ${changeWords(r.revenue.mtd, r.revenue.lastSame, peso)} for the same days of ${r.period.lastMonthName}.`,
  },
  {
    key: 'avgBill',
    re: /\b(average (?:bill|invoice|ticket|sale)|avg\.? (?:bill|invoice|ticket))\b/,
    label: 'Average bill',
    where: 'Revenue view (“Avg invoice” under Collection rate) and the Today view’s “Average bill” card',
    value: (r) => peso(r.revenue.year.avgBill),
    scope: (r) => r.window.label,
    meaning: 'what a typical bill is worth',
    formula: (r) => `gross billed ÷ number of bills = ${peso(r.revenue.year.billed)} ÷ ${r.revenue.year.bills.total}`,
    read: (r) => `Revenue grows with more visits or a higher average bill. Collected revenue per completed visit is ${peso(r.revenue.perVisit)}.`,
  },
  {
    key: 'uniquePatients',
    re: /\bunique patients?\b/,
    label: 'Unique patients',
    where: 'Analytics view, “Unique patients” card and the “Patients & appointments” chart',
    value: (r) => String(r.patients.unique12),
    scope: (r) => r.window.label,
    meaning: 'how many different people had a visit (walk-ins counted by name), cancelled visits left out',
    formula: () => 'distinct patients across the period’s visits',
    read: (r) => `Each one came ${r.patients.visitsPerPatient.toFixed(1)} times on average. More visits per patient means treatments are being followed through.`,
  },
  {
    key: 'statusMix',
    re: /\b(status mix|appointment status(?:es)?|statuses)\b/,
    label: 'Appointment status mix',
    where: 'Analytics view, the donut chart',
    value: (r) => `${r.appointments.total} bookings`,
    scope: (r) => r.window.label,
    meaning:
      'how bookings ended up: Completed (seen), Confirmed (coming), Pending (waiting for the clinic to confirm), Cancelled, and No-show (didn’t come)',
    formula: (r) => {
      const s = r.appointments.status;
      return `Completed ${s.completed}, Confirmed ${s.confirmed}, Pending ${s.pending}, Cancelled ${s.cancelled}, No-show ${s.no_show}`;
    },
    read: (r) => `${r.appointments.completionShare}% completed. Cancelled and no-show together are ${pct(r.appointments.status.cancelled + r.appointments.status.no_show, r.appointments.total)}%: chair time the clinic lost.`,
  },
  {
    key: 'noShowRate',
    re: /\bno[- ]?shows?(?: rate)?\b/,
    label: 'No-show rate',
    where: 'Analytics view (No-show slice of the status mix)',
    value: (r) => `${r.appointments.noShowRate}%`,
    scope: (r) => r.window.label,
    meaning: 'of the patients who were due, the share who didn’t come',
    formula: (r) => `no-shows ÷ (completed + no-shows) = ${r.appointments.status.no_show} ÷ ${r.appointments.status.completed + r.appointments.status.no_show}`,
    read: (r) =>
      r.appointments.noShowRate >= 10
        ? 'High: most clinics aim to stay under 10%. A call the day before, on top of the reminder email, usually brings it down.'
        : 'Under the 10% most clinics aim for.',
  },
  {
    key: 'cancelRate',
    re: /\b(cancell?ation(?: rate)?s?|cancel rate)\b/,
    label: 'Cancellation rate',
    where: 'Analytics view (Cancelled slice of the status mix)',
    value: (r) => `${r.appointments.cancelRate}%`,
    scope: (r) => r.window.label,
    meaning: 'the share of all bookings that were cancelled',
    formula: (r) => `cancelled ÷ all bookings = ${r.appointments.status.cancelled} ÷ ${r.appointments.total}`,
    read: (r) => (r.appointments.cancelRate >= 10 ? 'Worth watching: offering to reschedule on the spot keeps the patient.' : 'Low.'),
  },
  {
    key: 'completionRate',
    re: /\b(completion rate|completed rate|show rate|attendance)\b/,
    label: 'Completion share',
    where: 'Analytics view (Completed slice of the status mix)',
    value: (r) => `${r.appointments.completionShare}%`,
    scope: (r) => r.window.label,
    meaning: 'the share of bookings that ended as a completed visit',
    formula: (r) => `completed ÷ all bookings = ${r.appointments.status.completed} ÷ ${r.appointments.total}`,
    read: () => 'Bookings still to come (pending or confirmed) count in the total, so it rises as the month’s visits happen.',
  },
  {
    key: 'peakHours',
    re: /\b(peak (?:clinic )?hours?|busiest (?:hours?|times?)|busy hours?|quiet hours?)\b/,
    label: 'Peak clinic hours',
    where: 'Analytics view, “Peak clinic hours”',
    value: (r) => (r.appointments.busiestHours.length ? listOf(r.appointments.busiestHours) : 'no bookings yet'),
    scope: (r) => r.window.label,
    meaning: 'bookings by start hour, 8 AM to 6 PM Manila time, cancelled ones left out',
    formula: (r) => r.appointments.hours.map((h) => `${h.label} ${h.count}`).join(', '),
    read: (r) =>
      r.appointments.quietHours.length
        ? `${listOf(r.appointments.quietHours.slice(0, 4))} had no bookings: good slots for walk-ins and follow-ups.`
        : 'Every hour has bookings.',
  },
  {
    key: 'chairTime',
    re: /\b(chair time|chair utili[sz]ation|utili[sz]ation|capacity)\b/,
    label: 'Chair time today',
    where: 'Today view, “Chair time today”',
    value: (r) => `${r.today.chairPct}% booked`,
    scope: () => 'today, 8 AM – 6 PM',
    meaning: 'how much of each dentist’s clinic day is booked with visits',
    formula: (r) => `booked minutes ÷ (dentists × clinic minutes); about ${r.today.chairFreeHours} dentist-hours are still free`,
    read: (r) => (r.today.chairPct < 50 ? 'Plenty of room for walk-ins today.' : r.today.chairPct >= 85 ? 'Nearly full: send walk-ins to the dentist with the next gap.' : 'A steady day with some room.'),
  },
  {
    key: 'daySoFar',
    re: /\bday so far\b/,
    label: 'Day so far',
    where: 'Today view, “Day so far”',
    value: (r) => `${peso(r.revenue.today.collected)} collected`,
    scope: () => 'today',
    meaning: 'money collected and billed today, visits done out of those planned, and the last 7 days’ takings as bars',
    formula: (r) => `collected ${peso(r.revenue.today.collected)}, billed ${peso(r.revenue.today.billed)}, ${r.today.done} of ${r.today.planned} planned visits done`,
    read: () => 'The bars compare each of the last 7 days, today highlighted.',
  },
  {
    key: 'weekTrends',
    re: /\b(last 7 days|prior 7 days|week(?:ly)? (?:trends?|cards?|figures?))\b/,
    label: 'Last 7 days cards',
    where: 'Today view, the four cards under the greeting',
    value: (r) => r.today.trends.map((t) => `${t.label} ${t.display}`).join(', '),
    scope: () => 'the last 7 days, today included',
    meaning: 'collected money, visits (cancelled and no-show left out), new patient accounts, and the average bill',
    formula: (r) => r.today.trends.map((t) => `${t.label}: ${t.delta}`).join('; '),
    read: () => 'Each card compares the last 7 days with the 7 days before, a rolling window rather than a calendar week.',
  },
  {
    key: 'vsPrior',
    re: /\b(vs\.? prior|versus prior|% vs|delta|(?:green|red) (?:arrows?|pills?|badges?|numbers?)|percent(?:age)? (?:on|next to|beside) (?:the )?cards?|1600%|what does new mean)\b/,
    label: 'The “vs prior” change on the KPI cards',
    where: 'Analytics and Revenue views, under each KPI',
    value: (r) =>
      `appointments ${r.revenue.year.deltas.appointments.label}, collected ${r.revenue.year.deltas.collected.label}, billed ${r.revenue.year.deltas.billed.label}`,
    scope: (r) => r.window.label,
    meaning: 'how the newer half of the period shown compares with the older half',
    formula: () => 'With Months (12 months), the latest 6 months against the 6 before: (newer − older) ÷ older × 100. “New” means the older half had none.',
    read: () => 'A very large percentage usually means the older half had very little data, not that the clinic grew that much.',
  },
  {
    key: 'treatments',
    re: /\b(treatments? (?:card|mix)|treatment mix|most common treatments?|top treatments?|most requested)\b/,
    label: 'Treatments',
    where: 'Today view (“Treatments”, last 30 days) and Analytics (“Most common treatments”, period shown)',
    value: (r) => (r.services[0] ? `${r.services[0].name} leads` : 'no visits yet'),
    scope: (r) => r.window.label,
    meaning: 'visits per treatment, cancelled ones left out',
    formula: (r) => r.services.slice(0, 5).map((s) => `${s.name} ${s.visits}`).join(', '),
    read: (r) => `Last 30 days on the Today card: ${r.today.mix.map((m) => `${m.label} ${m.value}`).join(', ') || 'none'}.`,
  },
  {
    key: 'stockLevels',
    re: /\b(stock (?:levels?|alerts?|health)|low or out of stock|supply health)\b/,
    label: 'Stock levels',
    where: 'Analytics (“Stock levels”), the Today view’s “Stock alerts” and the Stock view',
    value: (r) => `${r.stock.lowOrOut} low or out of ${r.stock.total}`,
    scope: () => 'now',
    meaning: 'items at or below their minimum quantity; out of stock means none left',
    formula: (r) => `${r.stock.healthy} of ${r.stock.total} items are above minimum and in date (${r.stock.healthPct}%)`,
    read: (r) =>
      r.stock.lowNames.length || r.stock.out.length
        ? `Act on: ${listOf([...r.stock.out, ...r.stock.lowNames].slice(0, 4))}.`
        : 'Nothing needs restocking.',
  },
  {
    key: 'topServices',
    re: /\b(top services?|service revenue|revenue by (?:service|treatment))\b/,
    label: 'Top services',
    where: 'Revenue view, “Top services”',
    value: (r) => (r.services[0] ? `${r.services[0].name} (${peso(r.services[0].revenue)})` : 'none yet'),
    scope: (r) => r.window.label,
    meaning: 'estimated treatment value per service, with its visit count in brackets',
    formula: () => 'visits (cancelled left out) × the service’s list price. It is an estimate, not payments.',
    read: (r) => r.services.slice(0, 3).map((s) => `${s.name} ${s.revenueShare}%`).join(', ') + ' of the estimated total.',
  },
  {
    key: 'dentistPerformance',
    re: /\b(dentist performance|revenue by dentist|dentist revenue|top dentists?)\b/,
    label: 'Dentist performance',
    where: 'Revenue view, “Dentist performance”',
    value: (r) => (r.dentists[0] ? `${r.dentists[0].name} leads (${peso(r.dentists[0].revenue)})` : 'none yet'),
    scope: (r) => r.window.label,
    meaning: 'estimated treatment value and visits per dentist',
    formula: () => 'each dentist’s visits (cancelled left out) × the service’s list price',
    read: (r) => r.dentists.slice(0, 4).map((x) => `${x.name} ${x.share}% of visits`).join(', ') + '.',
  },
  {
    key: 'paymentMethods',
    re: /\b(payment methods?|payment mix|how (?:do )?patients pay)\b/,
    label: 'Payment methods',
    where: 'Revenue view, the “Payment methods” donut',
    value: (r) => (r.revenue.methods[0] ? `${r.revenue.methods[0].method} leads (${r.revenue.methods[0].share}%)` : 'no payments yet'),
    scope: (r) => r.window.label,
    meaning: 'how collected money was paid',
    formula: (r) => r.revenue.methods.map((m) => `${m.method} ${peso(m.amount)} (${m.share}%)`).join(', ') || 'none',
    read: () => 'Digital methods (GCash, card, bank transfer) are quicker to reconcile than cash.',
  },
  {
    key: 'newPatients',
    re: /\bnew patients?\b/,
    label: 'New patients',
    where: 'Today view (“New patients”, last 7 days)',
    value: (r) => `${r.patients.newMtd} this month`,
    scope: (r) => `${r.period.thisMonthName} so far`,
    meaning: 'patient accounts created',
    formula: (r) => r.patients.months.map((m) => `${m.label} ${m.count}`).join(', '),
    read: (r) => `${changeWords(r.patients.newMtd, r.patients.newLastSame)} for the same days last month.`,
  },
  {
    key: 'returningRate',
    re: /\b(returning (?:patients?|rate)|retention(?: rate)?|repeat (?:patients?|visits?|rate))\b/,
    label: 'Returning-patient rate',
    where: 'worked out from the Appointments and Patients data',
    value: (r) => `${r.patients.returningRate}%`,
    scope: () => 'all time',
    meaning: 'of the patients treated at least once, the share who came back for another completed visit',
    formula: (r) => `patients with 2+ completed visits ÷ patients with 1+ = ${r.patients.returning} ÷ ${r.patients.treated}`,
    read: (r) => `${count(r.patients.lapsed, 'patient')} last came over 6 months ago with nothing booked: a recall would bring them back.`,
  },
  {
    key: 'leadTime',
    re: /\b(lead time|how far (?:ahead|in advance)|days ahead|book(?:ing)? ahead)\b/,
    label: 'Booking lead time',
    where: 'worked out from the Appointments data',
    value: (r) => (r.appointments.leadDays == null ? 'no online bookings yet' : `${r.appointments.leadDays.toFixed(1)} days`),
    scope: (r) => r.window.label,
    meaning: 'how far ahead patients book online (the median, so a few far-off bookings don’t skew it)',
    formula: () => 'visit time − booking time, for online bookings',
    read: () => 'Short lead times mean patients book when they need care now; keep same-week slots open.',
  },
  {
    key: 'walkIns',
    re: /\bwalk[- ]?in (?:share|rate|ratio|percent\w*)\b/,
    label: 'Walk-in share',
    where: 'worked out from the Appointments data',
    value: (r) => `${r.appointments.walkInShare}%`,
    scope: (r) => r.window.label,
    meaning: 'the share of visits that were walk-ins rather than online bookings',
    formula: (r) => `walk-ins ÷ visits = ${r.appointments.walkIns} ÷ ${r.appointments.visits}`,
    read: () => 'Walk-ins fill gaps but are hard to plan for; online booking spreads the load.',
  },
  {
    key: 'inquiryConversion',
    re: /\b(reply rate|response rate|inquiry conversion|conversion rate|lead conversion)\b/,
    label: 'Inquiry reply and conversion',
    where: 'Inquiries view',
    value: (r) => `${r.inquiries.replyRate}% replied, ${r.inquiries.conversionRate}% became patients`,
    scope: () => 'all inquiries',
    meaning: 'how many contact-form messages got a reply, and how many senders went on to book',
    formula: (r) => `replied ÷ inquiries = ${r.inquiries.replied} ÷ ${r.inquiries.total}; converted = senders whose email matches a patient with a visit (${r.inquiries.converted})`,
    read: (r) => (r.inquiries.unread ? `${r.inquiries.unread} still unread: a quick reply is the cheapest way to win a new patient.` : 'Every inquiry has been read.'),
  },
];
const metricOf = (q) => METRICS.find((m) => m.re.test(q)) || null;

// ---------- Quick facts: "how much did we collect last month?" ----------
const FACTS = [
  ['owed', /\b(owes?|owed|owing|outstanding|unpaid|receivables?|balances?)\b/],
  ['billed', /\b(bill(?:ed)?|invoic\w*)\b/],
  ['collected', /\b(revenue|income|sales|collect\w*|earn\w*|made|make|money|cash|paid|payments?)\b/],
  ['noShows', /\bno[- ]?shows?\b/],
  ['cancelled', /\bcancell?\w*/],
  ['walkIns', /\bwalk[- ]?ins?\b/],
  ['completed', /\bcompleted\b/],
  ['newPatients', /\b(new (?:patients?|sign[- ]?ups?|accounts?|registrations?)|sign(?:ed)?[- ]?ups?)\b/],
  ['nonReturning', /\b(not returned|haven'?t returned|have not returned|did not return|didn'?t return|non[- ]?returning|one[- ]?time|lapsed|never returned)\b/],
  ['inquiries', /\b(inquir\w*|enquir\w*)\b/],
  ['visits', /\b(appointments?|bookings?|visits?|patients? (?:came|seen|visited))\b/],
  ['patients', /\bpatients?\b/],
];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The period a question names, with the period it is fairly compared with. */
function periodFor(q, today) {
  const thisMonth = monthOf(today);
  if (/\btoday\b/.test(q)) {
    return { key: 'today', from: today, to: today, label: 'today', prev: { from: addDays(today, -7), to: addDays(today, -7), label: `last ${DAY_NAMES[weekday(today)]}` } };
  }
  if (/\byesterday\b/.test(q)) {
    const y = addDays(today, -1);
    return { key: 'yesterday', from: y, to: y, label: 'yesterday', prev: { from: addDays(y, -7), to: addDays(y, -7), label: `the ${DAY_NAMES[weekday(y)]} before` } };
  }
  if (/\b(this week|past week|last 7 days)\b/.test(q)) {
    const from = addDays(today, -6);
    return { key: 'week', from, to: today, label: 'the last 7 days', prev: { from: addDays(from, -7), to: addDays(today, -7), label: 'the 7 days before' } };
  }
  if (/\blast week\b/.test(q)) {
    const end = addDays(today, -7);
    const from = addDays(end, -6);
    return { key: 'week', from, to: end, label: `${spanLabel(from, end)}`, prev: { from: addDays(from, -7), to: addDays(end, -7), label: 'the 7 days before' } };
  }
  if (/\b(last 30 days|past 30 days|past month)\b/.test(q)) {
    const from = addDays(today, -29);
    return { key: '30', from, to: today, label: 'the last 30 days', prev: { from: addDays(from, -30), to: addDays(today, -30), label: 'the 30 days before' } };
  }
  if (/\b(this year|year to date|ytd)\b/.test(q)) {
    const from = `${today.slice(0, 4)}-01-01`;
    const py = String(Number(today.slice(0, 4)) - 1);
    return { key: 'year', from, to: today, label: `${today.slice(0, 4)} so far`, prev: { from: `${py}-01-01`, to: `${py}${today.slice(4)}`, label: `the same days of ${py}` } };
  }
  if (/\blast year\b/.test(q)) {
    const y = String(Number(today.slice(0, 4)) - 1);
    const py = String(Number(y) - 1);
    return { key: 'lastyear', from: `${y}-01-01`, to: `${y}-12-31`, label: y, prev: { from: `${py}-01-01`, to: `${py}-12-31`, label: py } };
  }
  const named = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`).test(q));
  let key = '';
  if (/\b(last|previous) month\b/.test(q)) key = shiftMonth(thisMonth, -1);
  else if (named >= 0) {
    key = `${today.slice(0, 4)}-${String(named + 1).padStart(2, '0')}`;
    if (key > thisMonth) key = shiftMonth(key, -12);
  }
  if (key && key !== thisMonth) {
    const prevKey = shiftMonth(key, -1);
    return { key: 'month', from: `${key}-01`, to: monthEnd(key), label: monthName(key), prev: { from: `${prevKey}-01`, to: monthEnd(prevKey), label: monthName(prevKey) } };
  }
  const lastKey = shiftMonth(thisMonth, -1);
  const sameDay = `${lastKey}-${String(Math.min(Number(today.slice(8, 10)), monthDays(lastKey))).padStart(2, '0')}`;
  return {
    key: 'mtd',
    from: `${thisMonth}-01`,
    to: today,
    label: `${monthName(thisMonth)} so far`,
    prev: { from: `${lastKey}-01`, to: sameDay, label: `the same days of ${monthName(lastKey)}` },
  };
}

// =====================================================================
// Intents
// =====================================================================

/**
 * What a question asks of the analyst, or null when it isn't one:
 * { kind: 'fact' | 'metric' | 'forecast' | 'compare' | 'drivers' | 'recommend'
 *         | 'explain-view' | 'review' | 'area', area?, metric?, view?, fact? }
 * `view`: the dashboard view on screen ('revenue'), for "this page".
 */
export function analyticsIntent(question, { view = '' } = {}) {
  const q = String(question || '')
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'");
  if (!q || DO_RE.test(q) || PLAYBOOK_NAMES.has(q.replace(/[?.!\s]+$/, ''))) return null;
  const area = areaOf(q);
  const metric = metricOf(q);
  const viewKey = viewOf(q);
  const here = HERE_RE.test(q);

  // "What does the vs prior pill mean?", "how is collection rate calculated?"
  if (metric && EXPLAIN_RE.test(q) && !RECOMMEND_RE.test(q)) return { kind: 'metric', metric: metric.key };
  if (RECOMMEND_RE.test(q)) return { kind: 'recommend', area };
  if (FORECAST_RE.test(q) && (!area || area === 'revenue' || area === 'appointments' || area === 'stock')) return { kind: 'forecast', area };
  if (DRIVERS_RE.test(q) && (area === 'revenue' || area === 'appointments' || area === 'patients')) return { kind: 'drivers', area };
  if (COMPARE_RE.test(q)) return { kind: 'compare', area };
  if (TOUR_RE.test(q) && !metric && (viewKey || here || DASH_RE.test(q))) {
    return { kind: 'explain-view', view: viewKey || (here ? view : '') };
  }
  if (QUICK_RE.test(q)) {
    const fact = FACTS.find(([, re]) => re.test(q))?.[0];
    // Today's visits and walk-ins have their own list answers (the schedule, the walk-in queue).
    if (fact && !(/\btoday\b/.test(q) && (fact === 'visits' || fact === 'walkIns'))) return { kind: 'fact', fact };
  }
  // A metric named on its own ("collection rate?", "top services").
  if (metric && !ANALYZE_RE.test(q) && q.split(/\s+/).length <= 5) return { kind: 'metric', metric: metric.key };
  if (REVIEW_RE.test(q)) return { kind: 'review' };
  // "Which dentist is the busiest?", "what service is growing?": that area's analysis.
  if (area && RANK_RE.test(q)) return { kind: 'area', area };
  if (ANALYZE_RE.test(q)) {
    if (area) return { kind: 'area', area };
    // "Give me insights", "analyze this page": the view on screen, or the whole clinic.
    if (here || /\b(insights?|analy[sz]\w*|stand(?:s)? out|highlights?)\b/.test(q)) {
      return view && VIEW_AREA[view] ? { kind: 'area', area: VIEW_AREA[view], view } : { kind: 'review' };
    }
  }
  return null;
}

/** The analysis each dashboard view stands for. */
const VIEW_AREA = {
  overview: 'today',
  appointments: 'appointments',
  patients: 'patients',
  inquiries: 'inquiries',
  revenue: 'revenue',
  bills: 'revenue',
  stock: 'stock',
  analytics: 'analytics',
};

// =====================================================================
// Answers
// =====================================================================
const bullets = (lines) => lines.filter(Boolean).map((l) => `• ${l}`).join('\n');
/** The one next step for an area (the findings themselves are already in the bullets). */
const takeaway = (r, area) => {
  const rec = r.recommendations.find((x) => !area || x.area === area);
  if (rec) return `Next step: ${rec.text.charAt(0).toLowerCase()}${rec.text.slice(1)}`;
  const watch = r.findings.find((f) => f.tone === 'watch' && (!area || f.area === area));
  return watch ? watch.text : '';
};
const suggest = (...items) => items.filter(Boolean).slice(0, 3);
const S = {
  review: { label: 'Business review', prompt: 'Business review' },
  revenue: { label: 'Revenue analysis', prompt: 'Analyze revenue' },
  appointments: { label: 'Appointments analysis', prompt: 'Analyze appointments' },
  patients: { label: 'Patient analysis', prompt: 'Analyze patients' },
  dentists: { label: 'Dentist performance', prompt: 'Analyze dentist performance' },
  services: { label: 'Service mix', prompt: 'Analyze services' },
  stock: { label: 'Stock analysis', prompt: 'Analyze stock' },
  inquiries: { label: 'Inquiry analysis', prompt: 'Analyze inquiries' },
  forecast: { label: 'Forecast', prompt: 'Forecast this month' },
  compare: { label: 'Compare with last month', prompt: 'Compare this month vs last month' },
  recommend: { label: 'What should we do?', prompt: 'What should we focus on?' },
  tour: { label: 'Explain the dashboard', prompt: 'Explain the dashboard' },
  why: { label: 'Why did it change?', prompt: 'Why did revenue change?' },
};

function reviewReply(r) {
  const { revenue: rev, appointments: ap, patients: pa, stock: st, inquiries: iq, period } = r;
  const money = [
    `Collected **${peso(rev.mtd)}** in ${period.thisMonthName} so far, ${changeWords(rev.mtd, rev.lastSame, peso)} for the same days of ${period.lastMonthName} (${period.lastMonthName} closed at ${peso(rev.lastFull)}).`,
    rev.year.billed ? `Collection rate **${rev.year.rate}%** over the last 12 months; **${peso(rev.open.balance)}** owed on ${count(rev.open.count, 'open bill')}.` : '',
    rev.projection.daysGone >= 3 ? `On pace for about **${peso(rev.projection.projected)}** this month.` : '',
  ];
  const visits = [
    `**${count(ap.mtd, 'visit')}** this month so far, ${changeWords(ap.mtd, ap.lastSame)} for the same days last month.`,
    ap.status.completed + ap.status.no_show ? `No-show rate **${ap.noShowRate}%**, cancellations **${ap.cancelRate}%** (12 months).` : '',
    pa.treated ? `**${pa.returningRate}%** of treated patients came back; ${count(pa.newMtd, 'new patient')} this month${pa.lapsed ? `; ${pa.lapsed} due a recall` : ''}.` : '',
  ];
  const ops = [
    ap.busiestDays.length ? `Busiest on ${listOf(ap.busiestDays)} at ${listOf(ap.busiestHours)}.` : '',
    r.dentists[0] ? `${r.dentists[0].name} leads by estimated value (${peso(r.dentists[0].revenue)}, ${r.dentists[0].share}% of visits).` : '',
    r.services[0] ? `${r.services[0].name} is the top service (${r.services[0].revenueShare}% of estimated value).` : '',
    `Stock: ${st.lowOrOut} low or out of ${st.total}. Inquiries: ${iq.unread} unread.`,
  ];
  const recs = r.recommendations.slice(0, 3).map((x, i) => `${i + 1}. ${x.text}`);
  return [
    `**Business review, ${period.thisMonthName} ${period.today.slice(0, 4)}** (live dashboard data, Manila time)`,
    '**Money**',
    bullets(money),
    '**Patients & visits**',
    bullets(visits),
    '**Operations**',
    bullets(ops),
    recs.length ? '**What I’d do next**' : '',
    recs.join('\n'),
    'Ask me to go deeper on any area, forecast the month, or explain any number on the dashboard.',
  ]
    .filter(Boolean)
    .join('\n');
}

function areaReply(r, area) {
  const { revenue: rev, appointments: ap, patients: pa, stock: st, inquiries: iq, period } = r;
  switch (area) {
    case 'revenue':
      return [
        '**Revenue analysis** (live data)',
        bullets([
          `**This month so far:** ${peso(rev.mtd)} collected, ${changeWords(rev.mtd, rev.lastSame, peso)} for the same days of ${period.lastMonthName}. ${period.lastMonthName} closed at ${peso(rev.lastFull)}.`,
          `**Last 6 months (collected / billed):** ${rev.months.map((m) => `${m.label}${m.current ? ' (so far)' : ''} ${peso(m.collected)} / ${peso(m.billed)}`).join(' · ')}`,
          rev.best ? `**Best month:** ${rev.best.label}, ${peso(rev.best.collected)}.` : '',
          `**12 months:** ${peso(rev.year.billed)} billed, ${peso(rev.year.collected)} collected, a **${rev.year.rate}%** collection rate (goal ${COLLECTION_GOAL}%+).`,
          `**Average bill:** ${peso(rev.year.avgBill)} · **collected per completed visit:** ${peso(rev.perVisit)}.`,
          rev.methods.length ? `**Payment methods:** ${rev.methods.map((m) => `${m.method} ${m.share}%`).join(' · ')}.` : '',
          `**Owed:** ${peso(rev.open.balance)} on ${count(rev.open.count, 'open bill')}${rev.open.count ? `: ${rev.open.aging.filter((a) => a.count).map((a) => `${a.label} ${peso(a.amount)}`).join(', ')}` : ''}.`,
          rev.open.debtors.length ? `**Largest balances:** ${rev.open.debtors.slice(0, 3).map((x) => `${x.name} ${peso(x.amount)}`).join(', ')}.` : '',
          r.services.length ? `**By service (estimated, list price × visits):** ${r.services.slice(0, 3).map((s) => `${s.name} ${s.revenueShare}%`).join(', ')}.` : '',
        ]),
        takeaway(r, 'revenue') ? `**Takeaway:** ${takeaway(r, 'revenue')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'appointments':
      return [
        '**Appointments analysis** (live data)',
        bullets([
          `**This month so far:** ${count(ap.mtd, 'visit')}, ${changeWords(ap.mtd, ap.lastSame)} for the same days last month; ${ap.thisMonthBooked} booked for the whole month.`,
          `**Last 6 months:** ${ap.months.map((m) => `${m.label}${m.current ? '*' : ''} ${m.visits}`).join(' · ')} (* still running)`,
          `**How the ${ap.total} bookings of the last 12 months ended:** ${ap.status.completed} completed, ${ap.status.confirmed} confirmed, ${ap.status.pending} pending, ${ap.status.cancelled} cancelled, ${ap.status.no_show} no-show.`,
          `**No-show rate** ${ap.noShowRate}% · **cancellation rate** ${ap.cancelRate}% · **walk-ins** ${ap.walkInShare}% of visits.`,
          ap.busiestDays.length ? `**Busiest:** ${listOf(ap.busiestDays)}, ${listOf(ap.busiestHours)}${ap.quietHours.length ? ` · **no bookings at** ${listOf(ap.quietHours.slice(0, 4))}` : ''}.` : '',
          ap.leadDays != null ? `**Booking lead time:** patients book ${ap.leadDays.toFixed(1)} days ahead (median).` : '',
          `**Next 7 days:** ${count(ap.upcoming7, 'visit')} booked, ${ap.upcoming7Pending} still pending.`,
          ap.unclosed ? `**Data check:** ${count(ap.unclosed, 'past visit')} still marked pending or confirmed.` : '',
        ]),
        takeaway(r, 'appointments') ? `**Takeaway:** ${takeaway(r, 'appointments')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'patients':
      return [
        '**Patient analysis** (live data)',
        bullets([
          `**Registered:** ${pa.total} patients; **${pa.newMtd}** new this month, ${changeWords(pa.newMtd, pa.newLastSame)} for the same days last month.`,
          `**New per month:** ${pa.months.map((m) => `${m.label}${m.current ? '*' : ''} ${m.count}`).join(' · ')}`,
          `**Seen:** ${pa.unique12} different patients in 12 months, ${pa.visitsPerPatient.toFixed(1)} visits each; ${pa.active90} in the last 90 days.`,
          pa.treated ? `**Coming back:** ${pa.returningRate}% of treated patients had another completed visit (${pa.returning} of ${pa.treated}).` : '',
          `**Due a recall:** ${count(pa.lapsed, 'patient')} last seen over 6 months ago, nothing booked${pa.lapsedNames.length ? ` (e.g. ${listOf(pa.lapsedNames)})` : ''}.`,
          `**Never booked:** ${count(pa.neverBooked, 'registered patient')}.`,
          pa.agesKnown ? `**Ages:** ${pa.ageBands.map((b) => `${b.label} ${pct(b.count, pa.agesKnown)}%`).join(' · ')}.` : '',
        ]),
        takeaway(r, 'patients') ? `**Takeaway:** ${takeaway(r, 'patients')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'dentists':
      return [
        `**Dentist performance** (${r.window.label}; value is estimated at list price)`,
        bullets(
          r.dentists.slice(0, 6).map(
            (x) => `**${x.name}:** ${count(x.visits, 'visit')} (${x.share}%), ${peso(x.revenue)}, ${x.completed} completed, no-show ${x.noShowRate}%, ${x.upcoming7} in the next 7 days`
          )
        ) || '• No visits in this period yet.',
        takeaway(r, 'dentists') ? `**Takeaway:** ${takeaway(r, 'dentists')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'services': {
      const { growing, slowing } = r.servicesTrend;
      return [
        `**Service mix** (${r.window.label}; value is estimated at list price)`,
        bullets(r.services.slice(0, 6).map((s) => `**${s.name}:** ${count(s.visits, 'visit')} (${s.visitShare}%), ${peso(s.revenue)} (${s.revenueShare}% of value)`)) ||
          '• No visits in this period yet.',
        growing ? `• **Growing:** ${growing.name}, ${growing.recent} visits in the last 90 days vs ${growing.before} before.` : '',
        slowing ? `• **Slowing:** ${slowing.name}, ${slowing.recent} vs ${slowing.before}.` : '',
        takeaway(r, 'services') ? `**Takeaway:** ${takeaway(r, 'services')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'stock':
      return [
        '**Stock analysis** (live data)',
        bullets([
          `**Health:** ${st.healthy} of ${st.total} items fine (${st.healthPct}%).`,
          st.out.length ? `**Out of stock:** ${listOf(st.out)}.` : '',
          st.low.length ? `**Low:** ${st.low.slice(0, 6).join('; ')}.` : '',
          st.expired.length ? `**Expired:** ${listOf(st.expired)}.` : '',
          st.expiring.length ? `**Expiring within 30 days:** ${st.expiring.slice(0, 5).join('; ')}.` : '',
        ]),
        takeaway(r, 'stock') ? `**Takeaway:** ${takeaway(r, 'stock')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'inquiries':
      return [
        '**Inquiry analysis** (live data)',
        bullets([
          `**Total:** ${iq.total}; ${iq.mtd} this month, ${changeWords(iq.mtd, iq.lastSame)} for the same days last month.`,
          `**Unread:** ${iq.unread}${iq.unread ? `, the oldest ${count(iq.oldestUnreadDays, 'day')} old` : ''}.`,
          `**Replied:** ${iq.replyRate}% (${iq.replied} of ${iq.total}).`,
          `**Became patients:** ${iq.conversionRate}% of senders with an email (${iq.converted}) have a visit on record.`,
        ]),
        takeaway(r, 'inquiries') ? `**Takeaway:** ${takeaway(r, 'inquiries')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'today': {
      const t = r.today;
      return [
        '**Today, analysed**',
        bullets([
          `**Visits:** ${t.done} of ${t.planned} planned done; ${t.pending} waiting for confirmation; ${count(t.walkIns, 'walk-in')} (${t.walkInsWaiting} waiting).`,
          `**Money:** ${peso(r.revenue.today.collected)} collected, ${peso(r.revenue.today.billed)} billed today.`,
          `**Chair time:** ${t.chairPct}% of dentist hours booked, about ${t.chairFreeHours} dentist-hours free.`,
          `**Last 7 days vs the 7 before:** ${t.trends.map((x) => `${x.label} ${x.display} (${x.delta})`).join('; ')}.`,
          t.mix.length ? `**Treatments, last 30 days:** ${t.mix.map((m) => `${m.label} ${m.value}`).join(', ')}.` : '',
          `**Stock alerts:** ${r.stock.lowOrOut} low or out.`,
        ]),
        takeaway(r) ? `**Takeaway:** ${takeaway(r)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'analytics':
    default:
      return [
        `**Analytics view, analysed** (${r.window.label})`,
        bullets([
          `**Visits:** ${ap.visits} (cancelled left out) from ${r.patients.unique12} different patients; ${ap.mtd} this month so far, ${changeWords(ap.mtd, ap.lastSame)} for the same days last month.`,
          `**Money:** ${peso(rev.year.collected)} collected of ${peso(rev.year.billed)} billed (${rev.year.rate}%).`,
          `**Status mix:** ${ap.completionShare}% completed, ${ap.cancelRate}% cancelled, no-show rate ${ap.noShowRate}%.`,
          ap.busiestHours.length ? `**Peak hours:** ${listOf(ap.busiestHours)}${ap.quietHours.length ? `; none at ${listOf(ap.quietHours.slice(0, 3))}` : ''}.` : '',
          r.services[0] ? `**Most common treatment:** ${[...r.services].sort((a, b) => b.visits - a.visits)[0].name}.` : '',
          `**Stock:** ${st.lowOrOut} of ${st.total} low or out.`,
          `**The “vs prior” pills** compare the newer 6 months with the older 6 of the 12 shown.`,
        ]),
        takeaway(r) ? `**Takeaway:** ${takeaway(r)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
  }
}

function metricReply(r, key) {
  const m = METRICS.find((x) => x.key === key);
  if (!m) return null;
  return [
    `**${m.label}: ${m.value(r)}** (${m.scope(r)})`,
    `**What it means:** ${m.meaning}.`,
    `**How it’s worked out:** ${m.formula(r)}.`.replace(/\.\.$/, '.'),
    `**Where:** ${m.where}.`,
    `**Reading it:** ${m.read(r)}`,
  ].join('\n');
}

function forecastReply(r, area = '') {
  const { revenue: rev, appointments: ap, stock: st, period } = r;

  if (area === 'stock') {
    if (!st.depletion.length) {
      return [
        `**No supplies are currently projected to run out soon** (${st.total} items tracked).`,
        bullets([
          `All ${st.total} items are above their minimum stock levels${st.logsCount ? ` and have over 30 days of estimated runway based on ${st.logsCount} stock movement log(s)` : ''}.`,
          st.expiring.length ? `Expiring within 30 days: ${st.expiring.slice(0, 4).join('; ')}.` : '',
        ]),
        `_Data reliability: ${st.logsCount ? `Burn rate uses ${st.logsCount} movement log(s) over the last 90 days.` : 'No stock movement logs in the last 90 days, so this checks current quantity vs. minimum thresholds only.'}_`,
      ]
        .filter(Boolean)
        .join('\n');
    }
    const items = st.depletion.slice(0, 6).map((i) => {
      if (i.qty <= 0) return `**${i.name}:** out of stock (0 ${i.unit}, min ${i.min}) — reorder immediately.`;
      if (i.daysLeft != null) {
        return `**${i.name}:** ${i.qty} ${i.unit} left (~${i.daysLeft} days at ${i.dailyBurn}/day over the last 90 days; min ${i.min}).`;
      }
      return `**${i.name}:** ${i.qty} ${i.unit} left (at or below min ${i.min}; no recent usage log to compute daily burn).`;
    });
    return [
      `**Supply depletion outlook: ${count(st.depletion.length, 'item')} at risk of running out soon** (as of ${r.asOf}).`,
      bullets(items),
      `**Recommendation:** Prioritize restocking ${listOf(st.depletion.slice(0, 3).map((i) => i.name))} before chair schedules are disrupted.`,
      `_Method & reliability: ${st.logsCount ? `Estimated days left = current qty ÷ 90-day daily stock-out rate (${st.logsCount} movement log(s)). Sudden procedure spikes can shorten runway.` : 'No 90-day stock movement logs recorded yet; items are flagged by current quantity vs. minimum stock level.'}_`,
    ].join('\n');
  }

  if (area === 'appointments') {
    const p = ap.projection;
    const lines = [];
    if (p.daysGone >= 3) {
      lines.push(
        `**Appointment volume forecast: about ${count(p.projected, 'visit')} for ${period.thisMonthName}** (run-rate), and **around ${count(ap.next.avg, 'visit')} for ${monthName(ap.next.key)}**.`,
        bullets([
          `${period.thisMonthName} so far: ${count(ap.mtd, 'visit')} across ${p.daysGone} of ${p.daysAll} clinic days (${p.perDay.toFixed(1)}/day); ${count(p.stillBooked, 'visit')} already booked for the rest of the month.`,
          ap.next.basis.length
            ? `${monthName(ap.next.key)} estimate: ~${ap.next.avg} visits (range ${ap.next.low}–${ap.next.high}), based on the last ${ap.next.basis.length} full months (${ap.next.basis.map((b) => `${b.label} ${b.visits}`).join(', ')}). ${count(ap.next.booked, 'visit')} already on the books.`
            : 'Insufficient completed-month history to estimate next month reliably.',
          ap.noShowRate || ap.cancelRate
            ? `Expected attrition context (12m): ${ap.cancelRate}% cancellation rate and ${ap.noShowRate}% no-show rate.`
            : '',
        ])
      );
    } else {
      lines.push(
        `**It’s too early in ${period.thisMonthName} for a run-rate** (${p.daysGone} clinic day${p.daysGone === 1 ? '' : 's'} so far: ${count(ap.mtd, 'visit')}).`
      );
      if (ap.next.basis.length) {
        lines.push(
          `**${monthName(ap.next.key)} estimate:** around ${count(ap.next.avg, 'visit')} (range ${ap.next.low}–${ap.next.high}), with ${count(ap.next.booked, 'visit')} already booked.`
        );
      }
    }
    lines.push(
      '_Method & reliability: Current month uses clinic-day run-rate; next month uses a 3-month moving average with min–max range. Estimates are not guaranteed outcomes and can shift with holidays, promotions, or unclosed past visits._'
    );
    return lines.join('\n');
  }

  const p = rev.projection;
  const lines = [];
  if (p.daysGone >= 3) {
    lines.push(
      `**Forecast: about ${peso(p.projected)} collected by the end of ${period.thisMonthName}** (run-rate).`,
      bullets([
        `So far: ${peso(rev.mtd)} in ${p.daysGone} of ${p.daysAll} clinic days (Monday to Saturday), ${peso(p.perDay)} a day.`,
        p.stillBooked ? `Still booked this month: ${count(p.stillBooked, 'visit')}, about ${peso(p.stillBookedValue)} at list price.` : '',
        rev.lastFull
          ? `That would be ${changePct(p.projected, rev.lastFull) >= 0 ? 'up' : 'down'} ${Math.abs(changePct(p.projected, rev.lastFull))}% on ${period.lastMonthName} (${peso(rev.lastFull)}).`
          : '',
      ])
    );
  } else {
    lines.push(`**It’s too early in ${period.thisMonthName} for a run-rate** (${p.daysGone} clinic day${p.daysGone === 1 ? '' : 's'} so far: ${peso(rev.mtd)}).`);
  }
  if (rev.next.basis.length) {
    lines.push(
      `**${monthName(rev.next.key)}:** around ${peso(rev.next.avg)}, the average of the last ${rev.next.basis.length} full months (${rev.next.basis.map((b) => `${b.label} ${peso(b.collected)}`).join(', ')}), likely between ${peso(rev.next.low)} and ${peso(rev.next.high)}. ${count(rev.next.booked, 'visit')} ${rev.next.booked === 1 ? 'is' : 'are'} already booked (about ${peso(rev.next.bookedValue)}).`
    );
  }
  lines.push('_Method: run-rate = collected so far ÷ clinic days gone × clinic days in the month. A simple estimate: one large payment can move it._');
  return lines.join('\n');
}

function compareReply(r) {
  const { mtd: a, lastSame: b, lastFull: f, period } = r;
  const row = (label, cur, prev, fmt = (v) => String(Math.round(v))) => {
    const c = changePct(cur, prev);
    return `${label}: ${fmt(cur)} vs ${fmt(prev)}${c == null ? '' : ` (${c > 0 ? '+' : ''}${c}%)`}`;
  };
  return [
    `**${period.thisMonthName} so far vs the same days of ${period.lastMonthName}** (${period.sameSpan}; like for like)`,
    bullets([
      row('Collected', a.collected, b.collected, peso),
      row('Billed', a.billed, b.billed, peso),
      row('Visits (not cancelled)', a.visits, b.visits),
      row('Completed', a.completed, b.completed),
      row('No-shows', a.noShows, b.noShows),
      row('Cancelled', a.cancelled, b.cancelled),
      row('New patients', a.newPatients, b.newPatients),
      row('Inquiries', a.inquiries, b.inquiries),
    ]),
    `${period.lastMonthName} as a whole: ${peso(f.collected)} collected, ${peso(f.billed)} billed, ${count(f.visits, 'visit')}.`,
    takeaway(r) ? `**Takeaway:** ${takeaway(r)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** "Why is revenue down?" / "What factors contribute to appointment cancellations?": diagnostic breakdown. */
function driversReply(r, area, question = '') {
  const { mtd: a, lastSame: b, appointments: ap, period } = r;
  const q = String(question || '').toLowerCase();

  // Cancellation & no-show factor analysis: real patterns from the 12-month appointment records.
  if (/\b(cancell?\w*|no[- ]?shows?)\b/.test(q)) {
    const c = ap.cancellations;
    const isNoShowFocus = /\bno[- ]?shows?\b/.test(q) && !/\bcancell?\w*/.test(q);
    const label = isNoShowFocus ? 'no-shows' : 'appointment cancellations';
    if (!c.count && !c.noShows) {
      return `**No cancellations or no-shows were recorded** across ${count(ap.total, 'booking')} in ${r.window.label}.`;
    }
    const topDay = c.byDay[0];
    const topHour = c.byHour[0];
    const topSvc = c.byService[0];
    const topLostDay = c.lostByDayRanked[0];
    const findings = [
      `**Volume:** ${count(c.count, 'cancellation')} (${ap.cancelRate}% of ${ap.total} bookings) and ${count(c.noShows, 'no-show')} (${ap.noShowRate}% of due visits) over ${r.window.label}.`,
      topDay
        ? `**Schedule timing:** Most cancellations fall on **${topDay.day}** (${topDay.cancelled} of ${c.count})${topHour ? ` and at **${topHour.label}** (${topHour.count})` : ''}.${topLostDay && topLostDay.lost > topDay.cancelled ? ` Combined cancellations and no-shows peak on ${topLostDay.day} (${topLostDay.lost}, ${topLostDay.rate}% of ${topLostDay.day} bookings).` : ''}`
        : topLostDay
          ? `**Schedule timing:** Cancellations and no-shows cluster on **${topLostDay.day}** (${topLostDay.lost} lost, ${topLostDay.rate}% of ${topLostDay.day} bookings).`
          : '',
      topSvc
        ? `**Service mix:** **${topSvc.label}** has the most cancellations (${topSvc.count} of ${c.count}, a ${topSvc.rate}% cancellation rate for that service)${c.byService[1] ? `, followed by ${c.byService[1].label} (${c.byService[1].count})` : ''}.`
        : '',
      c.cancelledLeadDays != null && c.completedLeadDays != null
        ? `**Booking lead time:** Cancelled appointments were booked a median of **${c.cancelledLeadDays.toFixed(1)} days** ahead vs. **${c.completedLeadDays.toFixed(1)} days** for completed visits.`
        : c.count
          ? `**Booking channel:** ${c.onlineCount} of ${c.count} cancellations were online bookings.`
          : '',
      ap.stalePending
        ? `**Confirmation lag:** ${count(ap.stalePending, 'pending booking')} currently waiting over 2 days for confirmation — slow confirmation can increase drop-off.`
        : '',
      c.notesRecorded
        ? `**Recorded notes (${c.notesRecorded}):** ${c.sampleNotes.map((n) => `"${n.slice(0, 60)}"`).join('; ')}.`
        : '',
    ];
    const leadLonger = c.cancelledLeadDays != null && c.completedLeadDays != null && c.cancelledLeadDays > c.completedLeadDays + 1;
    const analysisParts = [
      topDay ? `Concentration on ${topDay.day}${topHour ? ` around ${topHour.label}` : ''} is a confirmed pattern in the schedule data` : '',
      leadLonger ? 'longer booking lead times correlate with cancellations (patients may forget or have plans change)' : '',
      ap.stalePending ? `delayed confirmation (${ap.stalePending} waiting 2+ days) may also contribute to patients cancelling or booking elsewhere` : '',
    ].filter(Boolean);
    const analysis = analysisParts.length
      ? `${analysisParts.join('; ')}. These are observed correlations in the booking records, not confirmed root causes.`
      : 'These patterns show where cancellations cluster in the records; correlation alone does not confirm the patient’s personal reason.';
    const recs = [
      topDay || topSvc
        ? `Add a day-before confirmation call or SMS for ${[topDay ? `${topDay.day} slots` : '', topSvc ? `${topSvc.label} bookings` : ''].filter(Boolean).join(' and ')} on top of the 24-hour email reminder.`
        : 'Add a day-before confirmation call or SMS on top of the 24-hour reminder email.',
      ap.stalePending
        ? `Confirm the ${count(ap.stalePending, 'stale pending booking')} waiting over 2 days so patients lock in their slot early.`
        : 'Offer one-tap rescheduling when patients reach out to cancel so chair time is retained.',
      !c.notesRecorded
        ? 'Require a short cancellation reason in appointment notes so future diagnostics can separate schedule conflicts, cost, and wait times.'
        : '',
    ].filter(Boolean);
    return [
      `**Direct Answer:** Over ${r.window.label}, **${count(c.count, 'booking')} ${c.count === 1 ? 'was' : 'were'} cancelled (${ap.cancelRate}%)** and **${c.noShows} ${c.noShows === 1 ? 'was a no-show' : 'were no-shows'} (${ap.noShowRate}%)**. The main patterns linked to ${label} are ${[topDay ? `${topDay.day} slots` : '', topSvc ? `${topSvc.label} bookings` : '', leadLonger ? 'longer booking lead times' : '', ap.stalePending ? 'slow confirmation of pending bookings' : ''].filter(Boolean).join(', ') || 'spread across the schedule'}.`,
      '**Key Findings**',
      bullets(findings),
      `**Analysis:** ${analysis}`,
      '**Recommendations**',
      recs.map((x, i) => `${i + 1}. ${x}`).join('\n'),
      `_Data reliability: Based on ${ap.total} bookings over ${r.window.label} (Manila time). ${c.notesRecorded ? `${c.notesRecorded} of ${c.count} cancelled bookings include notes.` : 'No structured cancellation reasons are recorded in appointment notes, so root-cause attribution is limited to schedule, service, and timing patterns.'}${ap.unclosed ? ` Note: ${count(ap.unclosed, 'past visit')} are still unclosed.` : ''}_`,
    ].join('\n');
  }

  const span = `${period.thisMonthName} so far vs the same days of ${period.lastMonthName}`;
  const pc = (cur, prev) => {
    const c = changePct(cur, prev);
    return c == null ? 'new' : `${c > 0 ? '+' : ''}${c}%`;
  };
  if (area === 'appointments' || area === 'patients') {
    const lines = [
      `**Visits: ${a.visits} vs ${b.visits} (${pc(a.visits, b.visits)})**, ${span}. What moved:`,
      bullets([
        `Completed: ${a.completed} vs ${b.completed} (${pc(a.completed, b.completed)})`,
        `No-shows: ${a.noShows} vs ${b.noShows}; cancelled: ${a.cancelled} vs ${b.cancelled}`,
        `Walk-ins: ${a.walkIns} vs ${b.walkIns}`,
        `New patients: ${a.newPatients} vs ${b.newPatients}; inquiries: ${a.inquiries} vs ${b.inquiries}`,
      ]),
    ];
    const lost = a.noShows + a.cancelled - (b.noShows + b.cancelled);
    lines.push(
      `**Reading it:** ${
        lost > 0
          ? `${lost} more bookings were lost to no-shows and cancellations, so follow-up calls matter most.`
          : a.newPatients < b.newPatients
            ? 'fewer new patients came in, so the drop is at the front door: inquiries and first visits.'
            : 'the change follows demand rather than lost bookings.'
      }`
    );
    return lines.join('\n');
  }
  const payCh = changePct(a.payments, b.payments);
  const avgCh = changePct(a.avgPayment, b.avgPayment);
  const main =
    payCh == null || avgCh == null
      ? ''
      : Math.abs(payCh) >= Math.abs(avgCh)
        ? `the number of payments (${payCh > 0 ? '+' : ''}${payCh}%) moved more than their size: ${payCh < 0 ? 'fewer patients paid' : 'more patients paid'}.`
        : `the size of payments (${avgCh > 0 ? '+' : ''}${avgCh}%) moved more than their number: ${avgCh < 0 ? 'smaller payments, e.g. more part-payments or cheaper treatments' : 'larger payments per patient'}.`;
  return [
    `**Collected: ${peso(a.collected)} vs ${peso(b.collected)} (${pc(a.collected, b.collected)})**, ${span}. What moved:`,
    bullets([
      `Payments received: ${a.payments} vs ${b.payments} (${pc(a.payments, b.payments)})`,
      `Average payment: ${peso(a.avgPayment)} vs ${peso(b.avgPayment)} (${pc(a.avgPayment, b.avgPayment)})`,
      `Completed visits: ${a.completed} vs ${b.completed}; no-shows ${a.noShows} vs ${b.noShows}`,
      `Billed: ${peso(a.billed)} vs ${peso(b.billed)} (${pc(a.billed, b.billed)})`,
    ]),
    main ? `**Reading it:** ${main}` : '',
    '_Collected = number of payments × average payment, so the two lines above explain the change between them._',
  ]
    .filter(Boolean)
    .join('\n');
}

function recommendReply(r, area, question = '') {
  const recs = r.recommendations.filter((x) => !area || x.area === area || (area === 'appointments' && x.area === 'patients'));
  // "How can we reduce no-shows?": the steps that name what was asked about come first.
  const words = String(question)
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !/^(what|should|could|would|reduce|improve|increase|focus|about|their|there|which|clinic)$/.test(w))
    .map((w) => w.replace(/s$/, ''));
  const score = (x) => words.filter((w) => x.text.toLowerCase().includes(w)).length;
  const list = (recs.length ? recs : r.recommendations)
    .map((x, i) => ({ x, i, s: score(x) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((e) => e.x)
    .slice(0, 5);
  if (!list.length) return 'Nothing needs action right now: bills, bookings, stock and inquiries are all in good shape. Ask me for a business review to see the full picture.';
  return [
    `**What I’d focus on${area ? ` (${area})` : ''}**, most important first:`,
    list.map((x, i) => `${i + 1}. ${x.text}`).join('\n'),
    'Each one comes from the live numbers. I can run the briefing, sweep or triage for any of them.',
  ].join('\n');
}

const VIEW_GUIDE = {
  overview: {
    label: 'Today',
    purpose: 'the front desk for the day',
    cards: (r) => [
      `**Needs you:** bookings to confirm: ${r.appointments.pendingAhead}; walk-ins waiting: ${r.today.walkInsWaiting}; unpaid bills; stock alerts: ${r.stock.lowOrOut}. Each opens the list behind it.`,
      `**Last 7 days:** ${r.today.trends.map((t) => `${t.label} ${t.display} (${t.delta})`).join('; ')}.`,
      `**Day so far:** ${peso(r.revenue.today.collected)} collected, ${peso(r.revenue.today.billed)} billed, ${r.today.done} of ${r.today.planned} visits done, with the last 7 days’ takings as bars.`,
      `**Today’s visits:** every visit and walk-in in time order, each with its next step (Confirm, Complete).`,
      `**Chair time today:** ${r.today.chairPct}% of dentist hours booked.`,
      `**Treatments:** the top treatments of the last 30 days.`,
      `**Stock alerts:** items at or below their minimum, or expiring.`,
    ],
  },
  appointments: {
    label: 'Appointments',
    purpose: 'every booking, to confirm, complete, reschedule or cancel',
    cards: (r) => [
      `**The list:** when, patient, dentist and service, status and the email sent. Filter by status or search by name.`,
      `**Statuses:** Pending (waiting for you), Confirmed, Completed, Cancelled, No-show. Now: ${r.appointments.pendingAhead} pending ahead, ${r.appointments.upcoming7} booked in the next 7 days.`,
      `**Bulk confirm:** tick pending rows and confirm them at once; patients get their email.`,
    ],
  },
  patients: {
    label: 'Patients',
    purpose: 'the patient directory',
    cards: (r) => [
      `**The list:** ${r.patients.total} registered patients with age, first appointment and how many visits. Open one for records and bills.`,
      `**Behind it:** ${r.patients.returningRate}% of treated patients come back; ${r.patients.lapsed} are due a recall.`,
    ],
  },
  inquiries: {
    label: 'Inquiries',
    purpose: 'messages from the website’s contact form',
    cards: (r) => [`**The inbox:** ${r.inquiries.total} messages, ${r.inquiries.unread} unread. Mark them read or replied as you answer.`],
  },
  revenue: {
    label: 'Revenue & sales',
    purpose: 'money billed, collected and still owed',
    cards: (r) => [
      `**Gross billed sales** ${peso(r.revenue.year.billed)} · **Collected revenue** ${peso(r.revenue.year.collected)} · **Outstanding balance** (bills raised in the period) · **Collection rate** ${r.revenue.year.rate}%.`,
      `**Cashflow chart:** collected against billed for each period; the gap is money still to come.`,
      `**Payment methods:** how money was paid. **Top services** and **Dentist performance:** estimated value, visits × list price.`,
      `**Recent sales ledger:** each bill with what is paid and what is left, and Record payment.`,
      `The Period buttons (Days, Weeks, Months, Years) change every card; Months shows the last 12 months.`,
    ],
  },
  bills: {
    label: 'Bills & payments',
    purpose: 'every bill, to create bills and record payments',
    cards: (r) => [
      `**The list:** patient, description, total, balance and status (Unpaid, Partial, Paid, Cancelled). Now: ${peso(r.revenue.open.balance)} owed on ${count(r.revenue.open.count, 'open bill')}.`,
    ],
  },
  stock: {
    label: 'Stock',
    purpose: 'clinic supplies',
    cards: (r) => [
      `**The list:** item, category, supplier, quantity, minimum and expiry, with a status pill: In stock, Low stock, Out of stock, Near expiration (30 days) or Expired.`,
      `**Now:** ${r.stock.lowOrOut} of ${r.stock.total} at or below minimum, ${r.stock.expired.length} expired. Adjust logs every change.`,
    ],
  },
  analytics: {
    label: 'Analytics',
    purpose: 'how the clinic is trending',
    cards: (r) => [
      `**KPI cards:** unique patients (${r.patients.unique12}), appointments (${r.appointments.visits}), collected revenue (${peso(r.revenue.year.collected)}, billed underneath), low or out of stock (${r.stock.lowOrOut}). The “vs prior” pill compares the newer half of the period with the older half.`,
      `**Patients & appointments:** visits and different patients per period.`,
      `**Appointment status mix:** how bookings ended (${r.appointments.completionShare}% completed).`,
      `**Peak clinic hours:** bookings by start hour (busiest ${listOf(r.appointments.busiestHours) || 'n/a'}).`,
      `**Most common treatments**, **Revenue vs billed sales** and **Stock levels**.`,
    ],
  },
};

function explainViewReply(r, view) {
  if (view && VIEW_GUIDE[view]) {
    const g = VIEW_GUIDE[view];
    return [`**The ${g.label} view** is ${g.purpose}. What’s on it:`, bullets(g.cards(r)), 'Ask me about any card for its numbers and what they mean.'].join('\n');
  }
  return [
    '**The dashboard, view by view** (live numbers):',
    bullets([
      `**Today:** the day’s board. ${r.today.visits} visits today, ${r.appointments.pendingAhead} to confirm, chair time ${r.today.chairPct}% booked.`,
      `**Appointments:** every booking. ${r.appointments.upcoming7} in the next 7 days.`,
      `**Patients:** ${r.patients.total} registered; ${r.patients.newMtd} new this month.`,
      `**Inquiries:** ${r.inquiries.total} messages, ${r.inquiries.unread} unread.`,
      `**Revenue:** ${peso(r.revenue.year.collected)} collected of ${peso(r.revenue.year.billed)} billed in 12 months (${r.revenue.year.rate}%).`,
      `**Bills:** ${peso(r.revenue.open.balance)} owed on ${count(r.revenue.open.count, 'open bill')}.`,
      `**Stock:** ${r.stock.lowOrOut} of ${r.stock.total} items low or out.`,
      `**Analytics:** trends in visits, status mix, peak hours, treatments and money.`,
    ]),
    'Ask “explain the Revenue view”, “what is collection rate?”, or “give me a business review”.',
  ].join('\n');
}

function factReply(r, store, fact, question, now) {
  const q = String(question || '').toLowerCase();
  const d = prepare(store);
  const p = periodFor(q, r.asOf);
  const cur = periodMetrics(d, p.from, p.to);
  const prev = periodMetrics(d, p.prev.from, p.prev.to);
  const vs = (a, b, fmt) => `${changeWords(a, b, fmt)} for ${p.prev.label}`;
  // "collected in October", "collected today".
  const when = /^(today|yesterday)$/.test(p.label) ? p.label : `in ${p.label}`;
  switch (fact) {
    case 'owed':
      return `**${peso(r.revenue.open.balance)}** is owed on ${count(r.revenue.open.count, 'open bill')}${r.revenue.open.over60.count ? `, ${peso(r.revenue.open.over60.amount)} of it older than 60 days` : ''}.${r.revenue.open.debtors[0] ? ` Largest: ${r.revenue.open.debtors.slice(0, 2).map((x) => `${x.name} ${peso(x.amount)}`).join(', ')}.` : ''}`;
    case 'billed':
      return `**${peso(cur.billed)}** billed ${when}, ${vs(cur.billed, prev.billed, peso)}.`;
    case 'collected': {
      const extra = p.key === 'mtd' && r.revenue.projection.daysGone >= 3 ? ` On pace for about ${peso(r.revenue.projection.projected)} by month end.` : '';
      return `**${peso(cur.collected)}** collected ${when} from ${count(cur.payments, 'payment')}, ${vs(cur.collected, prev.collected, peso)}.${extra}`;
    }
    case 'noShows':
      return `**${count(cur.noShows, 'no-show')}** ${when}, against ${prev.noShows} for ${p.prev.label}. Over 12 months the no-show rate is ${r.appointments.noShowRate}%.`;
    case 'cancelled':
      return `**${count(cur.cancelled, 'cancellation')}** ${when}, against ${prev.cancelled} for ${p.prev.label}. Over 12 months ${r.appointments.cancelRate}% of bookings were cancelled.`;
    case 'walkIns':
      return `**${count(cur.walkIns, 'walk-in')}** ${when}, ${vs(cur.walkIns, prev.walkIns)}.`;
    case 'completed':
      return `**${count(cur.completed, 'completed visit')}** ${when}, ${vs(cur.completed, prev.completed)}.`;
    case 'newPatients':
      return `**${count(cur.newPatients, 'new patient')}** ${when}, ${vs(cur.newPatients, prev.newPatients)}.`;
    case 'nonReturning':
      return `**${count(r.patients.oneTime, 'treated patient')}** (${r.patients.treated ? 100 - r.patients.returningRate : 0}% of ${r.patients.treated} treated) have not returned for a second completed visit. In addition, **${count(r.patients.lapsed, 'patient')}** last visited over 6 months ago with nothing booked, and **${count(r.patients.neverBooked, 'registered patient')}** have never booked.`;
    case 'inquiries':
      return `**${count(cur.inquiries, 'inquiry', 'inquiries')}** ${when}, ${vs(cur.inquiries, prev.inquiries)}. ${r.inquiries.unread} unread now.`;
    case 'patients':
      if (!/\b(this|last|today|yesterday|week|month|year|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(q)) {
        return `**${count(r.patients.total, 'registered patient')}**; ${r.patients.newMtd} joined this month. ${r.patients.active90} different patients were seen in the last 90 days.`;
      }
      return `**${count(new Set(d.appts.filter((a) => a.iso >= p.from && a.iso <= p.to && a.status !== 'cancelled' && a.status !== 'no_show').map((a) => a.patient || a.name)).size, 'different patient')}** seen ${when}; ${cur.newPatients} new accounts.`;
    case 'visits':
    default: {
      const ahead = p.key === 'mtd' ? r.appointments.thisMonthBooked - cur.visits : 0;
      return `**${count(cur.visits, 'visit')}** ${when} (cancelled left out), ${vs(cur.visits, prev.visits)}: ${cur.completed} completed, ${cur.noShows} no-show.${ahead > 0 ? ` ${ahead} more ${ahead === 1 ? 'is' : 'are'} booked for the rest of the month.` : ''}`;
    }
  }
}

/**
 * Natural spoken explanation for voice mode (even when the chat panel is closed).
 * Reads the full key findings, analysis, and main recommendation cleanly in
 * plain spoken sentences instead of cutting off with "The rest is in the chat."
 */
function spokenOf(text, maxChars = 760) {
  const cleanLine = (line) =>
    String(line || '')
      .replace(/\*\*|_/g, '')
      .replace(/^\s*(?:[•*-]|\d+\.)\s*/, '')
      .replace(/₱\s?([\d,]+(?:\.\d+)?)/g, '$1 pesos')
      .replace(/\s*·\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();

  const rawLines = String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    // Skip trailing prompt-hint lines ("Ask me to go deeper...")
    .filter((l) => !/^Ask me (?:to|about|“)/i.test(l));

  const parts = [];
  let total = 0;
  for (const raw of rawLines) {
    // Skip bare section headers that have no content on the same line (e.g. "**Money**", "**Key Findings**")
    const plain = cleanLine(raw);
    if (!plain) continue;
    if (/^(Money|Patients & visits|Operations|Key Findings|Recommendations|What I’d do next|What I'd do next)$/i.test(plain)) {
      continue;
    }
    const sentence = /[.!?]$/.test(plain) ? plain : `${plain.replace(/[:;,\s]+$/, '')}.`;
    if (parts.length > 0 && total + sentence.length + 1 > maxChars) break;
    parts.push(sentence);
    total += sentence.length + 1;
  }
  return parts.join(' ').trim();
}

/**
 * Data-grounded visual charts for local analytics replies.
 * Every number comes directly from the live report `r`; forecast points are
 * explicitly marked `forecast: true`.
 */
function buildVisualsForReply(r, intent, question = '') {
  const { revenue: rev, appointments: ap, patients: pa, stock: st, period } = r;
  const visuals = [];

  if (intent.kind === 'drivers' && /\b(cancell?\w*|no[- ]?shows?)\b/i.test(String(question || ''))) {
    const c = ap.cancellations;
    if (c.lostByDayRanked.length) {
      visuals.push({
        type: 'bar',
        title: 'Cancellations & No-Shows by Day',
        dateRange: r.window.label,
        unit: 'lost',
        data: c.lostByDayRanked.map((d) => ({
          label: d.day,
          value: d.lost,
          display: `${d.cancelled} cancelled, ${d.noShows} no-show (${d.rate}%)`,
        })),
        caption: 'Share of bookings lost to cancellations and no-shows on each clinic day.',
      });
    }
    return visuals;
  }

  if (intent.kind === 'review') {
    visuals.push({
      type: 'kpi',
      title: `Clinic Snapshot — ${period.thisMonthName} ${period.today.slice(0, 4)}`,
      dateRange: period.sameSpan,
      items: [
        { label: 'Collected MTD', value: peso(rev.mtd), delta: changeWords(rev.mtd, rev.lastSame, peso), tone: rev.mtd >= rev.lastSame ? 'good' : 'watch' },
        { label: 'Visits MTD', value: String(ap.mtd), delta: changeWords(ap.mtd, ap.lastSame), tone: ap.mtd >= ap.lastSame ? 'good' : 'watch' },
        { label: 'Collection Rate', value: `${rev.year.rate}%`, delta: `Goal ${COLLECTION_GOAL}%+`, tone: rev.year.rate >= COLLECTION_GOAL ? 'good' : 'watch' },
        { label: 'Low / Out Stock', value: `${st.lowOrOut}/${st.total}`, delta: st.lowOrOut ? 'Needs restock' : 'Healthy', tone: st.lowOrOut ? 'watch' : 'good' },
      ],
      caption: 'Live dashboard KPIs (Asia/Manila).',
    });
    if (rev.months.some((m) => m.collected > 0)) {
      visuals.push({
        type: 'line',
        title: 'Monthly Collected Revenue',
        dateRange: 'Last 6 months',
        unit: 'PHP',
        data: rev.months.map((m) => ({ label: m.label + (m.current ? '*' : ''), value: Math.round(m.collected), display: peso(m.collected) })),
        caption: '* Current month is still in progress.',
      });
    }
    return visuals;
  }

  if (intent.kind === 'forecast') {
    if (intent.area === 'stock') {
      if (st.depletion.length) {
        visuals.push({
          type: 'bar',
          title: 'Supplies at Risk of Stock-Out',
          dateRange: `As of ${r.asOf}`,
          unit: 'units',
          data: st.depletion.slice(0, 6).map((i) => ({
            label: i.name,
            value: i.qty,
            display: i.daysLeft != null ? `${i.qty} ${i.unit} (~${i.daysLeft}d)` : `${i.qty}/${i.min} ${i.unit}`,
          })),
          caption: 'Current quantity on hand vs. estimated runway or minimum stock level.',
        });
      }
      return visuals;
    }
    if (intent.area === 'appointments') {
      const series = ap.months.map((m) => ({
        label: m.label,
        value: m.current && ap.projection.daysGone >= 3 ? ap.projection.projected : m.visits,
        display: `${m.current && ap.projection.daysGone >= 3 ? ap.projection.projected : m.visits} visits`,
        forecast: Boolean(m.current && ap.projection.daysGone >= 3),
      }));
      if (ap.next.basis.length) {
        series.push({
          label: monthShort(ap.next.key),
          value: ap.next.avg,
          display: `~${ap.next.avg} (${ap.next.low}–${ap.next.high})`,
          forecast: true,
          low: ap.next.low,
          high: ap.next.high,
        });
      }
      visuals.push({
        type: 'forecast',
        title: 'Appointment Volume Trend & Forecast',
        dateRange: `${ap.months[0]?.label || ''} – ${monthShort(ap.next.key)}`,
        unit: 'visits',
        data: series,
        caption: 'Solid = historical actuals; dashed = run-rate / 3-month moving average forecast.',
      });
      return visuals;
    }
    // Revenue forecast
    const revSeries = rev.months.map((m) => ({
      label: m.label,
      value: Math.round(m.current && rev.projection.daysGone >= 3 ? rev.projection.projected : m.collected),
      display: peso(m.current && rev.projection.daysGone >= 3 ? rev.projection.projected : m.collected),
      forecast: Boolean(m.current && rev.projection.daysGone >= 3),
    }));
    if (rev.next.basis.length) {
      revSeries.push({
        label: monthShort(rev.next.key),
        value: Math.round(rev.next.avg),
        display: `${peso(rev.next.avg)} (${peso(rev.next.low)}–${peso(rev.next.high)})`,
        forecast: true,
        low: Math.round(rev.next.low),
        high: Math.round(rev.next.high),
      });
    }
    visuals.push({
      type: 'forecast',
      title: 'Collected Revenue Trend & Forecast',
      dateRange: `${rev.months[0]?.label || ''} – ${monthShort(rev.next.key)}`,
      unit: 'PHP',
      data: revSeries,
      caption: 'Solid = historical collected payments; dashed = run-rate & 3-month average forecast.',
    });
    return visuals;
  }

  if (intent.kind === 'compare') {
    const { mtd: a, lastSame: b } = r;
    visuals.push({
      type: 'table',
      title: `${period.thisMonthName} vs. ${period.lastMonthName} (Like-for-Like)`,
      dateRange: period.sameSpan,
      columns: ['Metric', period.thisMonthName, period.lastMonthName, 'Change'],
      rows: [
        ['Collected', peso(a.collected), peso(b.collected), changePct(a.collected, b.collected) == null ? '—' : `${changePct(a.collected, b.collected) >= 0 ? '+' : ''}${changePct(a.collected, b.collected)}%`],
        ['Billed', peso(a.billed), peso(b.billed), changePct(a.billed, b.billed) == null ? '—' : `${changePct(a.billed, b.billed) >= 0 ? '+' : ''}${changePct(a.billed, b.billed)}%`],
        ['Visits', String(a.visits), String(b.visits), changePct(a.visits, b.visits) == null ? '—' : `${changePct(a.visits, b.visits) >= 0 ? '+' : ''}${changePct(a.visits, b.visits)}%`],
        ['No-shows', String(a.noShows), String(b.noShows), String(a.noShows - b.noShows)],
        ['New patients', String(a.newPatients), String(b.newPatients), changePct(a.newPatients, b.newPatients) == null ? '—' : `${changePct(a.newPatients, b.newPatients) >= 0 ? '+' : ''}${changePct(a.newPatients, b.newPatients)}%`],
      ],
      caption: 'Compares identical calendar day spans in Asia/Manila time.',
    });
    return visuals;
  }

  if (intent.kind === 'area') {
    switch (intent.area) {
      case 'revenue':
        if (rev.months.some((m) => m.collected > 0)) {
          visuals.push({
            type: 'line',
            title: 'Monthly Collected Revenue',
            dateRange: 'Last 6 months',
            unit: 'PHP',
            data: rev.months.map((m) => ({ label: m.label + (m.current ? '*' : ''), value: Math.round(m.collected), display: peso(m.collected) })),
            caption: '* Current month in progress.',
          });
        }
        if (rev.methods.length) {
          visuals.push({
            type: 'donut',
            title: 'Payment Methods Mix',
            dateRange: r.window.label,
            unit: '%',
            data: rev.methods.slice(0, 5).map((m) => ({ label: m.method, value: m.share, display: `${m.share}% (${peso(m.amount)})` })),
            caption: 'Share of collected payments over the 12-month window.',
          });
        }
        break;
      case 'appointments':
        if (ap.total > 0) {
          visuals.push({
            type: 'donut',
            title: 'Appointment Status Mix',
            dateRange: r.window.label,
            unit: 'bookings',
            data: [
              { label: 'Completed', value: ap.status.completed },
              { label: 'Confirmed', value: ap.status.confirmed },
              { label: 'Pending', value: ap.status.pending },
              { label: 'Cancelled', value: ap.status.cancelled },
              { label: 'No-show', value: ap.status.no_show },
            ].filter((x) => x.value > 0),
            caption: `${ap.total} total bookings in the last 12 months.`,
          });
        }
        break;
      case 'services':
        if (r.services.length) {
          visuals.push({
            type: 'bar',
            title: 'Top Dental Services (by Requests)',
            dateRange: r.window.label,
            unit: 'visits',
            data: [...r.services]
              .sort((a, b) => b.visits - a.visits)
              .slice(0, 6)
              .map((s) => ({ label: s.name, value: s.visits, display: `${s.visits} visits · ${peso(s.revenue)}` })),
            caption: 'Cancelled bookings excluded; value estimated at list price.',
          });
        }
        break;
      case 'dentists':
        if (r.dentists.length) {
          visuals.push({
            type: 'bar',
            title: 'Dentist Performance (Visits & Est. Value)',
            dateRange: r.window.label,
            unit: 'visits',
            data: r.dentists.slice(0, 6).map((x) => ({ label: x.name, value: x.visits, display: `${x.visits} visits · ${peso(x.revenue)}` })),
            caption: 'Estimated treatment value = non-cancelled visits × list price.',
          });
        }
        break;
      case 'patients':
        if (pa.agesKnown > 0) {
          visuals.push({
            type: 'bar',
            title: 'Patient Age Distribution',
            dateRange: `${pa.agesKnown} patients with age on file`,
            unit: 'patients',
            data: pa.ageBands.map((b) => ({ label: b.label, value: b.count, display: `${b.count} (${pct(b.count, pa.agesKnown)}%)` })),
            caption: `Returning rate: ${pa.returningRate}% (${pa.returning}/${pa.treated} treated).`,
          });
        }
        break;
      case 'stock':
        if (st.depletion.length) {
          visuals.push({
            type: 'bar',
            title: 'Low / At-Risk Stock Items',
            dateRange: `As of ${r.asOf}`,
            unit: 'units',
            data: st.depletion.slice(0, 6).map((i) => ({ label: i.name, value: i.qty, display: `${i.qty}/${i.min} ${i.unit}` })),
            caption: `${st.healthy} of ${st.total} items are above minimum and in date.`,
          });
        }
        break;
    }
  }

  return visuals;
}

/**
 * Robi's answer to an analytics question, from the dashboard's live store:
 * { text, speech, nav, suggestions, visuals } or null when it isn't one (or there is no data yet).
 */
export function analyticsReply(question, store, { view = '', now = new Date() } = {}) {
  if (!store || !Array.isArray(store.appts)) return null;
  const intent = analyticsIntent(question, { view });
  if (!intent) return null;
  const r = analyzeClinic(store, { now });
  let text = '';
  let nav = '';
  let suggestions = [];
  switch (intent.kind) {
    case 'review':
      text = reviewReply(r);
      suggestions = suggest(S.forecast, S.recommend, S.revenue);
      break;
    case 'area':
      text = areaReply(r, intent.area);
      nav = { revenue: 'revenue', appointments: 'appointments', patients: 'patients', stock: 'stock', inquiries: 'inquiries', dentists: 'revenue', services: 'revenue' }[intent.area] || '';
      if (nav === view) nav = '';
      suggestions = suggest(intent.area === 'revenue' ? S.why : S.compare, S.recommend, S.review);
      break;
    case 'metric':
      text = metricReply(r, intent.metric);
      suggestions = suggest(S.tour, S.review);
      break;
    case 'forecast':
      text = forecastReply(r, intent.area);
      suggestions = suggest(S.compare, S.why, S.recommend);
      break;
    case 'compare':
      text = compareReply(r);
      suggestions = suggest(S.why, S.forecast, S.recommend);
      break;
    case 'drivers':
      text = driversReply(r, intent.area, question);
      suggestions = suggest(S.recommend, S.compare);
      break;
    case 'recommend':
      text = recommendReply(r, intent.area, question);
      suggestions = suggest(
        ...r.recommendations.filter((x) => x.prompt).slice(0, 2).map((x) => ({ label: x.prompt.replace(/^EOD /, '').replace(' Front-Desk', ''), prompt: x.prompt })),
        S.review
      );
      break;
    case 'explain-view':
      text = explainViewReply(r, intent.view);
      suggestions = suggest(S.review, { label: 'What is collection rate?', prompt: 'What is collection rate?' });
      break;
    case 'fact':
      text = factReply(r, store, intent.fact, question, now);
      suggestions = suggest(S.compare, S.forecast);
      break;
    default:
      return null;
  }
  if (!text) return null;
  const long = text.split('\n').length > 2;
  const visuals = buildVisualsForReply(r, intent, question);
  return { kind: intent.kind, text, speech: long ? spokenOf(text) : null, nav, suggestions, visuals };
}

// =====================================================================
// For the AI model: the whole analysis as compact text
// =====================================================================

/** The report in a few dense lines (about 3,000 characters), sent with each staff message. */
export function analyticsDigest(r, { maxChars = 3400 } = {}) {
  if (!r) return '';
  const { revenue: rev, appointments: ap, patients: pa, stock: st, inquiries: iq, period } = r;
  const lines = [
    `Clinic analytics (worked out from all dashboard data, as of ${r.asOf}, Manila; 12-month window = ${r.window.label}):`,
    `Revenue: collected ${period.thisMonthName} so far ${peso(rev.mtd)} vs ${peso(rev.lastSame)} same days of ${period.lastMonthName}; ${period.lastMonthName} total ${peso(rev.lastFull)}. Monthly collected/billed: ${rev.months.map((m) => `${m.label} ${peso(m.collected)}/${peso(m.billed)}`).join(', ')}. 12m: billed ${peso(rev.year.billed)}, collected ${peso(rev.year.collected)}, collection rate ${rev.year.rate}%, avg bill ${peso(rev.year.avgBill)}, collected per completed visit ${peso(rev.perVisit)}. Methods: ${rev.methods.map((m) => `${m.method} ${m.share}%`).join(', ') || 'none'}. Owed ${peso(rev.open.balance)} on ${rev.open.count} open bills (${rev.open.aging.map((a) => `${a.label} ${peso(a.amount)}`).join(', ')}); largest: ${rev.open.debtors.slice(0, 3).map((x) => `${x.name} ${peso(x.amount)}`).join(', ') || 'none'}. Run-rate projection ${peso(rev.projection.projected)} (${rev.projection.daysGone}/${rev.projection.daysAll} clinic days).`,
    `Appointments: ${ap.mtd} visits this month so far vs ${ap.lastSame} same days last month (${ap.thisMonthBooked} booked for the month). 12m: ${ap.total} bookings: completed ${ap.status.completed}, confirmed ${ap.status.confirmed}, pending ${ap.status.pending}, cancelled ${ap.status.cancelled}, no-show ${ap.status.no_show}; no-show rate ${ap.noShowRate}%, cancel rate ${ap.cancelRate}%, walk-ins ${ap.walkInShare}%. Busiest ${listOf(ap.busiestDays) || 'n/a'} at ${listOf(ap.busiestHours) || 'n/a'}; no bookings at ${ap.quietHours.join(', ') || 'none'}. Median lead time ${ap.leadDays == null ? 'n/a' : `${ap.leadDays.toFixed(1)} days`}. Next 7 days ${ap.upcoming7} (${ap.upcoming7Pending} pending). Past visits still open ${ap.unclosed}.`,
    `Patients: ${pa.total} registered, ${pa.newMtd} new this month vs ${pa.newLastSame}; ${pa.unique12} seen in 12m (${pa.visitsPerPatient.toFixed(1)} visits each), ${pa.active90} in 90 days; returning rate ${pa.returningRate}% (${pa.returning}/${pa.treated}); ${pa.lapsed} lapsed 6+ months; ${pa.neverBooked} never booked.`,
    `Dentists (12m, value = visits × list price): ${r.dentists.slice(0, 5).map((x) => `${x.name} ${x.visits} visits ${x.share}% ${peso(x.revenue)} no-show ${x.noShowRate}%`).join('; ') || 'none'}.`,
    `Services (12m): ${r.services.slice(0, 6).map((s) => `${s.name} ${s.visits} visits ${peso(s.revenue)} (${s.revenueShare}%)`).join('; ') || 'none'}.${r.servicesTrend.growing ? ` Growing: ${r.servicesTrend.growing.name}.` : ''}`,
    `Stock: ${st.total} items, ${st.lowOrOut} at/below minimum; out: ${st.out.join(', ') || 'none'}; low: ${st.lowNames.slice(0, 5).join(', ') || 'none'}; expired: ${st.expired.join(', ') || 'none'}; expiring 30d: ${st.expiring.slice(0, 4).join(', ') || 'none'}.`,
    `Inquiries: ${iq.total} total, ${iq.unread} unread (oldest ${iq.oldestUnreadDays}d), reply rate ${iq.replyRate}%, ${iq.conversionRate}% of senders became patients.`,
    `Today: ${r.today.done}/${r.today.planned} visits done, chair time ${r.today.chairPct}% booked; last 7 days: ${r.today.trends.map((t) => `${t.label} ${t.display} (${t.delta})`).join(', ')}.`,
    `Findings: ${r.findings.slice(0, 6).map((f) => f.text).join(' ')}`,
    `Definitions: collection rate = collected ÷ billed; no-show rate = no-shows ÷ (completed + no-shows); service and dentist value = visits × list price (estimate); the KPI "vs prior" pills compare the newer half of the period shown with the older half; Today's cards compare the last 7 days with the 7 before.`,
  ];
  return lines.join('\n').slice(0, maxChars);
}
