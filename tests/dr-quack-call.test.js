// "Hi Robi": answered at once, typed or spoken. Spoken, the mic does not
// wait the usual 1.5 s of silence first, and a bare "Robi?" is a hello too.
import test from 'node:test';
import assert from 'node:assert/strict';

import { isCallToRobi } from '../frontend/assets/js/components/dr-quack-voice.js';
import { tryInstantPatientReply } from '../frontend/assets/js/components/dr-quack-instant.js';

test('a call to Robi is recognised, however the recogniser spells it', () => {
  for (const heard of [
    'Hi robi',
    'hi robbie',
    'Hey Roby!',
    'hello rowby',
    'Good morning, Robi',
    'hi there robie',
    'Robi?',
    'robbie',
  ]) {
    assert.equal(isCallToRobi(heard), true, heard);
  }
  for (const heard of ['Hi', 'Hi Robi what are your hours', 'Robi, book me in', 'Hi Dr. Casalme', '']) {
    assert.equal(isCallToRobi(heard), false, heard);
  }
});

test('"Hi robi" and "Robi?" answer instantly, before clinic data loads', () => {
  for (const [message, greeting] of [
    ['Hi robi', 'Hi'],
    ['hey Robi', 'Hey'],
    ['Robi?', 'Hi'],
  ]) {
    const reply = tryInstantPatientReply(message, null, { role: 'guest' });
    assert.ok(reply, message);
    assert.match(reply.reply, new RegExp(`^${greeting}! I'm Robi`), message);
  }
  // Called again later in the chat: a short "What can I help you with?".
  const later = tryInstantPatientReply('Hi Robi', null, {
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

test('spoken "Hi Robi" is sent after a short pause, not the usual 1.5 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const sent = [];
    const voice = createVoiceIO({ lang: 'en', onFinal: (text) => sent.push(text) });
    assert.equal(voice.listen(), true);
    const rec = made.at(-1);
    rec.say('hi robbie', true);
    // The breath before a command ("Hi Robi… add 10 gloves") does not cut it off.
    t.mock.timers.tick(400);
    assert.deepEqual(sent, []);
    t.mock.timers.tick(500);
    assert.deepEqual(sent, ['Hi Robi']);
  });
});

test('a longer question still gets the full pause, so people are not cut off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const sent = [];
    const voice = createVoiceIO({ lang: 'en', onFinal: (text) => sent.push(text) });
    voice.listen();
    const rec = made.at(-1);
    // "Hi Robi" then more words: the call-only shortcut no longer applies.
    rec.say('hi robbie', true);
    t.mock.timers.tick(200);
    rec.say('what are your', false);
    t.mock.timers.tick(1000);
    assert.deepEqual(sent, []);
    t.mock.timers.tick(1200);
    assert.deepEqual(sent, ['Hi Robi what are your']);
  });
});

test('a hello is short: what Robi can do is told only when asked', async () => {
  const { smallTalkReply } = await import('../supabase/functions/dr-quack/patient/handler.ts');
  for (const role of ['guest', 'patient']) {
    const reply = tryInstantPatientReply('Hi Robi', null, { role }).reply;
    assert.equal(reply, "Hi! I'm Robi, DentaCare's virtual front desk. What can I do for you?", role);
    assert.equal(
      smallTalkReply('Hi Robi', role, null),
      "Hi! I'm Robi, the clinic's virtual front desk. What can I do for you?",
      role
    );
  }
  for (const question of [
    'What can you do?',
    'what you can do',
    'What can you help me with?',
    'How can you help me?',
    'What can you do for me, Robi?',
    'Who are you?',
  ]) {
    const instant = tryInstantPatientReply(question, null, { role: 'guest' });
    assert.match(instant?.reply || '', /treatments and fees/, question);
    assert.match(smallTalkReply(question, 'guest', null) || '', /explain treatments and prices/, question);
  }
});

test('the mic Robi opens after "What can I do for you?" stays quiet if nothing is said', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const errors = [];
    let missed = 0;
    const voice = createVoiceIO({
      lang: 'en',
      onError: (message) => errors.push(message),
      onNothingHeard: () => missed++,
    });
    voice.listen({ quietIfSilent: true });
    made.at(-1).onerror({ error: 'no-speech' });
    made.at(-1).stop();
    assert.equal(missed, 0, 'no "I didn’t catch that"');
    // Tapping the mic yourself and saying nothing still says what happened
    // (out loud, not as an error that would end a voice conversation).
    voice.listen();
    made.at(-1).onerror({ error: 'no-speech' });
    made.at(-1).stop();
    assert.equal(missed, 1);
    assert.deepEqual(errors, []);
  });
});

test('Robi says "didn’t catch that" when he heard something but got no usable words', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    const finals = [];
    let missed = 0;
    const voice = createVoiceIO({ lang: 'en', onFinal: (text) => finals.push(text), onNothingHeard: () => missed++ });

    // In a voice conversation: a sound, but no words.
    voice.listen({ quietIfSilent: true });
    made.at(-1).onsoundstart();
    made.at(-1).onerror({ error: 'no-speech' });
    made.at(-1).stop();
    assert.equal(missed, 1);

    // Words the recogniser barely trusts are not sent.
    voice.listen();
    made.at(-1).onresult({
      resultIndex: 0,
      results: [Object.assign([{ transcript: 'uh blah', confidence: 0.05 }], { isFinal: true })],
    });
    made.at(-1).stop();
    assert.equal(missed, 2);
    assert.deepEqual(finals, []);

    // A browser that reports no confidence (0) is trusted.
    voice.listen();
    made.at(-1).onresult({
      resultIndex: 0,
      results: [Object.assign([{ transcript: 'hello', confidence: 0 }], { isFinal: true })],
    });
    made.at(-1).stop();
    assert.deepEqual(finals, ['Hello']);
    assert.equal(missed, 2);
  });
});

test('Robi stays quiet when the person stops the mic themselves', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await withFakeRecogniser(async (createVoiceIO, made) => {
    let missed = 0;
    const voice = createVoiceIO({ lang: 'en', onNothingHeard: () => missed++ });
    // Mic tapped closed before saying anything.
    voice.listen();
    voice.stopListening();
    assert.equal(missed, 0);
    // End (or Escape, or the Text switch) throws the listen away, even after a sound.
    voice.listen();
    made.at(-1).onsoundstart();
    voice.cancelListening();
    assert.equal(missed, 0);
  });
});
