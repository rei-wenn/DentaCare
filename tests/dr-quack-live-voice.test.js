// Continuous voice: once a voice conversation starts (the Voice switch, the
// mic in voice mode, or "Hi Robi"), Robi keeps listening after every reply
// until the person ends it (End, the Text switch, or Escape). Closing the
// panel or moving to another page does not end it. The full loop is checked
// in a browser; these tests hold the contract in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.resolve('frontend/assets/js/components/dr-quack.js'), 'utf8');

const bodyOf = (signature) => {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  let depth = 0;
  // The body's brace comes after the parameter list (which may hold `{ … } = {}`).
  for (let i = src.indexOf('{', src.indexOf(')', start)); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  return '';
};

test('live voice: the mic opens again after each reply, and silence just listens again', () => {
  const rearm = bodyOf('function rearmLive()');
  // Waits until whatever Robi is saying has been said, so he never hears himself.
  assert.match(rearm, /chain\.then/);
  assert.match(rearm, /voice\.listen\(\{ quietIfSilent: true \}\)/);
  // The background "Hi Robi" listener steps aside while the conversation is on.
  assert.match(bodyOf('function syncWake()'), /if \(voiceLive\) \{\s*wake\?\.pause\(\);\s*rearmLive\(\);/);
});

test('live voice: starts from the Voice switch, the mic in voice mode, and "Hi Robi"', () => {
  assert.match(bodyOf('async function answerCall('), /setVoiceLive\(true\)/);
  assert.match(src, /if \(ioMode === 'voice'\) setVoiceLive\(true\);\s*\(ioMode === 'voice' && speechSupport\.stt \? mic : input\)/);
  assert.match(bodyOf("mic.addEventListener('click'"), /if \(ioMode === 'voice'\) \{\s*setVoiceLive\(true\);/);
});

test('live voice: only End, the Text switch or Escape end it; closing the panel does not', () => {
  assert.match(bodyOf("endVoiceBtn.addEventListener('click'"), /setVoiceLive\(false\)/);
  assert.match(bodyOf('function setIoMode('), /if \(ioMode === 'text'\) setVoiceLive\(false\);/);
  assert.match(bodyOf("panel.addEventListener('keydown'"), /event\.key === 'Escape' && voiceLive[\s\S]*?setVoiceLive\(false\)/);
  assert.match(bodyOf('function setOpen('), /\} else if \(!voiceLive\) \{[\s\S]*?silenceVoice\(\);/);
  // It carries on to the next page in this tab.
  assert.match(src, /sessionStorage\.setItem\(VOICE_LIVE_KEY, '1'\)/);
  assert.match(src, /if \(readVoiceLive\(\)\) \{\s*if \(ioMode === 'voice'\) setVoiceLive\(true\);/);
});

test('live voice: a blocked mic or repeated failures end it with the reason shown', () => {
  const onError = src.slice(src.indexOf('    onError(message) {'), src.indexOf('  wake = createWakeListener'));
  assert.match(onError, /\+\+liveFailures >= MAX_LIVE_FAILURES/);
  assert.match(onError, /setVoiceLive\(false\)/);
});
