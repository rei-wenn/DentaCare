import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DR_QUACK_MOODS,
  DR_QUACK_VOICE_STATES,
  pokeAvatar,
  setAvatarVoiceState,
} from '../frontend/assets/js/components/dr-quack-avatar.js';

test('Dr. Quack avatar: exports the six moods and two voice states, frozen', () => {
  assert.deepEqual(DR_QUACK_MOODS, ['idle', 'thinking', 'working', 'awaiting_approval', 'celebrating', 'alert']);
  assert.deepEqual(DR_QUACK_VOICE_STATES, ['listening', 'speaking']);
  assert.ok(Object.isFrozen(DR_QUACK_MOODS));
  assert.ok(Object.isFrozen(DR_QUACK_VOICE_STATES));
});

test('Dr. Quack avatar: setAvatarVoiceState sets the slot and clears anything unknown', () => {
  const slot = { dataset: {} };
  setAvatarVoiceState(slot, 'speaking');
  assert.equal(slot.dataset.voice, 'speaking');
  setAvatarVoiceState(slot, 'listening');
  assert.equal(slot.dataset.voice, 'listening');
  setAvatarVoiceState(slot, 'shouting');
  assert.equal(slot.dataset.voice, '');
  setAvatarVoiceState(slot, '');
  assert.equal(slot.dataset.voice, '');
  assert.doesNotThrow(() => setAvatarVoiceState(null, 'speaking'));
});

test('Dr. Quack avatar: pokeAvatar plays once and clears itself', async () => {
  const classes = new Set();
  const slot = {
    offsetWidth: 40,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
    },
  };
  pokeAvatar(slot);
  assert.ok(classes.has('is-poked'));
  await new Promise((resolve) => setTimeout(resolve, 750));
  assert.ok(!classes.has('is-poked'));
  assert.doesNotThrow(() => pokeAvatar(null));
});

test('Dr. Quack avatar: stylesheet keeps the poke and amber ring, and stills them under reduced motion', () => {
  const css = fs.readFileSync(path.resolve('frontend/assets/css/components/dr-quack.css'), 'utf8');
  for (const keyframes of ['dqPokeMark', 'dqPokeRipple', 'dqRingPulse', 'dqDotPulse']) {
    assert.ok(css.includes(`@keyframes ${keyframes} `), `dr-quack.css is missing @keyframes ${keyframes}`);
  }
  // The duck is gone: no rig, no poses.
  assert.doesNotMatch(css, /quack-duck|dq-duck-/);

  // Amber only when the person is needed.
  assert.match(css, /\[data-mood='awaiting_approval'\], \[data-mood='alert'\]\)::after/);

  const blocks = css.split('@media (prefers-reduced-motion: reduce)').slice(1);
  const faceBlock = blocks.find((b) => b.includes('.dq-orb *'));
  assert.ok(faceBlock, 'no reduced-motion block covers the orb');
  assert.match(faceBlock, /animation:\s*none !important/);
  assert.match(faceBlock, /\.dq-fab-mark::after/);
});
