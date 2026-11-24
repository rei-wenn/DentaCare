// Voice mode: a reply's text appears word by word as Dr. Quack says it, the
// way a live voice assistant does, instead of the whole block at once.
//
// The bubble is rendered in full first (bold, lists and all), then each word
// is wrapped in a span that stays hidden until the voice gets to it. Blocks
// (paragraphs, list items) stay out of the layout until their first word, and
// anything that isn't reply text (cards, Confirm buttons, Play) waits for the
// end. Progress comes from the voice as a 0..1 fraction of the reply said.
//
// Strict DOM construction: text nodes and spans only, never innerHTML.

const WORD_CLASS = 'dq-w';
const SHOWN_CLASS = 'is-on';
const REVEALING_CLASS = 'dq-revealing';
const LATER_CLASS = 'dq-reveal-later';
const TEXT_BLOCKS = '.dq-md-p, .dq-md-list';

/** Wrap every word under `root` in a hidden span. Returns the spans in reading order. */
function wrapWords(root, doc) {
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
        frag.append(span);
        words.push(span);
      }
    }
    textNode.replaceWith(frag);
  }
  return words;
}

/**
 * Prepares `bubble` for a spoken reveal. Returns
 *   progress(fraction)  show the words said so far (0..1, never goes back)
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
  const state = { done: false, progress, finish };

  function showUpTo(count) {
    if (count <= shown) return;
    for (; shown < count; shown++) {
      const word = words[shown];
      word.classList.add(SHOWN_CLASS);
      for (let el = word.parentElement; el && el !== bubble; el = el.parentElement) {
        if (el.dataset && 'pending' in el.dataset) delete el.dataset.pending;
      }
    }
    onGrow?.();
  }

  function progress(fraction) {
    if (state.done) return;
    const f = Math.max(0, Math.min(1, Number(fraction) || 0));
    showUpTo(Math.min(words.length, Math.ceil(f * words.length)));
  }

  function finish() {
    if (state.done) return;
    state.done = true;
    showUpTo(words.length);
    bubble.classList.remove(REVEALING_CLASS);
    bubble.removeAttribute('aria-busy');
    for (const el of bubble.querySelectorAll(`.${LATER_CLASS}`)) el.classList.remove(LATER_CLASS);
    for (const el of bubble.querySelectorAll('[data-pending]')) delete el.dataset.pending;
    onGrow?.();
  }

  if (!words.length) finish();
  return state;
}
