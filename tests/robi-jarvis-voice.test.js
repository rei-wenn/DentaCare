// Robi speaks in one voice only, "Jarvis": a British English male voice
// from the browser's own speech engine (never server audio), pitch 0.88 and
// rate 1.06, kept for every message, with the text still revealed word by word.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  JARVIS_VOICE,
  VOICE_STYLES,
  createVoiceIO,
  jarvisTier,
  pickAssistantVoice,
  respellForSpeech,
  toSpeakable,
} from '../frontend/assets/js/components/robi-voice.js';

const v = (name, lang, extra = {}) => ({ name, lang, voiceURI: name, localService: true, ...extra });

const DEVICE = [
  v('Microsoft David - English (United States)', 'en-US'),
  v('Google US English', 'en-US'),
  v('Google UK English Female', 'en-GB'),
  v('Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB'),
  v('Microsoft George - English (United Kingdom)', 'en-GB'),
  v('Microsoft Hazel - English (United Kingdom)', 'en-GB'),
];

test('jarvis: Daniel, George or Arthur first, then other British male voices, never a US default', () => {
  assert.match(pickAssistantVoice(DEVICE).name, /George/, 'a named Jarvis voice beats a nicer-sounding Ryan');
  assert.match(pickAssistantVoice([v('Daniel', 'en-GB'), v('Arthur', 'en-GB'), v('Samantha', 'en-US')]).name, /Daniel|Arthur/);
  assert.match(pickAssistantVoice(DEVICE.filter((x) => !/George/.test(x.name))).name, /Ryan/);
  assert.match(pickAssistantVoice([v('Alex', 'en-US'), v('English UK voice', 'en_GB')]).name, /UK voice/, 'any en-GB voice beats a US one');
  assert.match(pickAssistantVoice([v('Alex', 'en-US'), v('Some voice', 'en-UK')]).name, /Some voice/, 'en-UK counts as British');
  assert.equal(jarvisTier(v('Google UK English Female', 'en-GB')), 0, 'a female British voice is not Jarvis');
  assert.equal(jarvisTier(v('Daniel', 'en-GB')), 3);
  assert.equal(jarvisTier(v('Daniel', 'en-US')), 0);
  assert.deepEqual(JARVIS_VOICE, { pitch: 0.88, rate: 1.06 });
  assert.equal(VOICE_STYLES.cheerful, JARVIS_VOICE);
  assert.equal(VOICE_STYLES.briefing, JARVIS_VOICE, 'staff hear the same voice too');
});

/** A browser with speechSynthesis that "says" each utterance and reports word boundaries. */
function fakeBrowser(initialVoices) {
  let voices = initialVoices;
  const listeners = new Set();
  const spoken = [];
  const synth = {
    speaking: false,
    pending: false,
    getVoices: () => voices,
    addEventListener: (_e, fn) => listeners.add(fn),
    removeEventListener: (_e, fn) => listeners.delete(fn),
    cancel() {},
    speak(u) {
      spoken.push(u);
      setTimeout(() => {
        u.onstart?.();
        let at = 0;
        for (const word of u.text.split(' ')) {
          u.onboundary?.({ name: 'word', charIndex: at, charLength: word.length });
          at += word.length + 1;
        }
        u.onend?.();
      }, 1);
    },
  };
  globalThis.window = {
    speechSynthesis: synth,
    SpeechSynthesisUtterance: function (text) {
      this.text = text;
    },
    Audio: function () {
      throw new Error('server audio must never play');
    },
  };
  globalThis.document = { documentElement: { lang: 'en' } };
  return {
    spoken,
    setVoices(next) {
      voices = next;
      for (const fn of [...listeners]) fn();
    },
  };
}

test('jarvis: every message uses the same British voice, never server audio, with word-by-word progress', async (t) => {
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const browser = fakeBrowser([]);
  let synthesizeCalls = 0;
  const voice = createVoiceIO({
    server: { synthesize: async () => (synthesizeCalls++, { ok: true, blob: {} }) },
  });

  // Voices arrive late (as in Chrome): the first reply waits for them instead of using a default voice.
  setTimeout(() => browser.setVoices(DEVICE), 20);
  const progress = [];
  const ok = await voice.speak('Good morning. We open at nine.', 'cheerful', { onProgress: (f) => progress.push(f) });
  assert.equal(ok, true);
  assert.equal(synthesizeCalls, 0, 'no server voice');
  assert.ok(browser.spoken.length >= 2, 'one utterance per sentence');
  for (const u of browser.spoken) {
    assert.match(u.voice?.name ?? '', /George/);
    assert.equal(u.lang, 'en-GB');
    assert.equal(u.pitch, 0.88);
    assert.equal(u.rate, 1.06);
  }
  assert.ok(progress.length > browser.spoken.length, 'progress moves per word, not only per sentence');
  assert.ok(progress.every((f, i) => i === 0 || f >= progress[i - 1]), 'progress never goes backwards');
  assert.equal(progress.at(-1), 1);

  // The browser re-lists its voices (new objects) with a "better" one first: Jarvis stays the same voice.
  browser.setVoices([v('Daniel', 'en-GB'), ...DEVICE.map((x) => ({ ...x }))]);
  browser.spoken.length = 0;
  await voice.speak('Anything else?', 'briefing');
  assert.match(browser.spoken[0].voice.name, /George/, 'locked onto the first Jarvis voice');
  assert.equal(browser.spoken[0].rate, 1.06, 'staff briefings use the same delivery');
  voice.destroy();
});

test('jarvis: "Casalme" is said "Casal-me", while the screen keeps the real spelling', async (t) => {
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  assert.equal(respellForSpeech('Dr. Casalme is in today.').said, 'Dr. Casal-me is in today.');
  assert.equal(respellForSpeech('CASALME and casalme').said, 'Casal-me and Casal-me');
  assert.equal(respellForSpeech('Casalmendoza').said, 'Casalmendoza', 'only the whole name');
  assert.equal(toSpeakable('**Dr. Casalme** is in.'), 'Dr. Casalme is in.', 'the shown and remembered text is untouched');

  // Positions in the respelled words map back to the same places in the shown words.
  const { said, toShown } = respellForSpeech('Ask Casalme or Casalme now');
  assert.equal(said, 'Ask Casal-me or Casal-me now');
  assert.equal(toShown(3), 3, 'before the name');
  assert.equal(toShown(said.indexOf(' or')), 'Ask Casalme'.length, 'end of the first name');
  assert.equal(toShown(said.length), 'Ask Casalme or Casalme now'.length, 'the very end');

  const browser = fakeBrowser(DEVICE);
  const voice = createVoiceIO({ server: {} });
  const progress = [];
  const text = 'Dr. Jade Casalme is in today. Ask Dr. Casalme anything.';
  assert.equal(await voice.speak(text, 'cheerful', { onProgress: (f) => progress.push(f) }), true);
  assert.deepEqual(
    browser.spoken.map((u) => u.text.trim()),
    ['Dr. Jade Casal-me is in today.', 'Ask Dr. Casal-me anything.']
  );
  assert.ok(progress.every((f, i) => f <= 1 && (i === 0 || f >= progress[i - 1])), 'progress stays in step');
  assert.equal(progress.at(-1), 1);
  voice.destroy();
});

test('jarvis: every sentence is queued at once, so there is no pause between sentences', async (t) => {
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const browser = fakeBrowser(DEVICE);
  const voice = createVoiceIO({ server: {} });
  const done = voice.speak('Certainly. Dr. De Guzman is in today. Shall I open the booking page?', 'cheerful');
  // Before the first sentence has even started, all three are already with the engine.
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(browser.spoken.length, 3);
  assert.equal(await done, true, 'finishes once the last sentence ends');

  // Stopping mid-reply resolves at once and drops the rest.
  const stopped = voice.speak('One sentence. Another one. A third.', 'cheerful');
  voice.stopSpeaking();
  assert.equal(await stopped, false);
  voice.destroy();
});

test('jarvis: Stop silences the engine even when it says it is idle (a network voice still loading)', async (t) => {
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const browser = fakeBrowser(DEVICE);
  let cancels = 0;
  // `speaking` and `pending` stay false here, as some engines report while a voice loads.
  window.speechSynthesis.cancel = () => cancels++;
  const voice = createVoiceIO({ server: {} });
  const talking = voice.speak('One sentence. Another one. A third.', 'cheerful');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(browser.spoken.length, 3, 'all three sentences are with the engine');
  voice.stopSpeaking();
  assert.equal(cancels, 1, 'the queued sentences are cancelled');
  assert.equal(await talking, false);
  // Nothing queued any more: stopping again leaves the engine alone.
  voice.stopSpeaking();
  assert.equal(cancels, 1);
  voice.destroy();
});
