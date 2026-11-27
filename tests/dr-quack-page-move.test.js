import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  WARP_EDGE,
  WARP_KEY,
  WARP_OUT_MS,
  coverPage,
  uncoverPage,
  warpGeometry,
  wordsPlace,
} from '../frontend/assets/js/components/dr-quack-page-move.js';

function fakePage({ reduced = false, width = 1200, height = 800 } = {}) {
  const classes = new Set();
  const props = new Map();
  const stored = new Map();
  const listeners = [];
  const root = {
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      replace: (a, b) => classes.delete(a) && classes.add(b),
    },
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k),
    },
    dataset: {},
  };
  const win = {
    innerWidth: width,
    innerHeight: height,
    matchMedia: () => ({ matches: reduced }),
    sessionStorage: {
      setItem: (k, v) => stored.set(k, v),
      getItem: (k) => stored.get(k) ?? null,
      removeItem: (k) => stored.delete(k),
    },
    addEventListener: (type) => listeners.push(type),
    removeEventListener() {},
  };
  return { doc: { documentElement: root }, win, root, classes, props, stored, listeners };
}

test('Page move: the wave starts on Robi and reaches past the farthest corner by its lit edge', () => {
  const g = warpGeometry({ x: 1150, y: 750, width: 1200, height: 800 });
  assert.equal(g.x, 1150);
  assert.equal(g.y, 750);
  assert.equal(g.end, Math.ceil(Math.hypot(1150, 750) + WARP_EDGE));
  // A spot off screen is kept on it.
  const off = warpGeometry({ x: -40, y: 900, width: 1200, height: 800 });
  assert.deepEqual([off.x, off.y], [0, 800]);
});

test('Page move: the words sit beside the open chat when there is room, else in the middle', () => {
  assert.deepEqual(wordsPlace({ chat: null, width: 1200 }), { x: 0.5, room: 1 });
  // Chat on the right from x=740: the words centre in the 740px left of it.
  const beside = wordsPlace({ chat: { left: 740, width: 440 }, width: 1200 });
  assert.equal(Math.round(beside.x * 1200), 370);
  assert.equal(Math.round(beside.room * 1200), 740);
  // A phone's chat fills the screen: the middle.
  assert.deepEqual(wordsPlace({ chat: { left: 0, width: 375 }, width: 375 }), { x: 0.5, room: 1 });
});

test('Page move: leaving covers the page, names the move and hands it over to the next page', () => {
  const page = fakePage();
  const from = { left: 1100, top: 700, width: 60, height: 60 };
  const ms = coverPage({ doc: page.doc, win: page.win, from, label: 'Opening the Services page…' });
  assert.equal(ms, WARP_OUT_MS);
  assert.ok(page.classes.has('dq-warp-out'));
  assert.equal(page.props.get('--dq-warp-x'), '1130px');
  assert.equal(page.props.get('--dq-warp-y'), '730px');
  assert.equal(page.root.dataset.dqWarp, 'Opening the Services page…');
  const handOver = JSON.parse(page.stored.get(WARP_KEY));
  assert.deepEqual([handOver.dx, handOver.dy, handOver.label], [70, 70, 'Opening the Services page…']);
  assert.ok(page.listeners.includes('pageswap'), 'the cross-fade is skipped for this move');

  // The move didn't happen: the light draws back and the hand-over is forgotten.
  uncoverPage({ doc: page.doc, win: page.win });
  assert.ok(!page.classes.has('dq-warp-out'));
  assert.ok(page.classes.has('dq-warp-in'));
  assert.ok(!page.stored.has(WARP_KEY));
});

test('Page move: under reduced motion nothing is drawn or handed over', () => {
  const page = fakePage({ reduced: true });
  assert.equal(coverPage({ doc: page.doc, win: page.win, label: 'Opening…' }), 0);
  assert.equal(page.classes.size, 0);
  assert.ok(!page.stored.has(WARP_KEY));
});

test('Page move: every page arrives under Robi’s light before its first frame', () => {
  const arrival = fs.readFileSync(path.resolve('frontend/assets/js/core/robi-arrival.js'), 'utf8');
  assert.ok(arrival.includes(`var KEY = '${WARP_KEY}'`), 'robi-arrival.js reads the same hand-over key');
  assert.ok(arrival.includes(`var EDGE = ${WARP_EDGE}`), 'robi-arrival.js clears the corner by the same edge');

  const pages = [];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'assets') walk(full);
      else if (entry.name.endsWith('.html')) pages.push(full);
    });
  walk(path.resolve('frontend'));
  assert.ok(pages.length > 10);
  for (const file of pages) {
    const html = fs.readFileSync(file, 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    // A classic script in <head> (never a module, which runs after the first frame).
    assert.match(head, /<script src="assets\/js\/core\/robi-arrival\.js"><\/script>/, `${path.relative(process.cwd(), file)} must load robi-arrival.js in <head>`);
  }

  const base = fs.readFileSync(path.resolve('frontend/assets/css/base.css'), 'utf8');
  const reduced = base.slice(base.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.ok(reduced.includes('html.dq-warp-in::before'), 'base.css must not draw the page move under reduced motion');
});
