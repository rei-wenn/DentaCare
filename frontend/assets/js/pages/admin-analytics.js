// Admin Analytics & Revenue Dashboard module.
// Strict XSS safety: builds all DOM and SVG nodes via createElement / createElementNS only.
import { fmtDate, peso } from '../core/format.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TZ = 'Asia/Manila';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

// A themed colour ('var(--chart-ink, #1F3B3D)') can't live in an SVG
// presentation attribute, so fill and stroke given as var() go in as style:
// the chart then repaints itself when the light / dark theme changes.
const svgEl = (tag, attrs = {}, ...kids) => {
  const node = document.createElementNS(SVG_NS, tag);
  const themed = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if ((k === 'fill' || k === 'stroke') && String(v).startsWith('var(')) themed.push([k, String(v)]);
    else node.setAttribute(k, String(v));
  }
  // After the attributes, so a `style` attribute can't wipe them out.
  for (const [k, v] of themed) node.style.setProperty(k, v);
  node.append(...kids);
  return node;
};

const compact = (n) => {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `₱${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
  if (v >= 1000) return `₱${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  return `₱${Math.round(v)}`;
};

const compactCount = (n) => {
  const v = Number(n || 0);
  if (v >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  return String(Math.round(v));
};

function manilaParts(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const iso = d.toLocaleDateString('en-CA', { timeZone: TZ });
  const [y, m, day] = iso.split('-').map(Number);
  return { y, m, day, iso };
}

function manilaMidnight(y, m, day) {
  const mm = String(m).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return new Date(`${y}-${mm}-${dd}T00:00:00+08:00`);
}

function addDaysManila(anchor, days) {
  const shifted = new Date(anchor.getTime() + days * 86_400_000);
  const { y, m, day } = manilaParts(shifted);
  return manilaMidnight(y, m, day);
}

function toDayIsoManila(val) {
  if (!val) return '';
  const str = String(val);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { timeZone: TZ });
}

function inWindow(dateVal, start, end) {
  const iso = toDayIsoManila(dateVal);
  if (!iso) return false;
  const ts = new Date(`${iso}T12:00:00+08:00`).getTime();
  return ts >= start.getTime() && ts < end.getTime();
}

// =====================================================================
// Pure Data & Calculation Helpers (exported for unit tests)
// =====================================================================

export function buildTimeBuckets(unit = 'month', nowDate = new Date()) {
  const n = { day: 14, week: 12, month: 12, year: 5 }[unit] || 12;
  const { y, m, day } = manilaParts(nowDate);
  const today = manilaMidnight(y, m, day);
  const out = [];

  for (let i = n - 1; i >= 0; i--) {
    let start;
    let end;
    let label;
    if (unit === 'day') {
      start = addDaysManila(today, -i);
      end = addDaysManila(start, 1);
      label = start.toLocaleDateString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric' });
    } else if (unit === 'week') {
      start = addDaysManila(today, -i * 7 - 6);
      end = addDaysManila(start, 7);
      label = start.toLocaleDateString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric' });
    } else if (unit === 'month') {
      const target = new Date(Date.UTC(y, m - 1 - i, 1));
      const ty = target.getUTCFullYear();
      const tm = target.getUTCMonth() + 1;
      const next = new Date(Date.UTC(ty, tm, 1));
      start = manilaMidnight(ty, tm, 1);
      end = manilaMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, 1);
      label = start.toLocaleDateString('en-PH', { timeZone: TZ, month: 'short' });
    } else {
      const ty = y - i;
      start = manilaMidnight(ty, 1, 1);
      end = manilaMidnight(ty + 1, 1, 1);
      label = String(ty);
    }
    out.push({ start, end, label });
  }
  return out;
}

export function computeDeltaPercent(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev <= 0) {
    if (cur > 0) return { pct: 100, direction: 'up', label: 'New' };
    return { pct: 0, direction: 'none', label: 'No prior data' };
  }
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct > 0) return { pct, direction: 'up', label: `+${pct}% vs prior` };
  if (pct < 0) return { pct, direction: 'down', label: `${pct}% vs prior` };
  return { pct: 0, direction: 'flat', label: '0% vs prior' };
}

export function computeAnalyticsSeries({ appts = [], bills = [], payments = [], unit = 'month', nowDate = new Date() }) {
  const buckets = buildTimeBuckets(unit, nowDate);
  const from = buckets[0].start;
  const to = buckets[buckets.length - 1].end;

  const activeAppts = (appts || []).filter((a) => String(a?.status || '').toLowerCase() !== 'cancelled' && (a?.starts_at || a?.date));
  const activeBills = (bills || []).filter((b) => String(b?.status || '').toLowerCase() !== 'cancelled' && b?.created_at);
  const cancelledBillIds = new Set(
    (bills || [])
      .filter((b) => String(b?.status || '').toLowerCase() === 'cancelled' && b?.id)
      .map((b) => b.id)
  );
  const validPayments = (payments || []).filter(
    (p) => p && Number(p.amount ?? 0) > 0 && p.created_at && !cancelledBillIds.has(p.billing_id)
  );
  const usePayments = validPayments.length > 0;

  const appointments = buckets.map((b) => activeAppts.filter((a) => inWindow(a.date || a.starts_at, b.start, b.end)).length);
  const uniquePatients = buckets.map((b) => {
    const inB = activeAppts.filter((a) => inWindow(a.date || a.starts_at, b.start, b.end));
    return new Set(inB.map((a) => a.patient || a.patient_id || a.name)).size;
  });
  const billedSales = buckets.map((b) =>
    activeBills
      .filter((bill) => inWindow(bill.created_at, b.start, b.end))
      .reduce((sum, bill) => sum + Number(bill.total_amount ?? 0), 0)
  );
  const collectedRevenue = buckets.map((b) => {
    if (usePayments) {
      return validPayments
        .filter((p) => inWindow(p.created_at, b.start, b.end))
        .reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
    }
    return activeBills
      .filter((bill) => inWindow(bill.created_at, b.start, b.end))
      .reduce((sum, bill) => sum + Number(bill.amount_paid ?? 0), 0);
  });

  const inRangeAppts = activeAppts.filter((a) => inWindow(a.date || a.starts_at, from, to));
  const inRangeBills = activeBills.filter((b) => inWindow(b.created_at, from, to));
  const totalUnique = new Set(inRangeAppts.map((a) => a.patient || a.patient_id || a.name)).size;
  const totalAppts = inRangeAppts.length;
  const totalBilled = billedSales.reduce((x, y) => x + y, 0);
  const totalCollected = collectedRevenue.reduce((x, y) => x + y, 0);
  const paidBillCount = inRangeBills.filter((b) => Number(b.amount_paid ?? 0) > 0).length;
  const avgTicket = paidBillCount > 0 ? Math.round(totalCollected / paidBillCount) : 0;

  const mid = Math.floor(buckets.length / 2);
  const sumSlice = (arr, s, e) => arr.slice(s, e).reduce((x, y) => x + y, 0);
  const deltas = {
    patients: computeDeltaPercent(sumSlice(uniquePatients, mid, buckets.length), sumSlice(uniquePatients, 0, mid)),
    appointments: computeDeltaPercent(sumSlice(appointments, mid, buckets.length), sumSlice(appointments, 0, mid)),
    collected: computeDeltaPercent(sumSlice(collectedRevenue, mid, buckets.length), sumSlice(collectedRevenue, 0, mid)),
    billed: computeDeltaPercent(sumSlice(billedSales, mid, buckets.length), sumSlice(billedSales, 0, mid)),
  };

  const rows = buckets.map((b, i) => ({
    period: b.label,
    patients: uniquePatients[i],
    appointments: appointments[i],
    billed_php: billedSales[i],
    revenue_php: collectedRevenue[i],
  }));

  return {
    buckets,
    from,
    to,
    labels: buckets.map((b) => b.label),
    appointments,
    uniquePatients,
    billedSales,
    collectedRevenue,
    totals: {
      uniquePatients: totalUnique,
      appointments: totalAppts,
      billedSales: totalBilled,
      collectedRevenue: totalCollected,
      avgTicket,
    },
    deltas,
    rows,
  };
}

export function computeRevenueSummary({
  bills = [],
  payments = [],
  appts = [],
  services = [],
  unit = 'month',
  nowDate = new Date(),
}) {
  const series = computeAnalyticsSeries({ appts, bills, payments, unit, nowDate });
  const { from, to } = series;

  const activeBills = (bills || []).filter(
    (b) => String(b?.status || '').toLowerCase() !== 'cancelled' && b?.created_at && inWindow(b.created_at, from, to)
  );
  const cancelledBillIds = new Set(
    (bills || [])
      .filter((b) => String(b?.status || '').toLowerCase() === 'cancelled' && b?.id)
      .map((b) => b.id)
  );
  const rangePayments = (payments || []).filter(
    (p) => p && Number(p.amount ?? 0) > 0 && p.created_at && !cancelledBillIds.has(p.billing_id) && inWindow(p.created_at, from, to)
  );

  const grossBilled = activeBills.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
  const collectedFromBills = activeBills.reduce((s, b) => s + Number(b.amount_paid ?? 0), 0);
  const collectedRevenue = rangePayments.length
    ? rangePayments.reduce((s, p) => s + Number(p.amount ?? 0), 0)
    : collectedFromBills;

  const outstandingBalance = activeBills.reduce((s, b) => {
    const bal = b.balance != null ? Number(b.balance) : Math.max(0, Number(b.total_amount ?? 0) - Number(b.amount_paid ?? 0));
    return s + Math.max(0, bal);
  }, 0);

  const collectionRate = grossBilled > 0 ? Math.min(100, Math.round((collectedRevenue / grossBilled) * 100)) : 0;
  const paidCount = activeBills.filter((b) => b.status === 'paid').length;
  const partialCount = activeBills.filter((b) => b.status === 'partial').length;
  const unpaidCount = activeBills.filter((b) => b.status === 'unpaid').length;
  const avgBillValue = activeBills.length ? Math.round(grossBilled / activeBills.length) : 0;

  // Payment methods breakdown
  const methodTotals = new Map();
  const addMethod = (rawMethod, amount) => {
    const key = normalizeMethodLabel(rawMethod);
    const cur = methodTotals.get(key) || { method: key, amount: 0, count: 0 };
    cur.amount += Number(amount || 0);
    cur.count += 1;
    methodTotals.set(key, cur);
  };
  if (rangePayments.length) {
    rangePayments.forEach((p) => addMethod(p.payment_method, p.amount));
  } else {
    activeBills.forEach((b) => {
      if (Number(b.amount_paid ?? 0) > 0) addMethod('Recorded payment', b.amount_paid);
    });
  }
  const methodDenominator = [...methodTotals.values()].reduce((s, m) => s + m.amount, 0) || 1;
  const paymentMethods = [...methodTotals.values()]
    .sort((a, b) => b.amount - a.amount)
    .map((m) => ({ ...m, share: Math.round((m.amount / methodDenominator) * 100) }));

  // Service price lookup for estimated contribution across active range appointments
  const priceMap = new Map();
  (services || []).forEach((s) => {
    if (s?.name) priceMap.set(String(s.name).toLowerCase(), Number(s.price ?? 0));
  });
  const activeAppts = (appts || []).filter(
    (a) => String(a?.status || '').toLowerCase() !== 'cancelled' && inWindow(a.date || a.starts_at, from, to)
  );

  const svcMap = new Map();
  const dentMap = new Map();
  activeAppts.forEach((a) => {
    const svcName = a.service || 'Dental Visit';
    const estFee = priceMap.get(svcName.toLowerCase()) ?? Number(a.price ?? 0);
    const sc = svcMap.get(svcName) || { name: svcName, visits: 0, revenue: 0 };
    sc.visits += 1;
    sc.revenue += estFee;
    svcMap.set(svcName, sc);

    const dName = a.dentist && a.dentist !== '—' ? a.dentist : 'Clinic Team';
    const dc = dentMap.get(dName) || { name: dName, visits: 0, revenue: 0 };
    dc.visits += 1;
    dc.revenue += estFee;
    dentMap.set(dName, dc);
  });

  const topServices = [...svcMap.values()].sort((a, b) => b.revenue - a.revenue || b.visits - a.visits).slice(0, 8);
  const topDentists = [...dentMap.values()].sort((a, b) => b.revenue - a.revenue || b.visits - a.visits).slice(0, 6);

  // Payment lookup by billing_id for latest method
  const latestMethodByBill = new Map();
  (payments || []).forEach((p) => {
    if (p?.billing_id && !latestMethodByBill.has(p.billing_id)) {
      latestMethodByBill.set(p.billing_id, normalizeMethodLabel(p.payment_method));
    }
  });

  const transactions = (bills || [])
    .filter((b) => b?.created_at && inWindow(b.created_at, from, to))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .map((b) => {
      const total = Number(b.total_amount ?? 0);
      const paid = Number(b.amount_paid ?? 0);
      const bal = b.balance != null ? Number(b.balance) : Math.max(0, total - paid);
      return {
        id: b.id,
        date: toDayIsoManila(b.created_at),
        patientName: b.patientName || b.patient?.full_name || 'Patient',
        description: b.description || 'Dental treatment',
        method: latestMethodByBill.get(b.id) || (paid > 0 ? 'Recorded' : '—'),
        total,
        paid,
        balance: Math.max(0, bal),
        status: String(b.status || 'unpaid').toLowerCase(),
      };
    });

  return {
    series,
    grossBilled,
    collectedRevenue,
    outstandingBalance,
    collectionRate,
    avgBillValue,
    counts: { total: activeBills.length, paid: paidCount, partial: partialCount, unpaid: unpaidCount },
    paymentMethods,
    topServices,
    topDentists,
    transactions,
  };
}

function normalizeMethodLabel(raw) {
  const m = String(raw || 'Cash').trim().toLowerCase();
  if (m.includes('gcash')) return 'GCash';
  if (m.includes('card')) return 'Card';
  if (m.includes('bank') || m.includes('transfer')) return 'Bank Transfer';
  if (m.includes('record')) return 'Recorded payment';
  if (!m) return 'Cash';
  return m.charAt(0).toUpperCase() + m.slice(1);
}

function csvCell(val) {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAnalyticsCsv(rows = []) {
  const header = 'Period,Unique Patients,Appointments,Billed Sales (PHP),Collected Revenue (PHP)';
  const lines = rows.map((r) =>
    [r.period, r.patients, r.appointments, r.billed_php ?? 0, r.revenue_php ?? 0].map(csvCell).join(',')
  );
  return [header, ...lines].join('\r\n');
}

export function buildRevenueCsv(transactions = []) {
  const header = 'Date,Patient,Description,Method,Total (PHP),Paid (PHP),Balance (PHP),Status';
  const lines = transactions.map((t) =>
    [t.date, t.patientName, t.description, t.method, t.total, t.paid, t.balance, t.status].map(csvCell).join(',')
  );
  return [header, ...lines].join('\r\n');
}

// =====================================================================
// Smooth Bezier Path & Interactive SVG Charts
// =====================================================================

function smoothSvgPath(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export function renderInteractiveTrendChart(
  host,
  { labels = [], series = [], valueFormatter = String, tickFormatter = compactCount, mode = 'area', emptyMessage = 'No data in this period yet.' }
) {
  if (!host) return;
  host.textContent = '';

  if (!labels.length || !series.length) {
    host.append(el('p', { className: 'x-empty', textContent: emptyMessage }));
    return;
  }

  host._ichartResize?.disconnect();
  const state = series.map((s) => ({ ...s, visible: true }));
  let drawnWidth = 0;
  const wrap = el('div', { className: 'ichart-wrap' });
  const legend = el('div', { className: 'ichart-legend', role: 'group', ariaLabel: 'Chart series toggles' });
  const canvasBox = el('div', { className: 'ichart-stage' });
  const tooltip = el('div', { className: 'ichart-tooltip', hidden: true });
  canvasBox.append(tooltip);
  wrap.append(legend, canvasBox);
  host.append(wrap);

  function draw() {
    const existingSvg = canvasBox.querySelector('svg');
    if (existingSvg) existingSvg.remove();
    tooltip.hidden = true;

    const visibleSeries = state.filter((s) => s.visible);
    if (!visibleSeries.length) {
      canvasBox.prepend(el('p', { className: 'x-empty', textContent: 'Select a metric above to display the chart.' }));
      return;
    }

    const oldEmpty = canvasBox.querySelector('.x-empty');
    if (oldEmpty) oldEmpty.remove();

    // Draw at the stage's real width so axis text keeps its CSS size on every card.
    const W = Math.max(280, Math.round(canvasBox.clientWidth || 720));
    const H = W >= 900 ? 300 : 248;
    drawnWidth = W;
    const pad = { top: 20, right: 20, bottom: 32, left: 54 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const allVals = visibleSeries.flatMap((s) => s.values.map((v) => Number(v || 0)));
    const rawMax = Math.max(...allVals, 1);
    const tickStep = niceStep(rawMax / 4);
    const gridSteps = Math.max(1, Math.ceil(rawMax / tickStep));
    const maxVal = tickStep * gridSteps;

    const yFor = (val) => pad.top + plotH - (Number(val || 0) / maxVal) * plotH;
    const stepX = plotW / labels.length;
    const xFor = (i) => (mode === 'area' && labels.length > 1 ? pad.left + (i / (labels.length - 1)) * plotW : pad.left + stepX * i + stepX / 2);

    const svg = svgEl('svg', {
      class: 'ichart-svg',
      viewBox: `0 0 ${W} ${H}`,
      preserveAspectRatio: 'xMidYMid meet',
      role: 'img',
      'aria-label': visibleSeries.map((s) => s.name).join(' and ') + ' chart',
    });

    // Grid lines + Y-axis ticks on round values
    for (let g = 0; g <= gridSteps; g++) {
      const ratio = g / gridSteps;
      const y = pad.top + plotH * (1 - ratio);
      const val = maxVal * ratio;
      svg.append(
        svgEl('line', {
          class: 'ichart-grid',
          x1: pad.left,
          x2: W - pad.right,
          y1: y.toFixed(1),
          y2: y.toFixed(1),
        }),
        svgEl(
          'text',
          {
            class: 'ichart-axis',
            x: pad.left - 8,
            y: (y + 4).toFixed(1),
            'text-anchor': 'end',
          },
          tickFormatter(val)
        )
      );
    }

    // Vertical crosshair guide
    const crosshair = svgEl('line', {
      class: 'ichart-crosshair',
      x1: 0,
      x2: 0,
      y1: pad.top,
      y2: pad.top + plotH,
      visibility: 'hidden',
    });
    svg.append(crosshair);

    const pointRefs = labels.map(() => []);
    const barRefs = labels.map(() => []);

    if (mode === 'area') {
      visibleSeries.forEach((s) => {
        const pts = labels.map((_, i) => ({ x: xFor(i), y: yFor(s.values[i]) }));
        const linePath = smoothSvgPath(pts);
        const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

        svg.append(
          svgEl('path', {
            class: 'ichart-area',
            d: areaPath,
            fill: s.fill || 'rgba(44, 122, 128, 0.14)',
          }),
          svgEl('path', {
            class: 'ichart-line',
            d: linePath,
            pathLength: '1',
            stroke: s.color || '#2C7A80',
          })
        );

        pts.forEach((pt, idx) => {
          const dot = svgEl('circle', {
            class: 'ichart-dot',
            cx: pt.x.toFixed(1),
            cy: pt.y.toFixed(1),
            r: '4',
            fill: 'var(--desk-card, var(--bg-card, #FFFFFF))',
            stroke: s.color || '#2C7A80',
            style: `--bar-i:${idx}`,
          });
          svg.append(dot);
          pointRefs[idx].push(dot);
        });
      });
    } else {
      // Grouped bars: one solid bar per series in each slot, square at the
      // baseline and rounded on top. Zero values draw nothing.
      const n = visibleSeries.length;
      const gap = n > 1 ? 3 : 0;
      const barW = Math.max(4, Math.min(22, (stepX * 0.72 - gap * (n - 1)) / n));
      const groupW = barW * n + gap * (n - 1);
      const baseY = pad.top + plotH;
      visibleSeries.forEach((s, sIdx) => {
        labels.forEach((_, idx) => {
          const val = Number(s.values[idx] || 0);
          if (val <= 0) return;
          const y = Math.min(yFor(val), baseY - 2);
          const h = baseY - y;
          const x = xFor(idx) - groupW / 2 + (barW + gap) * sIdx;
          const r = Math.min(4, barW / 2, h);
          const d =
            `M ${x.toFixed(1)} ${baseY.toFixed(1)}` +
            ` V ${(y + r).toFixed(1)}` +
            ` Q ${x.toFixed(1)} ${y.toFixed(1)} ${(x + r).toFixed(1)} ${y.toFixed(1)}` +
            ` H ${(x + barW - r).toFixed(1)}` +
            ` Q ${(x + barW).toFixed(1)} ${y.toFixed(1)} ${(x + barW).toFixed(1)} ${(y + r).toFixed(1)}` +
            ` V ${baseY.toFixed(1)} Z`;
          const bar = svgEl('path', {
            class: 'ichart-bar',
            d,
            fill: s.color || '#2C7A80',
            style: `--bar-i:${idx}`,
          });
          svg.append(bar);
          barRefs[idx].push(bar);
        });
      });
    }

    // X-axis labels (thin gracefully so dense 14d/12w labels never collide)
    const labelEvery = labels.length > 10 ? 2 : 1;
    labels.forEach((lbl, idx) => {
      if (idx % labelEvery !== 0 && idx !== labels.length - 1) return;
      svg.append(
        svgEl(
          'text',
          {
            class: 'ichart-axis',
            x: xFor(idx).toFixed(1),
            y: H - 8,
            'text-anchor': 'middle',
          },
          lbl
        )
      );
    });

    // Interactive column hit targets
    const showBucket = (idx) => {
      const x = xFor(idx);
      crosshair.setAttribute('x1', x.toFixed(1));
      crosshair.setAttribute('x2', x.toFixed(1));
      crosshair.setAttribute('visibility', 'visible');

      pointRefs.forEach((dots, i) => dots.forEach((d) => d.classList.toggle('is-active', i === idx)));
      barRefs.forEach((rects, i) => rects.forEach((r) => r.classList.toggle('is-active', i === idx)));

      tooltip.textContent = '';
      tooltip.append(el('div', { className: 'ichart-tip-title', textContent: labels[idx] }));
      visibleSeries.forEach((s) => {
        const row = el(
          'div',
          { className: 'ichart-tip-row' },
          el('span', { className: 'ichart-dot-swatch', style: `background:${s.color}` }),
          el('span', { textContent: s.name + ':' }),
          el('strong', { textContent: valueFormatter(s.values[idx]) })
        );
        tooltip.append(row);
      });

      const pctX = (x / W) * 100;
      tooltip.style.left = pctX > 58 ? 'auto' : `${Math.min(82, Math.max(8, pctX))}%`;
      tooltip.style.right = pctX > 58 ? `${Math.max(4, 100 - pctX)}%` : 'auto';
      tooltip.hidden = false;
    };

    const clearBucket = () => {
      crosshair.setAttribute('visibility', 'hidden');
      pointRefs.forEach((dots) => dots.forEach((d) => d.classList.remove('is-active')));
      barRefs.forEach((rects) => rects.forEach((r) => r.classList.remove('is-active')));
      tooltip.hidden = true;
    };

    labels.forEach((lbl, idx) => {
      const hitW = mode === 'area' && labels.length > 1 ? plotW / (labels.length - 1) : stepX;
      const hx = mode === 'area' && labels.length > 1 ? Math.max(pad.left, xFor(idx) - hitW / 2) : pad.left + stepX * idx;
      const summary = visibleSeries.map((s) => `${s.name}: ${valueFormatter(s.values[idx])}`).join(', ');
      const hit = svgEl('rect', {
        class: 'ichart-hit',
        x: hx.toFixed(1),
        y: pad.top,
        width: hitW.toFixed(1),
        height: plotH,
        tabindex: '0',
        role: 'button',
        'aria-label': `${lbl}, ${summary}`,
      });
      hit.addEventListener('pointerenter', () => showBucket(idx));
      hit.addEventListener('focus', () => showBucket(idx));
      hit.addEventListener('blur', clearBucket);
      svg.append(hit);
    });

    svg.addEventListener('pointerleave', clearBucket);
    canvasBox.prepend(svg);
  }

  state.forEach((s) => {
    const total = s.values.reduce((a, b) => a + Number(b || 0), 0);
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'ichart-series-btn',
        ariaPressed: 'true',
      },
      el('span', { className: 'ichart-dot-swatch', style: `background:${s.color}` }),
      el('span', { textContent: s.name }),
      el('strong', { textContent: valueFormatter(total) })
    );
    btn.addEventListener('click', () => {
      s.visible = !s.visible;
      btn.setAttribute('aria-pressed', String(s.visible));
      btn.classList.toggle('is-off', !s.visible);
      draw();
    });
    legend.append(btn);
  });

  draw();

  // Redraw when the card changes width (view shown, window resized), not on every pixel.
  if (typeof ResizeObserver === 'function') {
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const width = Math.round(canvasBox.clientWidth);
        if (width && Math.abs(width - drawnWidth) > 8) draw();
      });
    });
    observer.observe(canvasBox);
    host._ichartResize = observer;
  }
}

/** A round step (1, 2, 2.5 or 5 times a power of ten) at or above `raw`. */
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const f = raw / power;
  // Counts and pesos never need fractional ticks.
  return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * power);
}

export function renderInteractiveDonutChart(
  host,
  segments = [],
  { centerTitle = '0', centerSub = 'Total', valueFormatter = String, emptyMessage = 'No data yet.' }
) {
  if (!host) return;
  host.textContent = '';

  const nonZero = segments.filter((s) => Number(s.value || 0) > 0);
  if (!nonZero.length) {
    host.append(el('p', { className: 'x-empty', textContent: emptyMessage }));
    return;
  }

  const total = nonZero.reduce((sum, s) => sum + Number(s.value || 0), 0);
  const wrap = el('div', { className: 'donut-wrap' });
  const svgBox = el('div', { className: 'donut-ring' });
  const centerMain = el('strong', { className: 'donut-center-val', textContent: centerTitle });
  const centerLbl = el('span', { className: 'donut-center-lbl', textContent: centerSub });
  const center = el('div', { className: 'donut-center' }, centerMain, centerLbl);

  const R = 64;
  const C = 2 * Math.PI * R;
  const svg = svgEl('svg', { viewBox: '0 0 168 168', role: 'img', 'aria-label': centerSub });
  svg.append(svgEl('circle', { class: 'donut-track', cx: '84', cy: '84', r: String(R) }));

  const segNodes = [];
  const rowNodes = [];
  const legend = el('div', { className: 'donut-legend' });

  let offset = 0;
  nonZero.forEach((seg, idx) => {
    const share = seg.value / total;
    const len = share * C;
    const circle = svgEl('circle', {
      class: 'donut-seg',
      cx: '84',
      cy: '84',
      r: String(R),
      stroke: seg.color,
      'stroke-dasharray': `${len.toFixed(2)} ${(C - len).toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      tabindex: '0',
      role: 'button',
      'aria-label': `${seg.label}: ${valueFormatter(seg.value)} (${Math.round(share * 100)}%)`,
    });
    offset += len;
    svg.append(circle);
    segNodes.push(circle);

    const row = el(
      'button',
      { type: 'button', className: 'donut-legend-row' },
      el('span', { className: 'ichart-dot-swatch', style: `background:${seg.color}` }),
      el('span', { className: 'donut-legend-name', textContent: seg.label }),
      el('strong', { className: 'donut-legend-val', textContent: valueFormatter(seg.value) }),
      el('span', { className: 'donut-legend-pct', textContent: `${Math.round(share * 100)}%` })
    );
    legend.append(row);
    rowNodes.push(row);

    const focusIdx = () => {
      segNodes.forEach((n, i) => n.classList.toggle('is-active', i === idx));
      rowNodes.forEach((r, i) => r.classList.toggle('is-active', i === idx));
      centerMain.textContent = valueFormatter(seg.value);
      centerLbl.textContent = `${seg.label} (${Math.round(share * 100)}%)`;
    };
    const reset = () => {
      segNodes.forEach((n) => n.classList.remove('is-active'));
      rowNodes.forEach((r) => r.classList.remove('is-active'));
      centerMain.textContent = centerTitle;
      centerLbl.textContent = centerSub;
    };

    circle.addEventListener('pointerenter', focusIdx);
    circle.addEventListener('focus', focusIdx);
    circle.addEventListener('pointerleave', reset);
    circle.addEventListener('blur', reset);
    row.addEventListener('pointerenter', focusIdx);
    row.addEventListener('focus', focusIdx);
    row.addEventListener('pointerleave', reset);
    row.addEventListener('blur', reset);
  });

  svgBox.append(svg, center);
  wrap.append(svgBox, legend);
  host.append(wrap);
}

function renderHorizontalBars(host, rows, emptyMsg = 'No data yet.') {
  if (!host) return;
  host.textContent = '';
  if (!rows.length) {
    host.append(el('p', { className: 'x-empty', textContent: emptyMsg }));
    return;
  }
  rows.forEach(([name, text, ratio, state]) => {
    const fill = el('i');
    fill.style.width = state === 'out' ? '0%' : Math.max(ratio * 100, 2) + '%';
    const metric = el('div', { className: 'metric' });
    if (state) metric.append(el('span', { className: 'hdot hdot--' + state }));
    metric.append(el('div', { className: 'track' }, fill));
    host.append(
      el('div', { className: 'hrow' + (state ? ' hrow--' + state : '') }, el('span', { textContent: name }), metric, el('b', { textContent: text }))
    );
  });
}

/** 9 -> "9 AM", 12 -> "12 PM", 15 -> "3 PM" */
const hourName = (hr) => `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`;
const bookingCount = (n) => `${n} booking${n === 1 ? '' : 's'}`;
const joinAnd = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]);

/**
 * Bookings per starting hour, the busiest hour called out in words above.
 * Bars: labelled columns — every hour is named, its count sits on its
 * column, empty hours are an empty track (not a dot).
 * Area: the same interactive area chart as the other trend cards, following
 * the view's "Show as" switch.
 */
function renderPeakHours(host, hours, counts, emptyMsg, mode = 'bars') {
  if (!host) return;
  host._peakChart?._ichartResize?.disconnect();
  host._peakChart = null;
  host.textContent = '';
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (!total) {
    host.append(el('p', { className: 'x-empty', textContent: emptyMsg }));
    return;
  }

  const max = Math.max(...counts);
  const peaks = hours.filter((_, i) => counts[i] === max).map(hourName);
  host.append(
    el(
      'p',
      { className: 'hours-summary' },
      'Busiest at ',
      el('strong', { textContent: joinAnd(peaks) }),
      ` with ${bookingCount(max)}${peaks.length > 1 ? ' each' : ''}. ${bookingCount(total)} in this range.`
    )
  );

  if (mode === 'area') {
    const chart = el('div', { className: 'ichart-host' });
    host.append(chart);
    host._peakChart = chart;
    renderInteractiveTrendChart(chart, {
      labels: hours.map(hourName),
      mode: 'area',
      valueFormatter: bookingCount,
      tickFormatter: compactCount,
      series: [{ name: 'Bookings', values: counts, color: '#2C7A80', fill: 'rgba(44, 122, 128, 0.16)' }],
    });
    return;
  }

  const cols = el('ol', { className: 'hours-cols', ariaLabel: 'Bookings by start time' });
  cols.style.setProperty('--hours', hours.length);
  hours.forEach((hr, i) => {
    const n = counts[i];
    const [num, half] = hourName(hr).split(' ');
    const fill = el('i');
    fill.style.height = n ? `${Math.max((n / max) * 100, 4)}%` : '0';
    fill.style.setProperty('--bar-i', i);
    const state = n === max ? ' is-peak' : n ? '' : ' is-empty';
    cols.append(
      el(
        'li',
        { className: `hours-col${state}` },
        el('span', { className: 'sr-only', textContent: `${hourName(hr)}: ${bookingCount(n)}` }),
        el('span', { className: 'hours-count', ariaHidden: 'true', textContent: String(n) }),
        el('span', { className: 'hours-bar', ariaHidden: 'true' }, fill),
        el('span', { className: 'hours-label', ariaHidden: 'true' }, num, el('small', { textContent: half }))
      )
    );
  });
  host.append(cols);
}

function renderDeltaPill(delta) {
  if (!delta || delta.direction === 'none') {
    return el('span', { className: 'delta-pill delta-pill--flat', textContent: 'No prior data' });
  }
  // "New" (nothing in the period before) wears the desk's New tag: amber, the colour of change.
  const kind = delta.label === 'New' ? 'new' : delta.direction;
  return el('span', {
    className: `delta-pill delta-pill--${kind}`,
    textContent: delta.label,
  });
}

// A KPI card: the label with its change badge on one line (badge top right),
// the figure, then a caption.
function buildModernKpi(label, value, delta = null, subText = '') {
  const card = el('div', { className: 'stat stat--modern' });
  const head = el('div', { className: 'stat-head' }, el('div', { className: 'lbl', textContent: label }));
  if (delta) head.append(renderDeltaPill(delta));
  card.append(head, el('div', { className: 'num', textContent: String(value) }));
  if (subText) {
    card.append(el('div', { className: 'stat-meta' }, el('span', { className: 'stat-sub', textContent: subText })));
  }
  return card;
}

// =====================================================================
// Analytics & Revenue View Renderers
// =====================================================================

export function renderAnalyticsView({ store, unit = 'month', chartType = 'area' }) {
  const noteEl = document.getElementById('xNote');
  const kpiHost = document.getElementById('xKpis');
  if (!noteEl || !kpiHost) return [];

  const data = computeAnalyticsSeries({
    appts: store.appts,
    bills: store.bills,
    payments: store.payments,
    unit,
  });

  noteEl.textContent = `Showing ${fmtDate(data.from.toISOString())} to ${fmtDate(new Date(data.to.getTime() - 1).toISOString())} · Interactive chart breakdown (Manila time).`;

  const lowStockCount = (store.stock || []).filter((i) => i.qty <= i.min).length;
  const totalCollected = data.totals.collectedRevenue;

  kpiHost.textContent = '';
  kpiHost.append(
    buildModernKpi('Unique patients', data.totals.uniquePatients, data.deltas.patients),
    buildModernKpi('Appointments', data.totals.appointments, data.deltas.appointments),
    buildModernKpi('Collected revenue', peso(totalCollected), data.deltas.collected, `Billed: ${peso(data.totals.billedSales)}`),
    buildModernKpi('Low or out of stock', lowStockCount, null, `${(store.stock || []).length} tracked items`)
  );

  renderInteractiveTrendChart(document.getElementById('chSales'), {
    labels: data.labels,
    mode: chartType,
    valueFormatter: peso,
    tickFormatter: compact,
    series: [
      { name: 'Collected Revenue', values: data.collectedRevenue, color: '#2C7A80', fill: 'rgba(44, 122, 128, 0.16)' },
      { name: 'Billed Sales', values: data.billedSales, color: '#4FB3BE', fill: 'rgba(79, 179, 190, 0.12)' },
    ],
  });

  renderInteractiveTrendChart(document.getElementById('chPatients'), {
    labels: data.labels,
    mode: chartType,
    valueFormatter: (v) => `${Math.round(Number(v || 0))} visits`,
    tickFormatter: compactCount,
    series: [
      { name: 'Appointments', values: data.appointments, color: 'var(--chart-ink, #1F3B3D)', fill: 'var(--chart-ink-wash, rgba(31, 59, 61, 0.14))' },
      { name: 'Unique Patients', values: data.uniquePatients, color: '#4FB3BE', fill: 'rgba(79, 179, 190, 0.14)' },
    ],
  });

  // Status mix donut
  const statusAppts = (store.appts || []).filter((a) => a.starts_at && inWindow(a.date || a.starts_at, data.from, data.to));
  const counts = { completed: 0, confirmed: 0, pending: 0, cancelled: 0, no_show: 0 };
  statusAppts.forEach((a) => {
    const key = String(a.status || 'pending').toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
  });
  renderInteractiveDonutChart(
    document.getElementById('chStatusDonut'),
    [
      { label: 'Completed', value: counts.completed, color: '#16A34A' },
      { label: 'Confirmed', value: counts.confirmed, color: '#2C7A80' },
      { label: 'Pending', value: counts.pending, color: '#D97706' },
      { label: 'Cancelled', value: counts.cancelled, color: '#DC2626' },
      { label: 'No-show', value: counts.no_show, color: '#64748B' },
    ],
    {
      centerTitle: String(statusAppts.length),
      centerSub: 'Total bookings',
      valueFormatter: (v) => `${v} visits`,
      emptyMessage: 'No appointments in this range.',
    }
  );

  // Peak clinic hours (8 AM to 6 PM Asia/Manila)
  const hours = Array.from({ length: 11 }, (_, i) => i + 8);
  const hourCounts = hours.map((hr) =>
    statusAppts.filter((a) => {
      if (a.status === 'cancelled' || !a.starts_at) return false;
      const h = Number(new Date(a.starts_at).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }));
      return h === hr;
    }).length
  );
  renderPeakHours(document.getElementById('chPeakHours'), hours, hourCounts, 'No active hourly bookings yet.', chartType);

  // Top treatments
  const treatCount = {};
  (store.appts || [])
    .filter((a) => a.status !== 'cancelled' && inWindow(a.date || a.starts_at, data.from, data.to))
    .forEach((a) => {
      treatCount[a.service] = (treatCount[a.service] || 0) + 1;
    });
  const topTreats = Object.entries(treatCount).sort((a, b) => b[1] - a[1]).slice(0, 8);
  renderHorizontalBars(
    document.getElementById('chTreat'),
    topTreats.length ? topTreats.map(([n, v]) => [n, `${v} visits`, v / topTreats[0][1]]) : []
  );

  // Stock levels
  renderHorizontalBars(
    document.getElementById('chStock'),
    (store.stock || [])
      .slice()
      .sort((a, b) => a.qty / (a.min || 1) - b.qty / (b.min || 1))
      .slice(0, 8)
      .map((i) => [
        i.name,
        `${i.qty} ${i.unit}`,
        Math.min(1, i.qty / ((i.min || 1) * 2)),
        i.qty === 0 ? 'out' : i.qty <= i.min ? 'low' : '',
      ])
  );

  return data.rows;
}

const METHOD_COLORS = {
  GCash: '#2C7A80',
  Cash: '#16A34A',
  Card: 'var(--chart-ink, #1F3B3D)',
  'Bank Transfer': '#4FB3BE',
  'Recorded payment': '#4FB3BE',
};

const BILL_PILL_TONE = {
  paid: 'completed',
  partial: 'pending',
  unpaid: 'cancelled',
  cancelled: 'no_show',
};

export function renderRevenueView({
  store,
  unit = 'month',
  chartType = 'area',
  search = '',
  statusFilter = '',
  page = 1,
  pageSize = 15,
  onRecordPayment,
}) {
  const noteEl = document.getElementById('revNote');
  const kpiHost = document.getElementById('revKpis');
  if (!noteEl || !kpiHost) return [];

  const summary = computeRevenueSummary({
    bills: store.bills,
    payments: store.payments,
    appts: store.appts,
    services: store.services,
    unit,
  });

  noteEl.textContent = `${fmtDate(summary.series.from.toISOString())} – ${fmtDate(new Date(summary.series.to.getTime() - 1).toISOString())} · Real billing & payment records`;

  kpiHost.textContent = '';
  kpiHost.append(
    buildModernKpi(
      'Collected revenue',
      peso(summary.collectedRevenue),
      summary.series.deltas.collected,
      `${summary.counts.paid} paid in full`
    ),
    buildModernKpi(
      'Gross billed sales',
      peso(summary.grossBilled),
      summary.series.deltas.billed,
      `${summary.counts.total} invoice${summary.counts.total === 1 ? '' : 's'}`
    ),
    buildModernKpi(
      'Outstanding balance',
      peso(summary.outstandingBalance),
      null,
      `${summary.counts.unpaid + summary.counts.partial} open bill${summary.counts.unpaid + summary.counts.partial === 1 ? '' : 's'}`
    ),
    buildModernKpi(
      'Collection rate',
      `${summary.collectionRate}%`,
      null,
      `Avg invoice: ${peso(summary.avgBillValue)}`
    )
  );

  // Full-width Cashflow Chart
  renderInteractiveTrendChart(document.getElementById('revTrendChart'), {
    labels: summary.series.labels,
    mode: chartType,
    valueFormatter: peso,
    tickFormatter: compact,
    series: [
      { name: 'Collected Cashflow', values: summary.series.collectedRevenue, color: '#0E7C82', fill: 'rgba(14, 124, 130, 0.16)' },
      { name: 'Gross Billed', values: summary.series.billedSales, color: '#22A6B3', fill: 'rgba(34, 166, 179, 0.12)' },
    ],
  });

  // Payment Methods Donut
  renderInteractiveDonutChart(
    document.getElementById('revMethodsChart'),
    summary.paymentMethods.map((m) => ({
      label: m.method,
      value: m.amount,
      color: METHOD_COLORS[m.method] || '#64748B',
    })),
    {
      centerTitle: compact(summary.collectedRevenue),
      centerSub: 'Collected total',
      valueFormatter: peso,
      emptyMessage: 'No payments recorded in this period.',
    }
  );

  // Top Services by Estimated Revenue
  const maxSvcRev = summary.topServices[0]?.revenue || 1;
  renderHorizontalBars(
    document.getElementById('revServicesList'),
    summary.topServices.map((s) => [s.name, `${peso(s.revenue)} (${s.visits})`, s.revenue / maxSvcRev]),
    'No treatment revenue data in this period.'
  );

  // Top Dentists Performance
  const maxDentRev = summary.topDentists[0]?.revenue || 1;
  renderHorizontalBars(
    document.getElementById('revDentistsList'),
    summary.topDentists.map((d) => [d.name, `${peso(d.revenue)} (${d.visits})`, d.revenue / maxDentRev]),
    'No dentist activity in this period.'
  );

  // Searchable & Paginated Sales & Payment Ledger
  const q = String(search || '').trim().toLowerCase();
  const filtered = summary.transactions.filter((t) => {
    if (statusFilter && t.status !== statusFilter) return false;
    if (q && !`${t.patientName} ${t.description} ${t.method}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const startIdx = (safePage - 1) * pageSize;
  const visible = filtered.slice(startIdx, startIdx + pageSize);

  const summaryEl = document.getElementById('revLedgerSummary');
  if (summaryEl) {
    const filteredCollected = filtered.reduce((s, t) => s + Number(t.paid || 0), 0);
    summaryEl.textContent = filtered.length
      ? `${filtered.length} record${filtered.length === 1 ? '' : 's'} · ${peso(filteredCollected)} collected`
      : 'No matching records';
  }

  const infoEl = document.getElementById('revPageInfo');
  const pagerControls = document.getElementById('revPagerControls');
  const pageNum = document.getElementById('revPageNum');
  const prevBtn = document.getElementById('revPrevPage');
  const nextBtn = document.getElementById('revNextPage');

  if (infoEl) {
    infoEl.textContent = filtered.length
      ? `Showing ${startIdx + 1}–${startIdx + visible.length} of ${filtered.length} transaction${filtered.length === 1 ? '' : 's'}`
      : '0 transactions';
  }
  if (pagerControls) pagerControls.hidden = filtered.length === 0;
  if (pageNum) pageNum.textContent = `Page ${safePage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = safePage <= 1;
  if (nextBtn) nextBtn.disabled = safePage >= totalPages;

  const tbody = document.getElementById('revLedgerBody');
  if (tbody) {
    tbody.textContent = '';
    if (!visible.length) {
      tbody.append(el('tr', {}, el('td', { colSpan: 7, className: 'empty-line', textContent: 'No sales transactions match the current filter.' })));
    } else {
      visible.forEach((t) => {
        const pill = el('span', {
          className: `status-pill status-pill--${BILL_PILL_TONE[t.status] || 'pending'}`,
          textContent: t.status.charAt(0).toUpperCase() + t.status.slice(1),
        });
        const actionTd = el('td', { 'data-label': 'Action' });
        if (t.status !== 'paid' && t.status !== 'cancelled' && t.balance > 0 && typeof onRecordPayment === 'function') {
          const payBtn = el('button', {
            type: 'button',
            className: 'row-action row-action--primary',
            textContent: 'Record payment',
            onclick: () => onRecordPayment(t.id),
          });
          actionTd.append(payBtn);
        } else {
          actionTd.append(el('span', { className: 'note', textContent: t.status === 'paid' ? 'Settled' : '—' }));
        }

        const methodNode = t.method && t.method !== '—'
          ? el('span', { className: 'rev-method-chip', textContent: t.method })
          : el('span', { className: 'note', textContent: '—' });

        const moneyTd = el(
          'td',
          { 'data-label': 'Paid / Total', className: 'num' },
          el('span', { className: 'rev-paid-amt', textContent: peso(t.paid) }),
          el('span', { className: 'rev-total-of', textContent: ` / ${peso(t.total)}` })
        );

        tbody.append(
          el(
            'tr',
            {},
            el('td', { 'data-label': 'Date', className: 'num', textContent: fmtDate(t.date, 'short') }),
            el('td', { 'data-label': 'Patient', className: 'rev-patient-cell', textContent: t.patientName }),
            el('td', { 'data-label': 'Description', textContent: t.description }),
            el('td', { 'data-label': 'Method' }, methodNode),
            moneyTd,
            el('td', { 'data-label': 'Status' }, pill),
            actionTd
          )
        );
      });
    }
  }

  return summary.transactions;
}
