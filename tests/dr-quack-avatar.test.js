import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DR_QUACK_MOODS,
  createDuckSvg,
  setDuckVoiceState,
} from '../frontend/assets/js/components/dr-quack-avatar.js';

// The smallest DOM the builder may rely on: createElementNS, setAttribute,
// append and dataset. Anything more and the 6 KB budget test can't run.
const fakeDoc = {
  createElementNS(_ns, tag) {
    const attrs = {};
    const children = [];
    return {
      tag,
      attrs,
      children,
      dataset: {},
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

const RIG = [
  'dq-duck-body',
  'dq-duck-coat',
  'dq-duck-head',
  'dq-duck-mirror',
  'dq-duck-glint',
  'dq-duck-eyes',
  'dq-duck-bill',
  'dq-duck-bill-upper',
  'dq-duck-bill-lower',
  'dq-duck-wing-r',
  'dq-duck-props',
  'dq-duck-voice-waves',
];

const MOOD_PROPS = {
  working: 'dq-duck-beam',
  awaiting_approval: 'dq-duck-badge',
  celebrating: 'dq-duck-sparkle',
  alert: 'dq-duck-caution',
};

test('Dr. Quack avatar: exports the six moods and draws anything else as idle', () => {
  assert.deepEqual(DR_QUACK_MOODS, ['idle', 'thinking', 'working', 'awaiting_approval', 'celebrating', 'alert']);
  assert.ok(Object.isFrozen(DR_QUACK_MOODS));
  const svg = createDuckSvg(24, 'sleepy', fakeDoc);
  assert.equal(svg.dataset.mood, 'idle');
  assert.match(svg.attrs.class, /\bquack-duck--idle\b/);
});

function findByClass(node, cls) {
  if (String(node.attrs?.class || '').split(/\s+/).includes(cls)) return node;
  for (const child of node.children || []) {
    const hit = findByClass(child, cls);
    if (hit) return hit;
  }
  return null;
}

test('Dr. Quack avatar: every mood is a 64×64 articulated portrait with its own cue', () => {
  for (const mood of DR_QUACK_MOODS) {
    const svg = createDuckSvg(72, mood, fakeDoc);
    assert.equal(svg.tag, 'svg');
    assert.equal(svg.attrs.viewBox, '0 0 64 64');
    assert.equal(svg.attrs.width, '72');
    assert.equal(svg.attrs['aria-hidden'], 'true');
    assert.equal(svg.dataset.mood, mood);
    const classes = classesIn(svg);
    for (const part of RIG) assert.ok(classes.has(part), `${mood} is missing .${part}`);
    if (MOOD_PROPS[mood]) assert.ok(classes.has(MOOD_PROPS[mood]), `${mood} is missing its prop`);
  }
  // Thinking floats two thought bubbles; idle carries no extra prop.
  assert.equal(findByClass(createDuckSvg(72, 'thinking', fakeDoc), 'dq-duck-props').children.length, 2);
  assert.equal(findByClass(createDuckSvg(72, 'idle', fakeDoc), 'dq-duck-props').children.length, 0);
});

test('Dr. Quack avatar: small sizes crop in on the face so it reads', () => {
  const small = createDuckSvg(28, 'idle', fakeDoc);
  assert.equal(small.attrs.viewBox, '2 -1 56 56');
  assert.ok(small.attrs.class.split(' ').includes('quack-duck--bust'));
  const large = createDuckSvg(72, 'idle', fakeDoc);
  assert.equal(large.attrs.viewBox, '0 0 64 64');
  assert.ok(!large.attrs.class.split(' ').includes('quack-duck--bust'));
  assert.equal(createDuckSvg(28, 'idle', fakeDoc, { bust: false }).attrs.viewBox, '0 0 64 64');
});

test('Dr. Quack avatar: each mood stays under 6 KB and carries the clinic teal and bill amber', () => {
  for (const mood of DR_QUACK_MOODS) {
    for (const opts of [{}, { static: true, welcome: true, voice: 'speaking' }]) {
      const serialized = JSON.stringify(createDuckSvg(24, mood, fakeDoc, opts));
      assert.ok(Buffer.byteLength(serialized, 'utf8') < 6144, `${mood} payload exceeds 6 KB`);
      assert.match(serialized, /#0e7c82/i);
      assert.match(serialized, /#f0a23b/i);
    }
  }
});

test('Dr. Quack avatar: the waving wing and sound waves start hidden', () => {
  const svg = createDuckSvg(72, 'idle', fakeDoc);
  assert.equal(findByClass(svg, 'dq-duck-wing-r').attrs.opacity, '0');
  assert.equal(findByClass(svg, 'dq-duck-voice-waves').attrs.opacity, '0');
});

test('Dr. Quack avatar: static, welcome and voice options', () => {
  const quiet = createDuckSvg(22, 'celebrating', fakeDoc, { static: true });
  assert.match(quiet.attrs.class, /\bquack-duck--static\b/);
  assert.doesNotMatch(quiet.attrs.class, /quack-duck--welcome/);
  assert.equal(quiet.dataset.voice, undefined);

  const hello = createDuckSvg(68, 'idle', fakeDoc, { welcome: true });
  assert.match(hello.attrs.class, /\bquack-duck--welcome\b/);

  assert.equal(createDuckSvg(36, 'idle', fakeDoc, { voice: 'speaking' }).dataset.voice, 'speaking');
  assert.equal(createDuckSvg(36, 'idle', fakeDoc, { voice: 'listening' }).dataset.voice, 'listening');
  assert.equal(createDuckSvg(36, 'idle', fakeDoc, { voice: 'shouting' }).dataset.voice, undefined);

  // The one- to three-argument form still works for existing callers.
  assert.equal(createDuckSvg(20, 'working', fakeDoc).attrs.height, '20');
});

test('Dr. Quack avatar: setDuckVoiceState switches voice in place on the slot and its ducks', () => {
  const duck = { classList: { contains: (c) => c === 'quack-duck-svg' }, dataset: {} };
  const slot = { dataset: {}, querySelectorAll: () => [duck] };
  setDuckVoiceState(slot, 'speaking');
  assert.equal(slot.dataset.voice, 'speaking');
  assert.equal(duck.dataset.voice, 'speaking');
  setDuckVoiceState(slot, '');
  assert.equal(slot.dataset.voice, '');
  assert.equal('voice' in duck.dataset, false);
  setDuckVoiceState(duck, 'listening');
  assert.equal(duck.dataset.voice, 'listening');
  assert.doesNotThrow(() => setDuckVoiceState(null, 'speaking'));
});

test('Dr. Quack avatar: stylesheet animates the rig and stills it under reduced motion', () => {
  const css = fs.readFileSync(path.resolve('frontend/assets/css/components/dr-quack.css'), 'utf8');
  for (const keyframes of [
    'dqBreath',
    'dqBlink',
    'dqHoverWave',
    'dqWelcomeWave',
    'dqHelloHead',
    'dqMirrorGlint',
    'dqThinkHead',
    'dqThinkBubble',
    'dqWorkBob',
    'dqLampPulse',
    'dqAwaitTilt',
    'dqAmberPulse',
    'dqCelebrateHop',
    'dqCheer',
    'dqSparkleTwinkle',
    'dqAlertNudge',
    'dqListenTilt',
    'dqVoiceWave',
    'dqTalkBill',
    'dqTalkNod',
  ]) {
    assert.ok(css.includes(`@keyframes ${keyframes} `), `dr-quack.css is missing @keyframes ${keyframes}`);
  }

  // The reduced-motion block that stills the duck itself.
  const blocks = css.split('@media (prefers-reduced-motion: reduce)').slice(1);
  const duckBlock = blocks.find((b) => b.includes('.quack-duck-svg *'));
  assert.ok(duckBlock, 'no reduced-motion block covers .quack-duck-svg');
  assert.match(duckBlock, /animation:\s*none !important/);
  assert.match(duckBlock, /dq-duck-voice-waves/);

  // History avatars never move, whatever their mood.
  assert.match(css, /\.quack-duck-svg\.quack-duck--static \*/);
});
