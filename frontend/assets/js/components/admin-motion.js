// Staff dashboard motion: the "gooey" active pill, number count-ups and the
// staggered view entrance. Dependency-free (no GSAP): a tiny rAF tween with
// power3 easings does the same job.
//
// The pill follows the rule "the leading edge goes first, the trailing edge
// catches up": when the active item moves down, the pill's bottom edge races
// ahead (fast, power3.out) while its top edge follows (slower, power3.inOut),
// so the pill stretches toward the target and then settles into it.

const REDUCED = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const reduced = () => Boolean(REDUCED?.matches);

const ease = {
  out: (t) => 1 - Math.pow(1 - t, 3),
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};

// Tween one numeric key of `state`; a new tween on the same key replaces the old one.
function tween(state, key, to, duration, easeFn, onUpdate) {
  state.__raf ??= {};
  cancelAnimationFrame(state.__raf[key]);
  const from = state[key];
  if (from === to || duration <= 0) {
    state[key] = to;
    onUpdate();
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / (duration * 1000));
    state[key] = from + (to - from) * easeFn(t);
    onUpdate();
    if (t < 1) state.__raf[key] = requestAnimationFrame(step);
  };
  state.__raf[key] = requestAnimationFrame(step);
}

/**
 * Give a container of items a sliding active pill.
 * @param {HTMLElement} host   positioned container holding the items
 * @param {{ item: string, active: string, attr: string }} opts
 */
export function initGooeyPill(host, { item, active, attr }) {
  if (!host || host.__gooey) return;
  const pill = document.createElement('span');
  pill.className = 'gooey-pill';
  pill.setAttribute('aria-hidden', 'true');
  host.prepend(pill);
  host.classList.add('has-gooey-pill');
  const st = { t: 0, b: 0, l: 0, r: 0, ready: false };
  host.__gooey = st;

  const paint = () => {
    pill.style.transform = `translate(${st.l}px, ${st.t}px)`;
    pill.style.width = Math.max(0, st.r - st.l) + 'px';
    pill.style.height = Math.max(0, st.b - st.t) + 'px';
  };

  const measure = () => {
    const target = host.querySelector(`${item}${active}`);
    if (!target || target.offsetParent === null) return null;
    const hostBox = host.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    return {
      t: box.top - hostBox.top + host.scrollTop,
      b: box.bottom - hostBox.top + host.scrollTop,
      l: box.left - hostBox.left + host.scrollLeft,
      r: box.right - hostBox.left + host.scrollLeft,
    };
  };

  const snap = () => {
    const to = measure();
    pill.hidden = !to;
    if (!to) return;
    Object.assign(st, to, { ready: true });
    paint();
  };

  const move = () => {
    const to = measure();
    pill.hidden = !to;
    if (!to) return;
    if (!st.ready || reduced()) return snap();

    const vertical = Math.abs(to.t - st.t) > Math.abs(to.l - st.l);
    const fwd = vertical ? to.t > st.t : to.l > st.l;
    const [lead, trail] = vertical ? (fwd ? ['b', 't'] : ['t', 'b']) : fwd ? ['r', 'l'] : ['l', 'r'];
    const cross = vertical ? ['l', 'r'] : ['t', 'b'];

    tween(st, lead, to[lead], 0.36, ease.out, paint);
    tween(st, trail, to[trail], 0.55, ease.inOut, paint);
    tween(st, cross[0], to[cross[0]], 0.45, ease.inOut, paint);
    tween(st, cross[1], to[cross[1]], 0.45, ease.inOut, paint);
  };

  new MutationObserver(move).observe(host, { attributes: true, subtree: true, attributeFilter: [attr] });
  // Re-measure when the container appears, reflows or changes size (fonts, phone menu)
  new ResizeObserver(snap).observe(host);
  requestAnimationFrame(snap);
}

// ---------- Count-up numbers ----------
const NUM_RE = /^(\D*?)(-?[\d,]+(?:\.\d+)?)(\D*)$/;

/** Set a node's text; when old and new are numbers, roll the digits between them. */
export function countTo(node, text) {
  if (!node) return;
  const next = String(text ?? '—');
  const match = next.match(NUM_RE);
  const prevMatch = (node.dataset.countValue ?? '').match(NUM_RE);
  cancelAnimationFrame(node.__countRaf);
  node.dataset.countValue = next;
  if (!match || reduced()) {
    node.textContent = next;
    return;
  }
  const [, pre, raw, post] = match;
  const to = Number(raw.replace(/,/g, ''));
  const from = prevMatch ? Number(prevMatch[2].replace(/,/g, '')) : 0;
  if (!Number.isFinite(to) || from === to) {
    node.textContent = next;
    return;
  }
  const decimals = (raw.split('.')[1] || '').length;
  const grouped = raw.includes(',') || Math.abs(to) >= 1000;
  const fmt = (v) =>
    pre +
    (grouped
      ? v.toLocaleString('en-PH', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : v.toFixed(decimals)) +
    post;
  const duration = 900;
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    node.textContent = t < 1 ? fmt(from + (to - from) * ease.out(t)) : next;
    if (t < 1) node.__countRaf = requestAnimationFrame(step);
  };
  node.__countRaf = requestAnimationFrame(step);
}

// ---------- Staggered view entrance ----------
const ENTER_ITEMS = [
  ':scope > .view-head',
  ':scope > .view-toolbar',
  ':scope > .needs > *',
  ':scope > .group > .group-title',
  ':scope > .group > .needs > *',
  ':scope > .group > .chart-grid > *',
  ':scope > .kpi-grid > *',
  ':scope > .bulk-bar',
  ':scope > .card',
  ':scope > section.card',
  ':scope > .chart-grid > *',
  ':scope > .today-lower > *',
  ':scope > .rev-lower-grid > *',
  ':scope > .x-list > *',
  ':scope > .pagination-row',
].join(', ');

/** Replay the entrance on a view: items rise in, charts grow, lines draw. */
export function playEntrance(view) {
  if (!view || view.hidden || reduced()) return;
  const items = [...view.querySelectorAll(ENTER_ITEMS)];
  items.forEach((node, i) => {
    node.setAttribute('data-enter', '');
    node.style.setProperty('--enter-i', String(Math.min(i, 12)));
  });
  // Static figures (analytics KPIs, donut centre) roll up from zero on entrance
  view.querySelectorAll('.stat .num, .donut-center-val').forEach((node) => {
    if (!node.dataset.countValue) countTo(node, node.textContent.trim());
  });
  view.classList.remove('is-entering');
  void view.offsetWidth; // restart the CSS animations
  view.classList.add('is-entering');
  clearTimeout(view.__enterTimer);
  view.__enterTimer = setTimeout(() => view.classList.remove('is-entering'), 2200);
}

/** Animate the sidebar's "today so far" ring to a 0–1 ratio. */
export function setRing(fill, ratio) {
  if (!fill) return;
  const pct = Math.max(0, Math.min(1, Number(ratio) || 0)) * 100;
  fill.style.strokeDashoffset = String(100 - pct);
}

/** Replay only the chart draw-in on a view (after a filter, mode or series toggle). */
export function replayCharts(view) {
  if (!view || reduced()) return;
  view.classList.remove('is-charting');
  void view.offsetWidth;
  view.classList.add('is-charting');
  clearTimeout(view.__chartTimer);
  view.__chartTimer = setTimeout(() => view.classList.remove('is-charting'), 1800);
}
