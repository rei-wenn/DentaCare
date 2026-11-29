// Robi reads the staff dashboard the way the admin sees it: every card on the
// view that is open (its title, note, totals, and every row of its chart,
// list or table), so a question about anything on the screen ("what are our
// payment methods?", "what are the peak clinic hours?") gets the numbers that
// are shown there. Charts are read from their own labels (the accessible text
// each chart writes for every bar, slice and point), never guessed.
//
// readDashboardCards() is the DOM part; the rest is plain data and is tested
// without a browser.

/** A card on a staff view, or a KPI tile. Robi's own card is not one. */
const CARD_SELECTOR = 'section.card, .stat';
/** One line of a card: a list item, a bar, a legend row, a table row, a fact. */
const ITEM_SELECTOR = 'li, tr, .hrow, .donut-legend-row, .ichart-series-btn, dl > div';
/** A sentence of the card that is not a row: the chart's summary, an empty-state note. */
const SUMMARY_SELECTOR = 'p, .donut-center';
/** Never read: pop-ups that only show on hover, and controls that are not content. */
const SKIP_SELECTOR = '.ichart-tooltip, script, style, template, input, select, textarea, [hidden]';

const INLINE_TAGS = /^(SMALL|B|STRONG|EM|I|SPAN|SUB|SUP)$/;

/** Rows kept per card: a long table is summed up after these. */
const MAX_ROWS = 14;

const clean = (text, max = 200) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const textOf = (el) => clean(typeof el?.innerText === 'string' && el.innerText.trim() ? el.innerText : el?.textContent);

/** Shown on screen (Robi's panel excluded). Screen-reader-only text counts: it is the chart's own label. */
function visible(el, exclude) {
  if (!el || (exclude && exclude.contains(el))) return false;
  if (el.closest('[hidden]')) return false;
  return el.getClientRects().length > 0 || !!el.closest('.sr-only');
}

/** A row's words: its screen-reader label when it has one, else its parts joined. */
function rowText(row) {
  const label = row.querySelector?.('.sr-only');
  if (label && clean(label.textContent)) return clean(label.textContent);
  if (row.tagName === 'TR') {
    const cells = [...row.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
    const parts = cells.map((c) => clean(c.textContent, 80)).filter(Boolean);
    return parts.join(' · ');
  }
  // The parts of the row in order: "Teeth Whitening", "₱59,500 (17)". A part
  // is an element holding only text or small inline words ("10 <small>AM</small>").
  const inlineOnly = (node) => [...node.children].every((c) => INLINE_TAGS.test(c.tagName) && !c.children.length);
  const parts = [];
  const walk = (node) => {
    for (const child of node.children || []) {
      if (child.matches?.(SKIP_SELECTOR) || /^svg$/i.test(child.tagName)) continue;
      if (child.children?.length && !inlineOnly(child)) {
        walk(child);
        continue;
      }
      const t = clean(child.textContent, 80);
      if (t) parts.push(t);
    }
  };
  walk(row);
  if (!parts.length) return clean(row.textContent, 160);
  // A low or empty stock bar says so in its colour only: put it in words.
  const cls = String(row.className || '');
  const state = /\bhrow--out\b/.test(cls) ? 'out of stock' : /\bhrow--low\b/.test(cls) ? 'low' : '';
  const [name, ...rest] = parts;
  const line = rest.length ? `${name}: ${rest.join(' · ')}` : name;
  return state ? `${line} (${state})` : line;
}

/** The header cells of a table, so a row can be read as "Patient: Ana · Status: Paid". */
function tableHeaders(table) {
  const head = table?.querySelector?.('thead tr');
  return head ? [...head.children].map((c) => clean(c.textContent, 30)) : [];
}

/**
 * One card as plain data: { title, note, summary: [], rows: [], more }.
 * `exclude` is Robi's own panel.
 */
export function readCardElement(card, { exclude = null } = {}) {
  const heading = card.matches?.('.stat') ? card.querySelector('.lbl') : card.querySelector('h1, h2, h3, h4');
  const title = clean(heading?.textContent, 90);
  const head = heading?.parentElement && heading.parentElement !== card ? heading.parentElement : null;
  const note = clean(head?.querySelector?.('.note')?.textContent, 90);
  const summary = [];
  const rows = [];
  let more = 0;

  if (card.matches?.('.stat')) {
    const value = clean(card.querySelector('.num')?.textContent, 40);
    // The change badge (top right, beside the label) and the caption are
    // separate words: "New · Billed: ₱42,500".
    const badge = clean(card.querySelector('.delta-pill')?.textContent, 40);
    const metaEl = card.querySelector('.stat-meta');
    const caption = metaEl
      ? [...metaEl.children].map((c) => clean(c.textContent, 80)).filter(Boolean).join(' · ') || clean(metaEl.textContent, 120)
      : '';
    const meta = [badge, caption].filter(Boolean).join(' · ');
    return { title, note: '', summary: [value, meta].filter(Boolean), rows: [], more: 0 };
  }

  const addRow = (text) => {
    if (!text) return;
    if (rows.length >= MAX_ROWS) more += 1;
    else rows.push(text);
  };

  const walk = (node) => {
    for (const child of node.children || []) {
      if (child === heading || child === head) continue;
      if (child.matches?.(SKIP_SELECTOR)) continue;
      if (!visible(child, exclude)) continue;
      if (child.tagName === 'svg' || child.tagName === 'SVG') {
        // A trend chart: every period has a label with all its numbers,
        // "Nov, Appointments: 50 visits" -> "Nov: Appointments 50 visits".
        for (const hit of child.querySelectorAll('.ichart-hit[aria-label]')) {
          const [period, ...values] = clean(hit.getAttribute('aria-label')).split(', ');
          addRow(values.length ? `${period}: ${values.map((v) => v.replace(': ', ' ')).join(', ')}` : period);
        }
        continue;
      }
      if (child.tagName === 'THEAD') continue;
      if (child.matches?.(ITEM_SELECTOR)) {
        if (child.tagName === 'TR') {
          const headers = tableHeaders(child.closest('table'));
          const cells = [...child.children].map((c) => clean(c.textContent, 60));
          const named = cells
            .map((value, i) => (value && headers[i] && !/^action$/i.test(headers[i]) ? `${headers[i]}: ${value}` : headers[i] ? '' : value))
            .filter(Boolean);
          addRow(named.join(' · ') || rowText(child));
        } else if (child.classList?.contains('ichart-series-btn')) {
          const parts = [...child.children].map((c) => clean(c.textContent, 60)).filter(Boolean);
          if (parts.length) summary.push(`Total ${parts.join(': ')}${child.getAttribute('aria-pressed') === 'false' ? ' (hidden in the chart)' : ''}`);
        } else {
          addRow(rowText(child));
        }
        continue;
      }
      if (child.matches?.(SUMMARY_SELECTOR)) {
        const t = clean(child.innerText || child.textContent, 220);
        if (t && !summary.includes(t)) summary.push(t);
        continue;
      }
      walk(child);
    }
  };
  walk(card);
  return { title, note, summary, rows, more };
}

/**
 * Every card on the staff view that is open now, read as data.
 * Robi's own card on the Today view is left out.
 */
export function readDashboardCards({ doc = document, exclude = null } = {}) {
  const view = doc.querySelector('.admin-view:not([hidden])') || doc.querySelector('main') || doc.body;
  if (!view) return [];
  const viewNote = clean(view.querySelector('.view-note')?.textContent, 160);
  const cards = [];
  for (const card of view.querySelectorAll(CARD_SELECTOR)) {
    if (card.classList.contains('robi-card') || card.closest('.robi-card')) continue;
    // A tile inside a card is read as part of that card.
    if (card.matches('.stat') && card.parentElement?.closest('section.card')) continue;
    if (!visible(card, exclude)) continue;
    const read = readCardElement(card, { exclude });
    if (!read.title) continue;
    cards.push({ ...read, period: viewNote });
  }
  return cards;
}

// ---------- Matching a question to a card ----------

const STOP = new Set(
  (
    'a an and any are about at be by can card chart could did do does for from give graph have how i in is it its ' +
    'me much many my of on our please robi say see show so tell that the their there these this those to us we what ' +
    'whats which who with you your read explain describe list current currently right now here screen dashboard ' +
    'page section look looking shown showing value values number numbers data info details detail'
  ).split(' ')
);

/** Words that mean the same thing on the dashboard. */
const SAME = {
  busiest: 'peak',
  busy: 'peak',
  rush: 'peak',
  method: 'method',
  methods: 'method',
  mode: 'method',
  modes: 'method',
  payment: 'payment',
  payments: 'payment',
  paid: 'payment',
  pay: 'payment',
  treatments: 'treatment',
  procedures: 'treatment',
  procedure: 'treatment',
  services: 'service',
  hours: 'hour',
  hourly: 'hour',
  time: 'hour',
  times: 'hour',
  supplies: 'stock',
  supply: 'stock',
  inventory: 'stock',
  dentists: 'dentist',
  doctors: 'dentist',
  doctor: 'dentist',
  appointments: 'appointment',
  bookings: 'appointment',
  booking: 'appointment',
  visits: 'visit',
  sales: 'sale',
  common: 'common',
  popular: 'common',
};

const stem = (w) => SAME[w] || (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** The words that carry meaning, normalised: "What are the busiest hours?" -> ["peak", "hour"]. */
export function keyWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']s\b/g, '')
    .replace(/[^a-z0-9₱\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w && !STOP.has(w))
    .map(stem);
}

const PERIOD_WORDS =
  /^(today|yesterday|tomorrow|tonight|week|weekly|month|monthly|year|yearly|annual|quarter|last|next|previous|jan|january|feb|february|mar|march|apr|april|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4})$/;

/** Asking Robi to do something: a change or a move, never a plain read. */
const DO_RE =
  /\b(add|create|make|delete|remove|change|set|update|edit|confirm|cancel|approve|send|record|restock|export|download|filter|sort|click|press|tap|switch|toggle|open|go|navigate|scroll|print|email|reply|book|reschedule)\b/;
/** Asking Robi to judge, compare or forecast: the assistant does that better than a read-out. */
const ADVICE_RE = /\b(why|should|compare|predict|forecast|recommend|suggest|improve|increase|reduce|plan)\b/;

/**
 * A plain question about what a card shows ("what are our payment methods?"),
 * which Robi can answer by reading the screen. Asking Robi to do something
 * never is; asking for advice is only when `advice` is allowed (the assistant
 * is unreachable, and the card's numbers are the best answer left).
 */
export function isCardReadQuestion(text, { advice = false } = {}) {
  const q = String(text || '').toLowerCase();
  return !!q.trim() && !DO_RE.test(q) && (advice || !ADVICE_RE.test(q));
}

/** "8 AM: 0 bookings" -> "8 AM"; "Bank Transfer: ₱9,700 · 37%" -> "Bank Transfer". */
const rowLabel = (row) => {
  const text = String(row);
  // A table row is all "Header: value" pairs ("Date: Nov 29 · Patient: Ana"): it has no one name.
  if ((text.match(/: /g) || []).length > 1 && text.includes(' · ')) return '';
  return clean(text.split(/:| · /)[0], 60);
};

const hasPhrase = (haystack, phrase) => {
  const want = keyWords(phrase).join(' ');
  return want.length >= 2 && ` ${haystack} `.includes(` ${want} `);
};

/**
 * The card a question is about, with how sure the match is:
 * { card, focus: [rows the question names], strength: 'strong' | 'loose' } or null.
 * Strong: the question names the card (most of its title, little else).
 */
export function matchCardQuestion(question, cards = []) {
  const words = keyWords(question);
  if (!words.length || !cards.length) return null;
  const joined = words.join(' ');
  let best = null;
  for (const card of cards) {
    const titleWords = [...new Set(keyWords(card.title))];
    if (!titleWords.length) continue;
    const hits = titleWords.filter((w) => words.includes(w)).length;
    const cardWords = new Set([...titleWords, ...keyWords(card.note)]);
    const leftover = words.filter((w) => !cardWords.has(w));
    const focus = card.rows.filter((r) => hasPhrase(joined, rowLabel(r)));
    const score = hits / titleWords.length;
    // Leftover words that name a row ("how much by gcash") are part of the question.
    const focusWords = new Set(focus.flatMap((r) => keyWords(rowLabel(r))));
    const unexplained = leftover.filter((w) => !focusWords.has(w));
    // "Peak hours last week" asks about a period the card may not show: that is for the assistant.
    const cardText = keyWords([card.title, card.note, card.period, ...card.summary].join(' '));
    const otherPeriod = unexplained.some((w) => PERIOD_WORDS.test(w) && !cardText.includes(w));
    let strength = null;
    if (hits && score >= 0.6 && unexplained.length <= 1 && !otherPeriod) strength = 'strong';
    else if (hits && (score >= 0.5 || hits >= 2)) strength = 'loose';
    else if (focus.length) strength = 'loose';
    if (!strength) continue;
    const rank = (strength === 'strong' ? 10 : 0) + score * 4 + hits + focus.length * 6 - unexplained.length * 0.25;
    if (!best || rank > best.rank) best = { card, focus, strength, rank };
  }
  return best ? { card: best.card, focus: best.focus, strength: best.strength } : null;
}

// ---------- Saying it ----------

/** A card, read out: title and note, its summary, then its rows (the ones asked about first). */
export function cardReply(card, { focus = [] } = {}) {
  const lines = [];
  const head = `**${card.title}**${card.note ? ` · ${card.note.charAt(0).toLowerCase()}${card.note.slice(1)}` : ''}`;
  if (focus.length) {
    lines.push(`${head}:`);
    for (const row of focus.slice(0, 4)) lines.push(`• ${boldLabel(row)}`);
    if (card.summary.length) lines.push(card.summary.join(' '));
  } else {
    lines.push(card.summary.length ? `${head}: ${card.summary.join(' ')}` : `${head}:`);
    for (const row of card.rows) lines.push(`• ${boldLabel(row)}`);
    if (card.more) lines.push(`…and ${card.more} more on the screen.`);
    if (!card.rows.length && !card.summary.length) lines.push('This card is empty right now.');
  }
  if (card.period && !focus.length) lines.push(card.period);
  return lines.join('\n');
}

const boldLabel = (row) => {
  const label = rowLabel(row);
  return label && label !== row ? `**${label}**${row.slice(row.indexOf(label) + label.length)}` : row;
};

/** All the cards as compact text for the assistant's page context. */
export function describeCards(cards = [], { maxChars = 3600 } = {}) {
  const out = [];
  let length = 0;
  for (const card of cards) {
    const parts = [card.note, ...card.summary, ...card.rows].filter(Boolean);
    const line = `[${card.title}] ${parts.join(' | ')}${card.more ? ` | +${card.more} more rows` : ''}`;
    if (length + line.length > maxChars) break;
    out.push(line);
    length += line.length + 1;
  }
  return out.join('\n');
}
