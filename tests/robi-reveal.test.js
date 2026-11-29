// Voice mode writes the reply out as it is spoken. Without word timings the
// device voice goes sentence by sentence, so sentences must split where a
// person would pause, not after "Dr." or "a.m.".
import test from 'node:test';
import assert from 'node:assert/strict';

import { splitForSpeech, splitLead, tidyTranscript, wordLengthAt } from '../frontend/assets/js/components/robi-voice.js';
import { alignSpokenWords } from '../frontend/assets/js/components/robi-reveal.js';

test('speech chunks: one sentence each, but never split after Dr. or a.m.', () => {
  assert.deepEqual(
    splitForSpeech("Certainly. I'm taking you to Dr. De Guzman's booking page. We open at 9 a.m. tomorrow. Anything else?", 1),
    ['Certainly.', "I'm taking you to Dr. De Guzman's booking page.", 'We open at 9 a.m. tomorrow.', 'Anything else?']
  );
  // The default still groups short sentences into longer utterances.
  assert.equal(splitForSpeech('One. Two. Three.').length, 1);
  // Very long single sentences split at clause boundaries so Chrome's ~15s utterance cap never cuts them off.
  const longSentence =
    'Cancellations are highest on Mondays at 14%, concentrated in morning slots between 9 AM and 11 AM, led by Dental Cleaning and Orthodontic Adjustment, with a median booking lead time of 6 days compared with 2 days for completed visits, and 10 pending bookings still waiting confirmation.';
  const parts = splitForSpeech(longSentence, 1);
  assert.ok(parts.length >= 2, 'long single sentence splits into multiple utterances');
  assert.ok(parts.every((p) => p.length <= 220), 'each utterance stays under Chrome’s 15s cutoff');
});

test('the screen shows exactly the words the voice has reached, not a share of characters', () => {
  const display = "Here's what we offer: Braces and Alignment (~30 min) Root Canal Treatment (~60 min) Tooth Extraction (~45 min)".split(' ');
  const spoken = "Here's what we offer: Braces and Alignment (30 min). Root Canal Treatment (60 min). Tooth Extraction (45 min).";
  const { starts, shown } = alignSpokenWords(display, spoken);
  const shownWhileSaying = (word) => {
    const i = starts.findIndex((s) => spoken.startsWith(word, s));
    return display.slice(0, shown[i]).join(' ');
  };
  assert.equal(shownWhileSaying('Treatment'), "Here's what we offer: Braces and Alignment (~30 min) Root Canal Treatment");
  assert.equal(shownWhileSaying('Tooth'), "Here's what we offer: Braces and Alignment (~30 min) Root Canal Treatment (~60 min) Tooth");
  assert.equal(shown.at(-1), display.length);
});

test('spoken wording that differs from the screen still lines up', () => {
  const display = 'Open **Mon–Sat**, 9:00 AM – 5:00 PM. Cleaning — ₱1,500.'.replace(/\*/g, '').split(' ');
  const spoken = 'Open Monday to Saturday, 9:00 AM to 5:00 PM. Cleaning, 1500 pesos.';
  const { starts, shown } = alignSpokenWords(display, spoken);
  const at = (word) => display.slice(0, shown[starts.findIndex((s) => spoken.startsWith(word, s))]).join(' ');
  assert.equal(at('Saturday,'), 'Open');
  assert.equal(at('9:00'), 'Open Mon–Sat, 9:00');
  assert.equal(at('1500'), 'Open Mon–Sat, 9:00 AM – 5:00 PM. Cleaning — ₱1,500.');
});

test('word boundaries without charLength still cover the whole word', () => {
  assert.equal(wordLengthAt('Good afternoon, sir.', 5), 10);
  assert.equal(wordLengthAt('Good afternoon', 4), 0);
});

test('the voice starts on a short lead sentence while the rest is still being made', () => {
  assert.deepEqual(splitLead('Certainly. We open at nine in the morning, Monday to Saturday. Anything else?'), [
    'Certainly. We open at nine in the morning, Monday to Saturday.',
    'Anything else?',
  ]);
  assert.deepEqual(splitLead('We are open Monday to Saturday.'), ['We are open Monday to Saturday.']);
  assert.deepEqual(splitLead(''), []);
});

test('transcripts write "doctor" the way the person meant it', () => {
  assert.equal(tidyTranscript('hi robbie'), 'Hi Robi');
  assert.equal(tidyTranscript('roby what are your hours'), 'Robi what are your hours');
  assert.equal(tidyTranscript('Hello Robbie, is doctor Casalme free?'), 'Hello Robi, is Dr. Casalme free?');
  // Names that only start like it stay as said.
  assert.equal(tidyTranscript('ask Robinson about robes'), 'Ask Robinson about robes');
  assert.equal(tidyTranscript('do you know dr kasal me'), 'Do you know Dr. Kasal me');
  assert.equal(tidyTranscript('Doktor Montalbo please'), 'Dr. Montalbo please');
  assert.equal(tidyTranscript('I need to see a doctor'), 'I need to see a doctor');
  assert.equal(tidyTranscript('my docter said so'), 'My doctor said so');
  assert.equal(tidyTranscript('  '), '');
});
