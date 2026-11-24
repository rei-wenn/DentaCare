// Voice mode writes the reply out as it is spoken. Without word timings the
// device voice goes sentence by sentence, so sentences must split where a
// person would pause, not after "Dr." or "a.m.".
import test from 'node:test';
import assert from 'node:assert/strict';

import { splitForSpeech, wordLengthAt } from '../frontend/assets/js/components/dr-quack-voice.js';

test('speech chunks: one sentence each, but never split after Dr. or a.m.', () => {
  assert.deepEqual(
    splitForSpeech("Certainly. I'm taking you to Dr. De Guzman's booking page. We open at 9 a.m. tomorrow. Anything else?", 1),
    ['Certainly.', "I'm taking you to Dr. De Guzman's booking page.", 'We open at 9 a.m. tomorrow.', 'Anything else?']
  );
  // The default still groups short sentences into longer utterances.
  assert.equal(splitForSpeech('One. Two. Three.').length, 1);
});

test('word boundaries without charLength still cover the whole word', () => {
  assert.equal(wordLengthAt('Good afternoon, sir.', 5), 10);
  assert.equal(wordLengthAt('Good afternoon', 4), 0);
});
