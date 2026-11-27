/**
 * Robi's page move, the leaving half. When Robi takes the person to another
 * page, a wave of his blue light spreads out from him and covers the page,
 * naming where he is going (base.css "Robi page move"). He hands over where
 * he stood and the words he said, and the next page opens under the same
 * light, which draws back into his spot (core/robi-arrival.js, run in <head>
 * before that page's first frame).
 *
 * The cover is drawn by <html> itself (`html.dq-warp-out`): its place is
 * --dq-warp-x / --dq-warp-y (Robi's spot) and --dq-warp-end (a radius that
 * clears the farthest corner, edge light included). Under reduced motion
 * nothing is shown and the move happens as before.
 */

/** sessionStorage key of the hand-over. core/robi-arrival.js reads the same key. */
export const WARP_KEY = 'dq-warp';
/** How far the lit edge of the wave reaches inside it (px); the radius clears the corner by this much. */
export const WARP_EDGE = 150;
/** How long the light takes to cover the page (base.css dqWarpCover). */
export const WARP_OUT_MS = 600;
/** How long the light takes to draw back (base.css dqWarpReveal, delay included). */
export const WARP_IN_MS = 900;
// No page came after the cover (a link the browser kept on this page): give the page back.
const STRANDED_MS = 8000;

// The words need this much room beside the open chat, or they go in the middle (behind it).
const MIN_WORDS_ROOM = 320;

const PROPS = ['--dq-warp-x', '--dq-warp-y', '--dq-warp-end', '--dq-warp-words-x', '--dq-warp-words-room'];

/**
 * Where the wave starts and how far it must reach: the spot, kept on
 * screen, and a radius past the farthest corner by the width of its lit edge.
 */
export function warpGeometry({ x, y, width, height }) {
  const cx = Math.min(Math.max(Number(x) || 0, 0), width);
  const cy = Math.min(Math.max(Number(y) || 0, 0), height);
  const reach = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy));
  return { x: Math.round(cx), y: Math.round(cy), end: Math.ceil(reach + WARP_EDGE) };
}

/**
 * Where the words go, as fractions of the width: in the middle, or in the
 * middle of the room left of the open chat when it stands on the right.
 */
export function wordsPlace({ chat = null, width }) {
  const room = chat && chat.width && chat.left > width / 3 ? chat.left : 0;
  if (room < MIN_WORDS_ROOM) return { x: 0.5, room: 1 };
  return { x: room / 2 / width, room: room / width };
}

const reducedMotion = (win) => Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

let strandedTimer = 0;
let settleTimer = 0;

function clearWarp(root) {
  root.classList.remove('dq-warp-out', 'dq-warp-in');
  PROPS.forEach((prop) => root.style.removeProperty(prop));
  delete root.dataset.dqWarp;
}

/**
 * Covers the page in Robi's light, spreading from `from` (a DOMRect of his
 * orb on screen; the lower right corner when there is none), with `label`
 * in the middle (beside `chat`, the open chat's DOMRect, when there is
 * room), and hands the move over to the next page. Returns how long the
 * cover takes in ms, or 0 when nothing is shown.
 */
export function coverPage({ doc = document, win = window, from = null, chat = null, label = '' } = {}) {
  const root = doc.documentElement;
  if (!root || reducedMotion(win)) return 0;
  const width = win.innerWidth;
  const height = win.innerHeight;
  const spot = from && from.width && from.height
    ? { x: from.left + from.width / 2, y: from.top + from.height / 2 }
    : { x: width - 48, y: height - 48 };
  const { x, y, end } = warpGeometry({ ...spot, width, height });
  const words = wordsPlace({ chat, width });

  clearTimeout(settleTimer);
  root.style.setProperty('--dq-warp-x', `${x}px`);
  root.style.setProperty('--dq-warp-y', `${y}px`);
  root.style.setProperty('--dq-warp-end', `${end}px`);
  root.style.setProperty('--dq-warp-words-x', `${Math.round(words.x * width)}px`);
  root.style.setProperty('--dq-warp-words-room', `${Math.round(words.room * width)}px`);
  root.dataset.dqWarp = String(label || '').trim();
  root.classList.remove('dq-warp-in');
  root.classList.add('dq-warp-out');

  try {
    // Measured from the lower right corner, and the words as a share of the
    // width: on a page of another size Robi stays in his corner.
    win.sessionStorage.setItem(
      WARP_KEY,
      JSON.stringify({
        at: Date.now(),
        dx: width - x,
        dy: height - y,
        wx: words.x,
        wr: words.room,
        label: root.dataset.dqWarp,
      })
    );
  } catch {
    // No storage (private mode): the next page simply opens without the light.
  }
  // The site cross-fades its pages; here Robi's light is the transition (the
  // header would show through a cross-fade over the cover).
  win.addEventListener(
    'pageswap',
    (event) => {
      if (root.classList.contains('dq-warp-out')) event.viewTransition?.skipTransition();
    },
    { once: true }
  );
  return WARP_OUT_MS;
}

/**
 * The move is under way: if this page is still here long after (the link
 * opened an app, or only the #part changed), the light draws back off it.
 */
export function watchDeparture({ doc = document, win = window } = {}) {
  const root = doc.documentElement;
  if (!root?.classList.contains('dq-warp-out')) return;
  clearTimeout(strandedTimer);
  const giveBack = () => {
    stop();
    uncoverPage({ doc, win });
  };
  // Leaving for real: a page kept for "back" must not wake up and run this late.
  const stop = () => {
    clearTimeout(strandedTimer);
    win.removeEventListener('pagehide', stop);
    win.removeEventListener('hashchange', giveBack);
  };
  strandedTimer = setTimeout(giveBack, STRANDED_MS);
  win.addEventListener('pagehide', stop);
  win.addEventListener('hashchange', giveBack);
}

/** Draws Robi's light back off this page (the move didn't happen) and forgets the hand-over. */
export function uncoverPage({ doc = document, win = window } = {}) {
  const root = doc.documentElement;
  clearTimeout(strandedTimer);
  try {
    win.sessionStorage.removeItem(WARP_KEY);
  } catch {
    // Nothing was stored.
  }
  if (!root?.classList.contains('dq-warp-out')) return;
  if (reducedMotion(win)) {
    clearWarp(root);
    return;
  }
  root.classList.replace('dq-warp-out', 'dq-warp-in');
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => clearWarp(root), WARP_IN_MS + 200);
}
