// Inline analytical visualizations for Robi in Admin mode.
// Supports: kpi, bar, line, forecast, donut, and table.
// Strict DOM construction only (createElement / createElementNS, zero innerHTML).

const SVG_NS = 'http://www.w3.org/2000/svg';
const PALETTE = [
  '#0f766e', // teal (primary)
  '#2563eb', // blue
  '#d97706', // amber
  '#7c3aed', // violet
  '#dc2626', // coral/red
  '#059669', // emerald
];

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function fmtVal(value, unit = '', display = '') {
  if (display) return String(display);
  const n = num(value);
  if (/^(php|peso|₱)$/i.test(unit)) return `₱${Math.round(n).toLocaleString('en-US')}`;
  if (unit === '%') return `${Math.round(n)}%`;
  const formatted = Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1);
  return unit ? `${formatted} ${unit}` : formatted;
}

function el(doc, tag, className = '', text = null) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function svgEl(doc, tag, attrs = {}) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function renderKpi(spec, doc) {
  const grid = el(doc, 'div', 'robi-kpi-grid');
  for (const item of Array.isArray(spec.items) ? spec.items.slice(0, 6) : []) {
    const tone = ['good', 'watch', 'info'].includes(item.tone) ? item.tone : 'info';
    const tile = el(doc, 'div', `robi-kpi-tile robi-kpi-tile--${tone}`);
    tile.append(el(doc, 'span', 'robi-kpi-label', item.label || ''));
    tile.append(el(doc, 'strong', 'robi-kpi-value', item.value || '—'));
    if (item.delta) tile.append(el(doc, 'span', 'robi-kpi-delta', item.delta));
    grid.append(tile);
  }
  return grid;
}

function renderBar(spec, doc) {
  const rows = Array.isArray(spec.data) ? spec.data.slice(0, 10) : [];
  const max = Math.max(1, ...rows.map((d) => Math.max(0, num(d.value))));
  const wrap = el(doc, 'div', 'robi-bar-list');
  for (const d of rows) {
    const val = Math.max(0, num(d.value));
    const pctWidth = Math.max(2, Math.round((val / max) * 100));
    const row = el(doc, 'div', 'robi-bar-row');
    const meta = el(doc, 'div', 'robi-bar-meta');
    meta.append(
      el(doc, 'span', 'robi-bar-label', d.label || ''),
      el(doc, 'span', 'robi-bar-val', fmtVal(val, spec.unit, d.display))
    );
    const track = el(doc, 'div', 'robi-bar-track');
    const fill = el(doc, 'div', `robi-bar-fill${d.forecast ? ' robi-bar-fill--forecast' : ''}`);
    fill.style.width = `${pctWidth}%`;
    track.append(fill);
    row.append(meta, track);
    wrap.append(row);
  }
  return wrap;
}

function renderLineOrForecast(spec, doc) {
  const rows = Array.isArray(spec.data) ? spec.data.slice(0, 14) : [];
  const wrap = el(doc, 'div', 'robi-line-wrap');
  if (!rows.length) return wrap;

  const W = 320;
  const H = 136;
  const padL = 14;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = rows.flatMap((d) => [num(d.value), d.high != null ? num(d.high) : num(d.value)]);
  const maxVal = Math.max(1, ...vals);
  const minVal = Math.min(0, ...vals);
  const span = Math.max(1, maxVal - minVal);

  const xAt = (i) => (rows.length === 1 ? padL + plotW / 2 : padL + (i / (rows.length - 1)) * plotW);
  const yAt = (v) => padT + plotH - ((num(v) - minVal) / span) * plotH;

  const svg = svgEl(doc, 'svg', {
    class: 'robi-line-svg',
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': spec.title || 'Trend chart',
  });

  // Baseline grid lines (0%, 50%, 100%)
  for (const frac of [0, 0.5, 1]) {
    const y = (padT + frac * plotH).toFixed(1);
    svg.append(svgEl(doc, 'line', { x1: padL, y1: y, x2: W - padR, y2: y, class: 'robi-line-grid' }));
  }

  // Split into historical segments (solid) and forecast segments (dashed)
  const points = rows.map((d, i) => ({ x: xAt(i), y: yAt(d.value), d }));
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const cur = points[i];
    const isForecast = Boolean(prev.d.forecast || cur.d.forecast);
    svg.append(
      svgEl(doc, 'line', {
        x1: prev.x.toFixed(1),
        y1: prev.y.toFixed(1),
        x2: cur.x.toFixed(1),
        y2: cur.y.toFixed(1),
        class: isForecast ? 'robi-line-seg robi-line-seg--forecast' : 'robi-line-seg',
      })
    );
  }

  // Points and X labels
  const labelEvery = rows.length > 7 ? 2 : 1;
  points.forEach(({ x, y, d }, i) => {
    // Confidence whisker if low/high provided on forecast point
    if (d.forecast && d.low != null && d.high != null) {
      svg.append(
        svgEl(doc, 'line', {
          x1: x.toFixed(1),
          y1: yAt(d.high).toFixed(1),
          x2: x.toFixed(1),
          y2: yAt(d.low).toFixed(1),
          class: 'robi-line-range',
        })
      );
    }
    const dot = svgEl(doc, 'circle', {
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: d.forecast ? 4 : 3.2,
      class: d.forecast ? 'robi-line-dot robi-line-dot--forecast' : 'robi-line-dot',
    });
    const titleNode = svgEl(doc, 'title');
    titleNode.textContent = `${d.label}${d.forecast ? ' (forecast)' : ''}: ${fmtVal(d.value, spec.unit, d.display)}`;
    dot.append(titleNode);
    svg.append(dot);

    if (i % labelEvery === 0 || i === rows.length - 1) {
      const lbl = svgEl(doc, 'text', {
        x: x.toFixed(1),
        y: (H - 6).toFixed(1),
        'text-anchor': i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle',
        class: 'robi-line-xlabel',
      });
      lbl.textContent = d.label;
      svg.append(lbl);
    }
  });

  wrap.append(svg);

  // Compact value strip under the SVG for exact readability
  const strip = el(doc, 'div', 'robi-line-strip');
  const hasForecast = rows.some((d) => d.forecast);
  const latestActual = [...rows].reverse().find((d) => !d.forecast);
  const latestForecast = [...rows].reverse().find((d) => d.forecast);
  if (latestActual) {
    strip.append(
      el(doc, 'span', 'robi-line-pill', `${latestActual.label}: ${fmtVal(latestActual.value, spec.unit, latestActual.display)}`)
    );
  }
  if (hasForecast && latestForecast) {
    strip.append(
      el(
        doc,
        'span',
        'robi-line-pill robi-line-pill--forecast',
        `Forecast ${latestForecast.label}: ${fmtVal(latestForecast.value, spec.unit, latestForecast.display)}`
      )
    );
  }
  if (strip.childNodes.length) wrap.append(strip);
  return wrap;
}

function renderDonut(spec, doc) {
  const rows = (Array.isArray(spec.data) ? spec.data : []).filter((d) => num(d.value) > 0).slice(0, 6);
  const total = rows.reduce((s, d) => s + num(d.value), 0) || 1;
  const wrap = el(doc, 'div', 'robi-donut-wrap');

  const r = 34;
  const circ = 2 * Math.PI * r;
  const svg = svgEl(doc, 'svg', {
    class: 'robi-donut-svg',
    viewBox: '0 0 96 96',
    role: 'img',
    'aria-label': spec.title || 'Distribution chart',
  });
  svg.append(svgEl(doc, 'circle', { cx: 48, cy: 48, r, class: 'robi-donut-track' }));

  let offset = 0;
  rows.forEach((d, idx) => {
    const share = num(d.value) / total;
    const dash = share * circ;
    const seg = svgEl(doc, 'circle', {
      cx: 48,
      cy: 48,
      r,
      fill: 'none',
      stroke: PALETTE[idx % PALETTE.length],
      'stroke-width': 13,
      'stroke-dasharray': `${dash.toFixed(2)} ${(circ - dash).toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      transform: 'rotate(-90 48 48)',
    });
    const t = svgEl(doc, 'title');
    t.textContent = `${d.label}: ${fmtVal(d.value, spec.unit, d.display)}`;
    seg.append(t);
    svg.append(seg);
    offset += dash;
  });

  const legend = el(doc, 'ul', 'robi-donut-legend');
  rows.forEach((d, idx) => {
    const li = el(doc, 'li', 'robi-donut-item');
    const swatch = el(doc, 'span', 'robi-donut-swatch');
    swatch.style.backgroundColor = PALETTE[idx % PALETTE.length];
    const pctShare = Math.round((num(d.value) / total) * 100);
    const valText = d.display || (spec.unit === '%' ? `${Math.round(num(d.value))}%` : `${fmtVal(d.value, spec.unit)} (${pctShare}%)`);
    li.append(swatch, el(doc, 'span', 'robi-donut-name', d.label), el(doc, 'span', 'robi-donut-val', valText));
    legend.append(li);
  });

  wrap.append(svg, legend);
  return wrap;
}

function renderTable(spec, doc) {
  const wrap = el(doc, 'div', 'robi-table-wrap');
  const table = el(doc, 'table', 'robi-chart-table');
  const cols = Array.isArray(spec.columns) ? spec.columns : [];
  const rows = Array.isArray(spec.rows) ? spec.rows : [];
  if (cols.length) {
    const thead = doc.createElement('thead');
    const tr = doc.createElement('tr');
    for (const c of cols) tr.append(el(doc, 'th', '', c));
    thead.append(tr);
    table.append(thead);
  }
  const tbody = doc.createElement('tbody');
  for (const r of rows) {
    const tr = doc.createElement('tr');
    for (const cell of Array.isArray(r) ? r : []) tr.append(el(doc, 'td', '', cell));
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
  return wrap;
}

/** Render a single validated chart specification into a figure card element. */
export function renderVisual(spec, doc = document) {
  if (!spec || typeof spec !== 'object' || !spec.type) return null;
  const card = el(doc, 'figure', `robi-chart-card robi-chart-card--${spec.type}`);
  const head = el(doc, 'div', 'robi-chart-head');
  if (spec.title) head.append(el(doc, 'strong', 'robi-chart-title', spec.title));
  if (spec.dateRange) head.append(el(doc, 'span', 'robi-chart-range', spec.dateRange));
  if (head.childNodes.length) card.append(head);

  let body = null;
  switch (spec.type) {
    case 'kpi':
      body = renderKpi(spec, doc);
      break;
    case 'bar':
      body = renderBar(spec, doc);
      break;
    case 'line':
    case 'forecast':
      body = renderLineOrForecast(spec, doc);
      break;
    case 'donut':
      body = renderDonut(spec, doc);
      break;
    case 'table':
      body = renderTable(spec, doc);
      break;
    default:
      return null;
  }
  if (body) card.append(body);
  if (spec.caption) card.append(el(doc, 'figcaption', 'robi-chart-caption', spec.caption));
  return card;
}

/** Render an array of chart specs into a container div (or null if empty). */
export function renderVisuals(visuals = [], doc = document) {
  if (!Array.isArray(visuals) || !visuals.length) return null;
  const host = el(doc, 'div', 'robi-charts-stack');
  for (const spec of visuals.slice(0, 3)) {
    const card = renderVisual(spec, doc);
    if (card) host.append(card);
  }
  return host.childNodes.length ? host : null;
}
