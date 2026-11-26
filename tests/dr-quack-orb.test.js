import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createToothOrb, ribbonPath } from '../frontend/assets/js/components/dr-quack-orb.js';

const fakeDoc = {
  createElementNS(_ns, tag) {
    const attrs = {};
    const children = [];
    return {
      tag,
      attrs,
      children,
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      append(...nodes) {
        children.push(...nodes);
      },
    };
  },
};

function classesIn(node, found = new Set()) {
  String(node.attrs?.class || '')
    .split(/\s+/)
    .filter(Boolean)
    .forEach((c) => found.add(c));
  (node.children || []).forEach((child) => classesIn(child, found));
  return found;
}

test('Tooth orb: a decorative 100×100 SVG with the tooth, both ribbons and the orbit', () => {
  const svg = createToothOrb(fakeDoc);
  assert.equal(svg.tag, 'svg');
  assert.equal(svg.attrs.viewBox, '0 0 100 100');
  assert.equal(svg.attrs['aria-hidden'], 'true');
  const classes = classesIn(svg);
  for (const part of [
    'dq-orb',
    'dq-orb-halo',
    'dq-orb-rings',
    'dq-orb-boost',
    'dq-orb-ring--blue',
    'dq-orb-ring--cyan',
    'dq-orb-core',
    'dq-orb-orbit--back',
    'dq-orb-tooth',
    'dq-orb-orbit--front',
    'dq-orb-spark',
  ]) {
    assert.ok(classes.has(part), `orb is missing .${part}`);
  }
});

function idsIn(node, found = []) {
  if (node.attrs?.id) found.push(node.attrs.id);
  (node.children || []).forEach((child) => idsIn(child, found));
  return found;
}

function refsIn(node, found = []) {
  for (const v of Object.values(node.attrs || {})) {
    const m = String(v).match(/^url\(#(.+)\)$/);
    if (m) found.push(m[1]);
  }
  (node.children || []).forEach((child) => refsIn(child, found));
  return found;
}

test('Tooth orb: each orb (launcher, header) paints only from its own ids', () => {
  const a = createToothOrb(fakeDoc);
  const b = createToothOrb(fakeDoc);
  const idsA = idsIn(a);
  const idsB = idsIn(b);
  assert.ok(idsA.length >= 7);
  assert.equal(idsA.filter((id) => idsB.includes(id)).length, 0, 'two orbs share an id');
  for (const ref of refsIn(a)) assert.ok(idsA.includes(ref), `orb points at #${ref}, which it does not define`);
  for (const ref of refsIn(b)) assert.ok(idsB.includes(ref), `orb points at #${ref}, which it does not define`);
});

test('Tooth orb: past replies get a still orb; live ones move', () => {
  assert.equal(createToothOrb(fakeDoc).attrs.class, 'dq-orb');
  assert.equal(createToothOrb(fakeDoc, { static: true }).attrs.class, 'dq-orb dq-orb--static');
  const css = fs.readFileSync(path.resolve('frontend/assets/css/components/dr-quack.css'), 'utf8');
  assert.match(css, /\.dq-orb--static,\s*\.dq-orb--static \*\s*\{\s*animation: none !important;/);
});

test('Tooth orb: every Robi face is the orb, not the duck', () => {
  const src = fs.readFileSync(path.resolve('frontend/assets/js/components/dr-quack.js'), 'utf8');
  assert.doesNotMatch(src, /createDuckSvg\(/, 'dr-quack.js still draws a duck');
  assert.match(src, /mountOrb/);
  const admin = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin.js'), 'utf8');
  assert.match(admin, /quackApi\.mountOrb\(/);
});

test('Tooth orb: ribbon lines close on themselves and pinch at the nodes', () => {
  const d = ribbonPath(40, 6, 1, 4, 0, 8);
  assert.ok(d.startsWith('M') && d.endsWith('Z'));
  // With 4 lobes, every eighth of a turn is a node: the line sits on the circle.
  const first = d.slice(1).split('L')[0].split(' ').map(Number);
  assert.deepEqual(first, [90, 50]);
});

test('Tooth orb: stylesheet turns the light and stills it under reduced motion', () => {
  const css = fs.readFileSync(path.resolve('frontend/assets/css/components/dr-quack.css'), 'utf8');
  for (const keyframes of ['dqOrbSpin', 'dqOrbBreathe', 'dqOrbCore', 'dqOrbSpark']) {
    assert.ok(css.includes(`@keyframes ${keyframes} `), `dr-quack.css is missing @keyframes ${keyframes}`);
  }
  // "Ask Robi" shows on hover and keyboard focus.
  assert.match(css, /\.dq-fab:is\(:hover, :focus-visible\) \.dq-fab-text/);
  const blocks = css.split('@media (prefers-reduced-motion: reduce)').slice(1);
  assert.ok(blocks.some((b) => b.includes('.dq-orb *') && /animation:\s*none !important/.test(b)));
});

function findNode(node, match) {
  if (match(node)) return node;
  for (const child of node.children || []) {
    const hit = findNode(child, match);
    if (hit) return hit;
  }
  return null;
}

test('Tooth orb: the glow behind the tooth is soft blue, never a white wash', () => {
  const svg = createToothOrb(fakeDoc);
  const halo = findNode(svg, (n) => n.tag === 'radialGradient' && /^dq-orb-halo/.test(n.attrs.id || ''));
  assert.ok(halo, 'no halo gradient');
  const stops = halo.children.map((s) => ({ color: s.attrs['stop-color'].toLowerCase(), opacity: Number(s.attrs['stop-opacity']) }));
  // Clear in the middle, so the white tooth is never washed out.
  assert.equal(stops[0].opacity, 0);
  for (const { color, opacity } of stops) {
    assert.ok(opacity <= 0.25, `halo stop too strong: ${color} at ${opacity}`);
    assert.doesNotMatch(color, /^#(fff|ffffff|e6f9ff)$/, 'halo has a white stop');
  }
});

test('Robi panel: frosted glass with a blue glow on its sides, and a bigger orb', () => {
  const css = fs.readFileSync(path.resolve('frontend/assets/css/components/dr-quack.css'), 'utf8');
  const panel = css.slice(css.indexOf('/* ---------- Panel shell'), css.indexOf('.dq-panel[hidden]'));
  assert.match(panel, /backdrop-filter: blur\(\d+px\)/);
  assert.match(panel, /-12px 0 34px -16px rgba\(var\(--dq-glow\)/, 'no glow on the left side');
  assert.match(panel, /12px 0 34px -16px rgba\(var\(--dq-glow\)/, 'no glow on the right side');
  // Solid again where blur is missing or less transparency is asked for.
  assert.match(css, /@supports not \(\(backdrop-filter: blur\(1px\)\)/);
  assert.match(css, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(css, /--dq-orb: 96px;/);
});
