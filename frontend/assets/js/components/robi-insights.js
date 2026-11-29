// Robi as the admin's analytics partner: what stands out on the dashboard
// view that is open, worked out from the cards exactly as they are shown
// (robi-card-reader.js). Used when the assistant can't be reached, so
// "give me insights" or "how are we doing?" always gets a real answer from
// the real numbers. Plain data in, text out: tested without a browser.

/** "Give me insights", "how are we doing?", "what stands out?", "summarize this page". */
const INSIGHT_RE =
  /\b(insights?|analy[sz]e|analysis|analytics summary|trends?|takeaways?|highlights?|stands? out|what do you (?:see|notice|think)|anything (?:unusual|interesting|important)|how (?:are|is) (?:we|the clinic|our clinic|business|the business|it) (?:doing|going|performing)|how did we do|performance|summar(?:y|ize|ise)|break ?down|what should (?:we|i) (?:focus on|do|improve|watch)|needs? (?:my )?attention|red flags?|concerns?|recommend\w*|suggestions?|advice|tips?)\b/;

export function isInsightQuestion(text) {
  return INSIGHT_RE.test(String(text || '').toLowerCase());
}

/** The first number in a piece of text: "₱26,550" -> 26550, "₱23.5k" -> 23500, "37%" -> 37. */
export function numberIn(text) {
  const m = String(text ?? '').match(/(-?\d[\d,]*(?:\.\d+)?)\s*([kKmM])?/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return m[2] ? n * (/k/i.test(m[2]) ? 1e3 : 1e6) : n;
}

const peso = (n) => `₱${Math.round(n).toLocaleString('en-US')}`;
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const listOf = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '');

/** "Bank Transfer: ₱9,700 · 37%" -> { name: 'Bank Transfer', value: 9700, rest: '₱9,700 · 37%' }. */
function splitRow(row) {
  const i = String(row).indexOf(': ');
  if (i < 0) return { name: String(row), value: null, rest: '' };
  const rest = row.slice(i + 2);
  return { name: row.slice(0, i), value: numberIn(rest), rest };
}

/** A trend chart's row, "Nov: Appointments 50 visits, Unique Patients 3 visits" -> { period, values }. */
function trendRow(row) {
  const { name, rest } = splitRow(row);
  const values = {};
  for (const part of rest.split(', ')) {
    const m = part.match(/^(.+?) (₱?-?\d[\d,.]*k?)/);
    if (m) values[m[1]] = numberIn(m[2]);
  }
  return { period: name, values };
}

const find = (cards, re) => cards.find((c) => re.test(c.title));

/**
 * What stands out on the cards, most important first. Each insight is
 * { tone: 'good' | 'watch' | 'info', text }.
 */
export function analyticsInsights(cards = []) {
  const out = [];
  const add = (tone, text) => out.push({ tone, text });

  // Visits over time: the latest period against the one before it.
  const visits = find(cards, /patients\s*&\s*appointments|appointments over time/i);
  if (visits?.rows.length >= 2) {
    const rows = visits.rows.map(trendRow);
    const series = Object.keys(rows[0].values)[0];
    const filled = rows.filter((r) => r.values[series] > 0);
    if (series && filled.length) {
      const last = rows[rows.length - 1];
      const prev = rows[rows.length - 2];
      const a = last.values[series] ?? 0;
      const b = prev.values[series] ?? 0;
      const best = rows.reduce((m, r) => ((r.values[series] ?? 0) > (m.values[series] ?? 0) ? r : m), rows[0]);
      const name = series.toLowerCase();
      if (b > 0 && a !== b) {
        const change = Math.round(((a - b) / b) * 100);
        add(change > 0 ? 'good' : 'watch', `**${name.charAt(0).toUpperCase()}${name.slice(1)} are ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}%:** ${a} in ${last.period}, against ${b} in ${prev.period}.`);
      } else if (b === 0 && a > 0) {
        add('good', `**${a} ${name} in ${last.period}**, up from none in ${prev.period}.`);
      } else {
        add('info', `**${a} ${name} in ${last.period}**, the same as ${prev.period}.`);
      }
      if (best !== last && (best.values[series] ?? 0) > a) add('info', `The best period so far was **${best.period}** with ${best.values[series]} ${name}.`);
    }
  }

  // Money: collected against billed.
  const collectedTile = find(cards, /^collected revenue$/i);
  const money = find(cards, /revenue vs billed|cashflow/i);
  let collected = null;
  let billed = null;
  for (const line of money?.summary || []) {
    if (/collected/i.test(line)) collected = numberIn(line.split(':').pop());
    if (/billed/i.test(line)) billed = numberIn(line.split(':').pop());
  }
  if (collected == null && collectedTile) {
    collected = numberIn(collectedTile.summary[0]);
    const billedLine = collectedTile.summary.find((s) => /billed/i.test(s));
    if (billedLine) billed = numberIn(billedLine.split('Billed:').pop());
  }
  if (collected != null && billed > 0) {
    const rate = pct(collected, billed);
    const gap = billed - collected;
    add(
      rate >= 85 ? 'good' : 'watch',
      `**Collected ${peso(collected)} of ${peso(billed)} billed (${rate}%).**${gap > 0 ? ` ${peso(gap)} is still to be collected${rate < 85 ? ': worth following up the open bills' : ''}.` : ''}`
    );
  }
  const rateTile = find(cards, /^collection rate$/i);
  if (rateTile && collected == null) {
    const rate = numberIn(rateTile.summary[0]);
    if (rate != null) add(rate >= 85 ? 'good' : 'watch', `**Collection rate is ${rate}%.**${rate < 85 ? ' Following up the open bills would lift it.' : ''}`);
  }
  const owed = find(cards, /^outstanding balance$/i);
  if (owed && numberIn(owed.summary[0]) > 0) add('watch', `**${owed.summary[0]} outstanding** (${owed.summary.slice(1).join(' · ') || 'open bills'}).`);

  // Cancellations and no-shows.
  const mix = find(cards, /status mix/i);
  if (mix?.rows.length) {
    const rows = mix.rows.map(splitRow);
    const total = rows.reduce((s, r) => s + (r.value || 0), 0);
    const lost = rows.filter((r) => /cancel|no.?show/i.test(r.name)).reduce((s, r) => s + (r.value || 0), 0);
    const share = pct(lost, total);
    if (total) {
      add(
        share >= 15 ? 'watch' : 'good',
        share >= 15
          ? `**${share}% of bookings were cancelled or no-shows** (${lost} of ${total}). A reminder the day before usually cuts this.`
          : `**Only ${share}% of bookings were cancelled or no-shows** (${lost} of ${total}).`
      );
    }
  }

  // Busy and quiet hours.
  const hours = find(cards, /peak (?:clinic )?hours/i);
  if (hours?.rows.length) {
    const rows = hours.rows.map(splitRow).filter((r) => r.value != null);
    const max = Math.max(...rows.map((r) => r.value));
    const busiest = rows.filter((r) => r.value === max && max > 0).map((r) => r.name);
    const quiet = rows.filter((r) => r.value === 0).map((r) => r.name);
    if (busiest.length) {
      add(
        'info',
        `**Busiest at ${listOf(busiest)}** (${max} booking${max === 1 ? '' : 's'}${busiest.length > 1 ? ' each' : ''}).${
          quiet.length ? ` ${listOf(quiet.slice(0, 5))} had no bookings: good slots for walk-ins or follow-ups.` : ''
        }`
      );
    }
  }

  // What leads each ranking.
  for (const [re, what] of [
    [/most common treatments/i, 'the most requested treatment'],
    [/top services/i, 'the top service by value'],
    [/dentist performance/i, 'the top dentist by value'],
    [/payment methods/i, 'the most used payment method'],
  ]) {
    const card = find(cards, re);
    if (!card?.rows.length) continue;
    const rows = card.rows.map(splitRow);
    const total = rows.reduce((s, r) => s + (r.value || 0), 0);
    const top = rows[0];
    // A payment method's share is already in its row ('₱9,700 · 37%').
    const share = /%/.test(top.rest) ? null : pct(top.value || 0, total);
    add('info', `**${top.name}** is ${what} (${top.rest}${share && rows.length > 1 ? `, ${share}% of the total` : ''}).`);
  }

  // Supplies.
  const stock = find(cards, /^stock levels$/i);
  if (stock?.rows.length) {
    const out_ = stock.rows.filter((r) => /out of stock/i.test(r)).map((r) => splitRow(r).name);
    const low = stock.rows.filter((r) => /\(low\)/i.test(r)).map((r) => splitRow(r).name);
    if (out_.length || low.length) {
      add('watch', `**Stock:** ${[out_.length ? `${listOf(out_)} ${out_.length === 1 ? 'is' : 'are'} out` : '', low.length ? `${listOf(low)} ${low.length === 1 ? 'is' : 'are'} running low` : ''].filter(Boolean).join('; ')}.`);
    } else {
      add('good', '**Stock looks healthy:** nothing low or out.');
    }
  }

  // Things to act on first.
  const rank = { watch: 0, good: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

/**
 * The insights as Robi's reply, or null when the view has nothing to judge.
 * `viewLabel`: the view's name ("Analytics").
 */
export function insightsReply(cards = [], { viewLabel = '' } = {}) {
  const insights = analyticsInsights(cards);
  if (!insights.length) return null;
  const period = cards.find((c) => c.period)?.period || '';
  const range = period.match(/^Showing (.+?)(?: ·|$)/)?.[1] || '';
  const head = `Here’s what stands out${viewLabel ? ` on ${viewLabel}` : ''}${range ? ` (${range})` : ''}:`;
  const watch = insights.filter((i) => i.tone === 'watch').length;
  const lines = insights.slice(0, 8).map((i) => `• ${i.text}`);
  const close = watch
    ? `${watch === 1 ? 'One thing needs' : `${watch} things need`} attention, listed first. Ask me about any card for its full numbers.`
    : 'Nothing needs urgent attention. Ask me about any card for its full numbers.';
  return [head, ...lines, close].join('\n');
}
