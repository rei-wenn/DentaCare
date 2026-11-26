// Voice mode: a reply's text is typed out word by word, behind a caret, as
// Dr. Quack says it, the way a live voice assistant does, instead of the
// whole block at once.
//
// The bubble is rendered in full first (bold, lists and all), then each word
// is wrapped in a span that stays hidden until the voice gets to it. Blocks
// (paragraphs, list items) stay out of the layout until their first word, and
// anything that isn't reply text (cards, Confirm buttons, Play) waits for the
// end. Progress comes from the voice as a 0..1 fraction of the reply said.
//
// Strict DOM construction: text nodes and spans only, never innerHTML.
import { markZeros, unmarkZeros } from './dr-quack-format.js';

const WORD_CLASS = 'dq-w';
const SHOWN_CLASS = 'is-on';
const REVEALING_CLASS = 'dq-revealing';
const LATER_CLASS = 'dq-reveal-later';
const TEXT_BLOCKS = '.dq-md-p, .dq-md-list';
/** The word the caret sits after while the reply is being typed. */
const CARET_CLASS = 'is-caret';
/** Pace of the typing between voice updates. */
const TYPE_STEP_MS = 45;
/** Past this many words behind, several are typed per step. */
const TYPE_BURST_AFTER = 4;

/** Wrap every word under `root` in a hidden span. Returns the spans in reading order. */
function wrapWords(root, doc) {
  // Slashed zeros split "0000" into pieces: join the text up so each word is one span.
  unmarkZeros(root);
  const words = [];
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const textNodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) textNodes.push(n);
  for (const textNode of textNodes) {
    const parts = textNode.data.split(/(\s+)/);
    if (parts.length === 1 && !parts[0]) continue;
    const frag = doc.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        frag.append(doc.createTextNode(part));
      } else {
        const span = doc.createElement('span');
        span.className = WORD_CLASS;
        span.textContent = part;
        markZeros(span, doc);
        frag.append(span);
        words.push(span);
      }
    }
    textNode.replaceWith(frag);
  }
  return words;
}

const normalize = (word) => String(word).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** How far ahead on screen a spoken word may be looked for. */
const MATCH_WINDOW = 8;

/**
 * Lines the spoken text up with the words on screen. The voice says a
 * slightly different text ("Monday to Saturday" for "Mon–Sat", "800 pesos"
 * for "₱800", no bullets or links, sometimes a shorter version), so each
 * spoken word is matched to the same word a little further along the screen.
 * Returns, for every spoken word, where it starts in `spoken` and how many
 * screen words to show once it is being said.
 */
export function alignSpokenWords(displayWords, spoken) {
  const shownWords = displayWords.map(normalize);
  const starts = [];
  const shown = [];
  let next = 0;
  let matched = 0;
  for (const m of String(spoken).matchAll(/\S+/g)) {
    const word = normalize(m[0]);
    if (!word) continue;
    starts.push(m.index);
    const limit = Math.min(shownWords.length, next + MATCH_WINDOW);
    let found = -1;
    for (let k = next; k < limit; k++) {
      if (shownWords[k] === word) {
        found = k;
        break;
      }
    }
    if (found >= 0) {
      next = found + 1;
      matched++;
    }
    shown.push(next);
  }
  // Too little in common (a reworded spoken copy): spread evenly by words.
  if (starts.length && matched < starts.length / 2) {
    for (let i = 0; i < shown.length; i++) {
      shown[i] = Math.round(((i + 1) / shown.length) * displayWords.length);
    }
  }
  return { starts, shown };
}

/**
 * Prepares `bubble` for a spoken reveal. Returns
 *   progress(fraction, spoken)  show the words said so far: `fraction` (0..1,
 *                       never goes back) of the `spoken` text has been said
 *   finish()            show everything (voice ended, stopped or failed)
 *   done                true once finished
 * `onGrow` runs whenever more text became visible (to keep it scrolled into view).
 */
export function prepareWordReveal(bubble, { doc = document, onGrow = null } = {}) {
  const blocks = [...bubble.children];
  const textBlocks = blocks.filter((el) => el.matches?.(TEXT_BLOCKS));
  const words = [];
  for (const block of textBlocks) words.push(...wrapWords(block, doc));
  // Not reply text: shown when the voice is done.
  for (const el of blocks) if (!textBlocks.includes(el)) el.classList.add(LATER_CLASS);
  // Paragraphs and list items take no space until their first word.
  for (const el of bubble.querySelectorAll('.dq-md-p, .dq-md-list, .dq-md-list > li')) el.dataset.pending = '';
  bubble.classList.add(REVEALING_CLASS);
  bubble.setAttribute('aria-busy', 'true');

  let shown = 0;
  let target = 0;
  let typeTimer = 0;
  const state = { done: false, progress, finish };

  function reveal(count) {
    if (count <= shown) return;
    words[shown - 1]?.classList.remove(CARET_CLASS);
    for (; shown < count; shown++) {
      const word = words[shown];
      word.classList.add(SHOWN_CLASS);
      for (let el = word.parentElement; el && el !== bubble; el = el.parentElement) {
        if (el.dataset && 'pending' in el.dataset) delete el.dataset.pending;
      }
    }
    if (!state.done) words[shown - 1]?.classList.add(CARET_CLASS);
    onGrow?.();
  }

  // Words the voice has reached are typed out one after another behind a
  // caret, never dropped in as a block: a sentence that arrives whole (no
  // word timings) is typed quickly, and a long backlog is typed in bigger
  // steps so the text never falls behind the voice.
  function typeNext() {
    typeTimer = 0;
    if (state.done) return;
    const backlog = target - shown;
    if (backlog <= 0) return;
    reveal(shown + (backlog > TYPE_BURST_AFTER ? Math.ceil(backlog / TYPE_BURST_AFTER) : 1));
    if (shown < target) typeTimer = setTimeout(typeNext, TYPE_STEP_MS);
  }

  function showUpTo(count) {
    target = Math.max(target, Math.min(count, words.length));
    if (!typeTimer && shown < target) typeNext();
  }

  let aligned = null;
  function progress(fraction, spoken) {
    if (state.done) return;
    const f = Math.max(0, Math.min(1, Number(fraction) || 0));
    if (typeof spoken === 'string' && spoken) {
      if (aligned?.spoken !== spoken) {
        aligned = { spoken, ...alignSpokenWords(words.map((w) => w.textContent), spoken) };
      }
      // Every spoken word that has begun by this point, mapped to the screen.
      const at = f * spoken.length;
      let said = 0;
      while (said < aligned.starts.length && aligned.starts[said] < at) said++;
      showUpTo(said ? aligned.shown[said - 1] : 0);
      return;
    }
    showUpTo(Math.min(words.length, Math.round(f * words.length)));
  }

  function finish() {
    if (state.done) return;
    state.done = true;
    clearTimeout(typeTimer);
    typeTimer = 0;
    reveal(words.length);
    words[words.length - 1]?.classList.remove(CARET_CLASS);
    bubble.classList.remove(REVEALING_CLASS);
    bubble.removeAttribute('aria-busy');
    for (const el of bubble.querySelectorAll(`.${LATER_CLASS}`)) el.classList.remove(LATER_CLASS);
    for (const el of bubble.querySelectorAll('[data-pending]')) delete el.dataset.pending;
    onGrow?.();
  }

  if (!words.length) finish();
  return state;
}
