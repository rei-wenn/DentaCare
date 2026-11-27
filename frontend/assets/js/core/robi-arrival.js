/*
 * Robi's page move, the arriving half. When Robi takes the person to another
 * page, his light covers the old one and he hands over where he stood and
 * what he said (components/dr-quack-page-move.js). This runs in <head>, before
 * the first frame, so this page opens under the same light, which then draws
 * back into Robi's spot (base.css "Robi page move").
 *
 * A classic script, not a module: a module runs after the first frame, and
 * Robi himself loads later still. It also gives the light back to a page the
 * browser restores for "back" after Robi left it.
 */
(function () {
  var KEY = 'dq-warp'; // dr-quack-page-move.js WARP_KEY
  var EDGE = 150; // dr-quack-page-move.js WARP_EDGE
  var SETTLE_MS = 1100; // dqWarpReveal's delay and length, and a little more
  var FRESH_MS = 10000; // older than this, the hand-over isn't about this page
  var root = document.documentElement;
  var settleTimer = 0;

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /** The hand-over, read once: a reload or a later visit opens normally. */
  function takeHandOver() {
    try {
      var raw = sessionStorage.getItem(KEY);
      sessionStorage.removeItem(KEY);
      var handOver = raw ? JSON.parse(raw) : null;
      return handOver && typeof handOver.at === 'number' && Date.now() - handOver.at < FRESH_MS ? handOver : null;
    } catch (e) {
      return null;
    }
  }

  var PROPS = ['--dq-warp-x', '--dq-warp-y', '--dq-warp-end', '--dq-warp-words-x', '--dq-warp-words-room'];

  function clear() {
    root.classList.remove('dq-warp-out', 'dq-warp-in');
    PROPS.forEach(function (prop) {
      root.style.removeProperty(prop);
    });
    root.removeAttribute('data-dq-warp');
  }

  /** A share of the width from the hand-over, or `fallback` when it isn't one. */
  function share(value, fallback) {
    var n = Number(value);
    return n > 0 && n <= 1 ? n : fallback;
  }

  /** Robi's spot (from the lower right corner) and the words (shares of the width), on this window. */
  function place(handOver) {
    var width = window.innerWidth;
    var height = window.innerHeight;
    var x = Math.min(Math.max(width - (Number(handOver.dx) || 0), 0), width);
    var y = Math.min(Math.max(height - (Number(handOver.dy) || 0), 0), height);
    var reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
    root.style.setProperty('--dq-warp-x', Math.round(x) + 'px');
    root.style.setProperty('--dq-warp-y', Math.round(y) + 'px');
    root.style.setProperty('--dq-warp-end', Math.ceil(reach + EDGE) + 'px');
    root.style.setProperty('--dq-warp-words-x', Math.round(share(handOver.wx, 0.5) * width) + 'px');
    root.style.setProperty('--dq-warp-words-room', Math.round(share(handOver.wr, 1) * width) + 'px');
    root.setAttribute('data-dq-warp', typeof handOver.label === 'string' ? handOver.label : '');
  }

  function reveal(handOver) {
    if (handOver) place(handOver);
    root.classList.remove('dq-warp-out');
    root.classList.add('dq-warp-in');
    clearTimeout(settleTimer);
    settleTimer = setTimeout(clear, SETTLE_MS);
  }

  var arrived = takeHandOver();
  if (arrived && !reducedMotion()) reveal(arrived);

  // The site cross-fades its pages; under Robi's light the light is the
  // transition (the header would show through a cross-fade over the cover).
  window.addEventListener('pagereveal', function (event) {
    if (event.viewTransition && /\bdq-warp-(in|out)\b/.test(root.className)) event.viewTransition.skipTransition();
  });

  // A page restored for "back" keeps how it looked when it was left.
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    var handOver = takeHandOver();
    var covered = root.classList.contains('dq-warp-out');
    if (reducedMotion()) {
      clear();
    } else if (handOver) {
      reveal(handOver);
    } else if (covered) {
      // Robi left this page and the browser's back button brought it back.
      reveal(null);
    }
  });
})();
