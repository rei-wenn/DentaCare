// "Hi Dr. Quack": answered at once, typed or spoken. Spoken, the mic does not
// wait the usual 1.5 s of silence first, and a bare "Dr. Quack?" is a hello too.
import test from 'node:test';
import assert from 'node:assert/strict';

import { isCallToDrQuack } from '../frontend/assets/js/components/dr-quack-voice.js';
import { tryInstantPatientReply } from '../frontend/assets/js/components/dr-quack-instant.js';

test('a call to Dr. Quack is recognised, however the recogniser spells it', () => {
  for (const heard of [
    'Hi dr. quack',
    'hi doctor quack',
    'Hey Dr Quack!',
    'hello dock quack',
    'Good morning, Dr. Quack',
    'hi there doctor quak',
    'Dr. Quack?',
    'doctor quack',
  ]) {
    assert.equal(isCallToDrQuack(heard), true, heard);
  }
  for (const heard of ['Hi', 'Hi Dr. Quack what are your hours', 'Dr. Quack, book me in', 'Hi Dr. Casalme', '']) {
    assert.equal(isCallToDrQuack(heard), false, heard);
  }
});

test('"Hi dr. quack" and "Dr. Quack?" answer instantly, before clinic data loads', () => {
  for (const [message, greeting] of [
    ['Hi dr. quack', 'Hi'],
    ['hey doctor quack', 'Hey'],
    ['Dr. Quack?', 'Hi'],
  ]) {
    const reply = tryInstantPatientReply(message, null, { role: 'guest' });
    assert.ok(reply, message);
    assert.match(reply.reply, new RegExp(`^${greeting}! I'm Dr\\. Quack`), message);
  }
  // Called again later in the chat: a short "What can I help you with?".
  const later = tryInstantPatientReply('Hi Dr. Quack', null, {
    role: 'patient',
    history: [{ role: 'assistant', content: 'Hello!' }],
  });
  assert.equal(later.reply, 'Hi! What can I help you with?');
});

/** Loads a fresh copy of the voice module with a fake browser recogniser. */
async function withFakeRecogniser(run) {
  const made = [];
  class FakeRecognition {
    constructor() {
      this.stopped = false;
      made.push(this);
    }
    start() {}
    stop() {
      if (this.stopped) return;
      this.stopped = true;
      this.onend?.();
    }
    abort() {
      this.stop();
    }
    say(transcript, isFinal) {
      const result = [{ transcript }];
      result.isFinal = isFinal;
      this.onresult?.({ resultIndex: 0, results: [result] });
    }
  }
  globalThis.window = { webkitSpeechRecognition: FakeRecognition };
  globalThis.document = { documentElement: { lang: 'en' } };
  try {
    const { createVoiceIO } = await import(`../frontend/assets/js/components/dr-quack-voice.js?fake=${Math.random()}`);
    await run(createVoiceIO, made);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
}

test('spoken "Hi Dr. Quack" is sent after a short pause, not the usual 1.5 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const sent = [];
    const voice = createVoiceIO({ lang: 'en', onFinal: (text) => sent.push(text) });
    assert.equal(voice.listen(), true);
    const rec = made.at(-1);
    rec.say('hi doctor quack', true);
    t.mock.timers.tick(400);
    assert.deepEqual(sent, ['Hi Dr. Quack']);
  });
});

test('a longer question still gets the full pause, so people are not cut off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const sent = [];
    const voice = createVoiceIO({ lang: 'en', onFinal: (text) => sent.push(text) });
    voice.listen();
    const rec = made.at(-1);
    // "Hi Dr. Quack" then more words: the call-only shortcut no longer applies.
    rec.say('hi doctor quack', true);
    t.mock.timers.tick(200);
    rec.say('what are your', false);
    t.mock.timers.tick(1000);
    assert.deepEqual(sent, []);
    t.mock.timers.tick(1200);
    assert.deepEqual(sent, ['Hi Dr. Quack what are your']);
  });
});

test('a hello is short: what Dr. Quack can do is told only when asked', async () => {
  const { smallTalkReply } = await import('../supabase/functions/dr-quack/patient/handler.ts');
  for (const role of ['guest', 'patient']) {
    const reply = tryInstantPatientReply('Hi Dr. Quack', null, { role }).reply;
    assert.equal(reply, "Hi! I'm Dr. Quack, DentaCare's virtual front desk. What can I do for you?", role);
    assert.equal(
      smallTalkReply('Hi Dr. Quack', role, null),
      "Hi! I'm Dr. Quack, the clinic's virtual front desk. What can I do for you?",
      role
    );
  }
  for (const question of [
    'What can you do?',
    'what you can do',
    'What can you help me with?',
    'How can you help me?',
    'What can you do for me, Dr. Quack?',
    'Who are you?',
  ]) {
    const instant = tryInstantPatientReply(question, null, { role: 'guest' });
    assert.match(instant?.reply || '', /treatments and fees/, question);
    assert.match(smallTalkReply(question, 'guest', null) || '', /explain treatments and prices/, question);
  }
});

test('the mic Dr. Quack opens after "What can I do for you?" stays quiet if nothing is said', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const errors = [];
    const voice = createVoiceIO({ lang: 'en', onError: (message) => errors.push(message) });
    voice.listen({ quietIfSilent: true });
    made.at(-1).onerror({ error: 'no-speech' });
    made.at(-1).stop();
    assert.deepEqual(errors, [], 'no "I didn’t catch that"');
    // Tapping the mic yourself and saying nothing still explains what happened.
    voice.listen();
    made.at(-1).onerror({ error: 'no-speech' });
    made.at(-1).stop();
    assert.equal(errors.length, 1);
  });
});
