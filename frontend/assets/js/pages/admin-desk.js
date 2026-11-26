// Today desk (admin/index.html #view-overview): the figures under the greeting.
// Pure calculations first (tested in tests/admin-desk.test.js), then small DOM
// renderers that draw them. Every figure comes from the shared adminStore the
// dashboard already fetched; nothing here asks Supabase for more.
import { peso, fmtTime, dentistName } from '../core/format.js';

const DAY_MS = 86400000;
/** Clinic hours on the chair-time card, in Manila minutes after midnight (8 AM – 6 PM). */
export const CLINIC_OPEN_MIN = 8 * 60;
export const CLINIC_CLOSE_MIN = 18 * 60;
const OFF_BOARD = new Set(['cancelled', 'no_show']);

/** Manila calendar date (YYYY-MM-DD) of an instant. */
export function manilaDate(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

/** Minutes after Manila midnight of an instant. */
export function manilaMinutes(value) {
  const d = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Manila',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value || 0);
  return get('hour') * 60 + get('minute');
}

/** The `count` Manila dates ending on `todayIso`, oldest first. */
export function lastDays(todayIso, count) {
  const end = Date.UTC(+todayIso.slice(0, 4), +todayIso.slice(5, 7) - 1, +todayIso.slice(8, 10));
  return Array.from({ length: count }, (_, i) => new Date(end - (count - 1 - i) * DAY_MS).toISOString().slice(0, 10));
}

/**
 * Change from the 7 days before to the last 7 days, said the way the card says it.
 * ("Prior 7 days", not "last week": the window is rolling, not a calendar week.)
 */
export function weekDelta(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev <= 0) {
    return cur > 0 ? { direction: 'up', label: 'None in prior 7 days' } : { direction: 'flat', label: 'None in either period' };
  }
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { direction: 'flat', label: 'Same as prior 7 days' };
  return { direction: pct > 0 ? 'up' : 'down', label: `${pct > 0 ? '+' : ''}${pct}% vs prior 7 days` };
}

const dayLabel = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "Nov 20 – Nov 26": a run of Manila dates as the cards say it. */
export function dayRange(fromIso, toIso) {
  return `${dayLabel(fromIso)} – ${dayLabel(toIso)}`;
}

/**
 * Four figures for the last 7 Manila days (today included) against the 7 before:
 * money collected (payments.amount by payments.created_at), visits (appointments,
 * cancelled and no-show left out), new patients (patient profiles created) and the
 * average bill (billing.total_amount, cancelled bills left out). Each carries a
 * daily series for its sparkline (null where a day has nothing to average), the
 * period it covers, and a hint that names the exact dates.
 */
export function weekTrends(store, todayIso) {
  const days = lastDays(todayIso, 14);
  const index = new Map(days.map((d, i) => [d, i]));
  const blank = () => new Array(14).fill(0);
  const collected = blank();
  const visits = blank();
  const patients = blank();
  const billSum = blank();
  const billCount = blank();

  for (const p of store.payments || []) {
    const i = index.get(manilaDate(p.created_at));
    if (i !== undefined) collected[i] += Number(p.amount || 0);
  }
  for (const a of store.appts || []) {
    const i = index.get(a.date || manilaDate(a.starts_at));
    if (i !== undefined && !OFF_BOARD.has(a.status)) visits[i] += 1;
  }
  for (const p of store.patients || []) {
    const i = index.get(manilaDate(p.created_at));
    if (i !== undefined) patients[i] += 1;
  }
  for (const b of store.bills || []) {
    if (b.status === 'cancelled') continue;
    const i = index.get(manilaDate(b.created_at));
    if (i === undefined) continue;
    billSum[i] += Number(b.total_amount || 0);
    billCount[i] += 1;
  }

  const sum = (arr, from, to) => arr.slice(from, to).reduce((s, v) => s + v, 0);
  const avgOf = (from, to) => {
    const n = sum(billCount, from, to);
    return n ? sum(billSum, from, to) / n : 0;
  };
  const avgSeries = billSum.slice(7).map((v, i) => (billCount[i + 7] ? v / billCount[i + 7] : null));

  const current = dayRange(days[7], days[13]);
  const prior = dayRange(days[0], days[6]);
  const figure = (key, label, what, cur, prev, series, format) => ({
    key,
    label,
    period: 'last 7 days',
    hint: `${what} ${current}, compared with ${prior} (Manila time).`,
    value: cur,
    display: format(cur),
    delta: weekDelta(cur, prev),
    series,
  });
  const count = (n) => String(Math.round(n));
  return [
    figure('collected', 'Collected', 'Payments recorded', sum(collected, 7, 14), sum(collected, 0, 7), collected.slice(7), peso),
    figure('visits', 'Visits', 'Visits booked, not counting cancelled or no-show,', sum(visits, 7, 14), sum(visits, 0, 7), visits.slice(7), count),
    figure('patients', 'New patients', 'Patient accounts created', sum(patients, 7, 14), sum(patients, 0, 7), patients.slice(7), count),
    figure('avgBill', 'Average bill', 'Average of bills raised, not counting cancelled bills,', Math.round(avgOf(7, 14)), Math.round(avgOf(0, 7)), avgSeries, peso),
  ];
}

/** Money collected on each of the last 7 Manila days, oldest first. */
export function dailyCollected(store, todayIso) {
  const days = lastDays(todayIso, 7);
  const totals = new Map(days.map((d) => [d, 0]));
  for (const p of store.payments || []) {
    const d = manilaDate(p.created_at);
    if (totals.has(d)) totals.set(d, totals.get(d) + Number(p.amount || 0));
  }
  return days.map((iso) => ({ iso, value: totals.get(iso), isToday: iso === todayIso }));
}

/** Sum of bills raised today (Manila), cancelled ones left out. */
export function billedOn(store, todayIso) {
  return (store.bills || [])
    .filter((b) => b.status !== 'cancelled' && manilaDate(b.created_at) === todayIso)
    .reduce((s, b) => s + Number(b.total_amount || 0), 0);
}

/**
 * How today's clinic hours are used. Per dentist: visits, booked minutes inside
 * the day's hours, which hours hold a visit, and what comes next. Overall:
 * minutes already used, minutes booked ahead, and minutes still free.
 * The day runs 8 AM – 6 PM, stretched to whole hours around any visit outside it.
 */
export function chairTime(store, todayIso, nowMs = Date.now()) {
  const nowMin = manilaDate(new Date(nowMs)) === todayIso ? manilaMinutes(new Date(nowMs)) : todayIso < manilaDate(new Date(nowMs)) ? 24 * 60 : 0;
  const todays = (store.appts || []).filter((a) => (a.date || manilaDate(a.starts_at)) === todayIso && !OFF_BOARD.has(a.status));

  const roster = new Map();
  for (const d of store.dentists || []) {
    roster.set(d.id, { id: d.id, name: dentistName(d.full_name) || 'Dentist', role: d.specialization || 'Dentist' });
  }
  for (const a of todays) {
    if (a.dentist_id && !roster.has(a.dentist_id)) roster.set(a.dentist_id, { id: a.dentist_id, name: a.dentist || 'Dentist', role: 'Dentist' });
  }

  let openMin = CLINIC_OPEN_MIN;
  let closeMin = CLINIC_CLOSE_MIN;
  for (const a of todays) {
    const start = manilaMinutes(a.starts_at);
    if (Number.isNaN(start)) continue;
    openMin = Math.min(openMin, Math.floor(start / 60) * 60);
    closeMin = Math.max(closeMin, Math.min(24 * 60, Math.ceil((start + Number(a.duration || 30)) / 60) * 60));
  }
  const span = closeMin - openMin;

  let usedMin = 0;
  let aheadMin = 0;
  const dentists = [...roster.values()].map((d) => {
    const mine = todays
      .filter((a) => a.dentist_id === d.id)
      .sort((x, y) => String(x.starts_at).localeCompare(String(y.starts_at)));
    const hours = new Array(span / 60).fill(false);
    let booked = 0;
    let next = null;
    let inChair = false;
    for (const a of mine) {
      const start = manilaMinutes(a.starts_at);
      const end = start + Number(a.duration || 30);
      const from = Math.max(start, openMin);
      const to = Math.min(end, closeMin);
      if (to > from) {
        booked += to - from;
        for (let h = Math.floor((from - openMin) / 60); h * 60 + openMin < to; h += 1) hours[h] = true;
        const usedTo = a.status === 'completed' ? to : Math.min(to, Math.max(from, nowMin));
        usedMin += usedTo - from;
        aheadMin += to - usedTo;
      }
      if (start <= nowMin && nowMin < end && a.status !== 'completed') inChair = true;
      if (!next && start > nowMin && a.status !== 'completed') next = a.starts_at;
    }
    return {
      id: d.id,
      name: d.name,
      role: d.role,
      visits: mine.length,
      bookedPct: Math.round((booked / span) * 100),
      hours,
      inChair,
      next,
    };
  });

  dentists.sort((x, y) => y.visits - x.visits || x.name.localeCompare(y.name));
  const capacity = dentists.length * span;
  return {
    openMin,
    closeMin,
    dentists,
    capacity,
    usedMin,
    aheadMin,
    freeMin: Math.max(0, capacity - usedMin - aheadMin),
  };
}

/** Visits per treatment over the last 30 days: the top four, the rest as Other. */
export function treatmentMix(store, todayIso) {
  const from = lastDays(todayIso, 30)[0];
  const counts = new Map();
  for (const a of store.appts || []) {
    const d = a.date || manilaDate(a.starts_at);
    if (d < from || d > todayIso || OFF_BOARD.has(a.status)) continue;
    const name = a.service || 'Dental visit';
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = ranked.slice(0, 4).map(([label, value]) => ({ label, value }));
  const rest = ranked.slice(4).reduce((s, [, v]) => s + v, 0);
  if (rest) top.push({ label: 'Other', value: rest });
  return top;
}

// ---------- Drawing ----------
const SVG_NS = 'http://www.w3.org/2000/svg';
const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};

const TREND_ICONS = {
  collected: '<rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
  visits: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  patients: '<circle cx="9" cy="8" r="4"/><path d="M2 21v-1a7 7 0 0 1 14 0v1M19 8v6M22 11h-6"/>',
  avgBill: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
};

function icon(markup) {
  const node = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  // Static, trusted path data from TREND_ICONS above: parse it as SVG, never as page HTML.
  const doc = new DOMParser().parseFromString(`<svg xmlns="${SVG_NS}">${markup}</svg>`, 'image/svg+xml');
  node.append(...[...doc.documentElement.childNodes].map((n) => document.importNode(n, true)));
  return node;
}

/** A 7-point sparkline; null points break the line. */
export function sparkline(values, { width = 72, height = 28 } = {}) {
  const nums = values.filter((v) => v !== null);
  const max = Math.max(...nums, 0);
  const min = Math.min(...nums, 0);
  const span = max - min || 1;
  const step = width / Math.max(1, values.length - 1);
  const y = (v) => (height - 3 - ((v - min) / span) * (height - 6)).toFixed(1);
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${(i * step).toFixed(1)} ${y(v)} `;
    pen = true;
  });
  const node = svg('svg', { class: 'spark', viewBox: `0 0 ${width} ${height}`, width, height, 'aria-hidden': 'true', preserveAspectRatio: 'none' });
  node.append(svg('path', { class: 'spark-line', d: d.trim() || `M0 ${height - 3} L${width} ${height - 3}` }));
  return node;
}

export function renderTrendCards(host, trends) {
  if (!host) return;
  host.textContent = '';
  for (const t of trends) {
    const delta = el('span', { className: `trend-delta trend-delta--${t.delta.direction}`, textContent: t.delta.label });
    // "Collected (last 7 days)": the period is part of the label, the exact dates are in the hint.
    const name = el('span', { className: 'trend-name', textContent: `${t.label} ` }, el('span', { className: 'trend-period', textContent: `(${t.period})` }));
    const card = el(
      'div',
      { className: 'trend-card', title: t.hint },
      el('p', { className: 'trend-label' }, icon(TREND_ICONS[t.key]), name),
      sparkline(t.series),
      el('p', { className: 'trend-value num', textContent: t.display }),
      delta,
      el('span', { className: 'sr-only', textContent: t.hint })
    );
    card.setAttribute('role', 'listitem');
    host.append(card);
  }
}

const shortDay = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-PH', { weekday: 'short', timeZone: 'UTC' });
const compactPeso = (v) => {
  const n = Number(v || 0);
  if (n >= 1000000) return `₱${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `₱${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `₱${Math.round(n)}`;
};

/** Seven bars of money collected; today's is the teal one and carries its figure. */
export function renderSnapChart(host, days) {
  if (!host) return;
  host.textContent = '';
  const max = Math.max(...days.map((d) => d.value), 0);
  const top = max > 0 ? niceCeil(max) : 1000;
  const axis = el('div', { className: 'snap-axis' });
  [1, 0.5, 0].forEach((f) => axis.append(el('span', { textContent: compactPeso(top * f) })));
  const bars = el('div', { className: 'snap-bars' });
  const labels = el('div', { className: 'snap-days' });
  for (const d of days) {
    const pct = Math.max(2, (d.value / top) * 100);
    const bar = el('span', { className: 'snap-bar' + (d.isToday ? ' is-today' : '') });
    bar.style.height = pct.toFixed(1) + '%';
    if (d.isToday) bar.append(el('span', { className: 'snap-tag num', textContent: compactPeso(d.value) }));
    bars.append(el('div', { className: 'snap-well', title: `${shortDay(d.iso)}: ${peso(d.value)}` }, bar));
    labels.append(el('span', { className: 'snap-day' + (d.isToday ? ' is-today' : ''), textContent: d.isToday ? 'Today' : shortDay(d.iso) }));
  }
  const total = days.reduce((s, d) => s + d.value, 0);
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', `Collected each day for the last 7 days, ${peso(total)} in all. ${days.map((d) => `${d.isToday ? 'Today' : shortDay(d.iso)} ${peso(d.value)}`).join(', ')}.`);
  host.append(el('p', { className: 'snap-chart-title' }, el('span', { textContent: 'Last 7 days' }), el('span', { className: 'num', textContent: peso(total) })), el('div', { className: 'snap-plot' }, axis, bars, labels));
}

function niceCeil(v) {
  const mag = 10 ** Math.floor(Math.log10(v));
  const n = v / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * mag;
}

const initials = (name) =>
  String(name || '')
    .replace(/^(dr\.?|dra\.?)\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '·';

export { initials };

/** "8 AM", "12 PM", "6 PM" for minutes after midnight. */
export function hourLabel(min) {
  const h = Math.floor(min / 60) % 24;
  return `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Chair-time split (used, booked ahead, free) and the per-dentist rows. */
export function renderChairs(splitHost, listHost, data, hoursHost = null) {
  if (hoursHost) hoursHost.textContent = `${hourLabel(data.openMin)} – ${hourLabel(data.closeMin)}`;
  if (splitHost) {
    splitHost.textContent = '';
    const parts = [
      { key: 'used', label: 'Used so far', min: data.usedMin },
      { key: 'ahead', label: 'Booked ahead', min: data.aheadMin },
      { key: 'free', label: 'Free', min: data.freeMin },
    ];
    const cap = data.capacity || 1;
    const legend = el('div', { className: 'chair-legend' });
    const bar = el('div', { className: 'chair-bar' });
    for (const p of parts) {
      const pct = Math.round((p.min / cap) * 100);
      legend.append(el('p', { className: `chair-key chair-key--${p.key}` }, el('span', { textContent: p.label }), el('span', { className: 'num', textContent: `${pct}%` })));
      const seg = el('span', { className: `chair-seg chair-seg--${p.key}` });
      seg.style.flexGrow = String(Math.max(p.min, 0));
      if (p.min > 0) bar.append(seg);
    }
    bar.setAttribute('role', 'img');
    bar.setAttribute(
      'aria-label',
      data.capacity
        ? parts.map((p) => `${p.label} ${Math.round((p.min / cap) * 100)}%`).join(', ')
        : 'No dentists on the roster'
    );
    splitHost.append(legend, bar);
  }

  if (!listHost) return;
  listHost.textContent = '';
  if (!data.dentists.length) {
    listHost.append(el('li', { className: 'empty-line', textContent: 'No active dentists on the roster yet.' }));
    return;
  }
  for (const d of data.dentists) {
    const nextText = d.inChair ? 'In the chair' : d.next ? `Next ${fmtTime(d.next)}` : d.visits ? 'Done for today' : 'Free all day';
    const meter = el('span', { className: 'hour-meter' });
    meter.style.gridTemplateColumns = `repeat(${d.hours.length}, 0.4rem)`;
    d.hours.forEach((on, i) => meter.append(el('i', { className: on ? 'is-on' : '', title: hourLabel(data.openMin + i * 60) })));
    meter.setAttribute('aria-hidden', 'true');
    listHost.append(
      el(
        'li',
        { className: 'dentist-row' },
        el('span', { className: 'desk-initials', textContent: initials(d.name), ariaHidden: 'true' }),
        el('span', { className: 'dentist-who' }, el('span', { className: 'dentist-name', textContent: d.name }), el('span', { className: 'dentist-role', textContent: d.role })),
        el('span', { className: 'dentist-stat' }, el('span', { className: 'num', textContent: `${d.visits} ${d.visits === 1 ? 'visit' : 'visits'}` }), el('span', { className: 'dentist-sub', textContent: nextText })),
        el('span', { className: 'dentist-stat dentist-stat--pct' }, el('span', { className: 'num', textContent: `${d.bookedPct}%` }), el('span', { className: 'dentist-sub', textContent: 'booked' })),
        meter
      )
    );
  }
}
