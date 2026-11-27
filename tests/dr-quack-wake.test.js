// Hands-free "Hi Robi": with the switch on, saying the call opens the
// chat and answers, with no click. These tests drive the background listener
// with a fake browser recogniser.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createWakeListener, findWakeCall } from '../frontend/assets/js/components/dr-quack-wake.js';

test('finds the call, and whatever was asked straight after it', () => {
  assert.equal(findWakeCall('hi robbie'), 'Hi Robi');
  assert.equal(findWakeCall('um so hey roby what are your hours'), 'Hey Robi what are your hours');
  assert.equal(findWakeCall('Good morning Robi'), 'Good morning Robi');
  assert.equal(findWakeCall('hello there rowby'), 'Hello there Robi');
  // Talking about Robi, or Robi's own voice, is not a call.
  for (const heard of ['I asked Robi yesterday', "Hi! I'm Robi, DentaCare's front desk", 'Robi', 'hi there', '']) {
    assert.equal(findWakeCall(heard), null, heard);
  }
});

function fakeBrowser() {
  const made = [];
  class FakeRecognition {
    constructor() {
      this.running = false;
      made.push(this);
    }
    start() {
      this.running = true;
      this.onstart?.();
    }
    stop() {
      this.end();
    }
    abort() {
      this.end();
    }
    end() {
      if (!this.running) return;
      this.running = false;
      this.onend?.();
    }
    say(transcript, isFinal = true) {
      const result = [{ transcript }];
      result.isFinal = isFinal;
      this.onresult?.({ resultIndex: 0, results: [result] });
    }
    fail(error) {
      this.onerror?.({ error });
      this.end();
    }
  }
  globalThis.window = { webkitSpeechRecognition: FakeRecognition };
  globalThis.document = {
    visibilityState: 'visible',
    documentElement: { lang: 'en' },
    addEventListener() {},
    removeEventListener() {},
  };
  return {
    made,
    live: () => made.filter((r) => r.running),
    cleanup() {
      delete globalThis.window;
      delete globalThis.document;
    },
  };
}

test('"Hi Robi" wakes it at once, then it holds off until the chat resumes it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser();
  try {
    const calls = [];
    const wake = createWakeListener({ onWake: (text) => calls.push(text) });
    wake.start();
    assert.equal(browser.live().length, 1, 'the mic opens in the background');
    browser.live()[0].say('hi robbie');
    t.mock.timers.tick(400);
    assert.deepEqual(calls, [], 'a breath before the command does not cut it off');
    t.mock.timers.tick(500);
    assert.deepEqual(calls, ['Hi Robi']);
    // The chat answers out loud now: nothing listens, so Robi never hears himself.
    t.mock.timers.tick(5000);
    assert.equal(browser.live().length, 0);
    wake.resume();
    assert.equal(browser.live().length, 1, 'back to listening once the chat is quiet');
    wake.stop();
  } finally {
    browser.cleanup();
  }
});

test('a question asked with the call waits for the person to finish', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser();
  try {
    const calls = [];
    const wake = createWakeListener({ onWake: (text) => calls.push(text) });
    wake.start();
    const rec = browser.live()[0];
    rec.say('hey robie');
    t.mock.timers.tick(200);
    rec.say('what time do you open on Saturday', false);
    t.mock.timers.tick(1500);
    assert.deepEqual(calls, [], 'still talking');
    t.mock.timers.tick(700);
    assert.deepEqual(calls, ['Hey Robi what time do you open on Saturday']);
  } finally {
    browser.cleanup();
  }
});

test('ordinary talk near the computer never opens the chat', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser();
  try {
    const calls = [];
    const wake = createWakeListener({ onWake: (text) => calls.push(text) });
    wake.start();
    browser.live()[0].say('my dentist is Dr. Casalme and I like Robi');
    t.mock.timers.tick(5000);
    assert.deepEqual(calls, []);
    wake.stop();
    assert.equal(browser.live().length, 0, 'switched off: the mic closes');
  } finally {
    browser.cleanup();
  }
});

test('keeps listening when the browser ends its session, and stays off while paused', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser();
  try {
    const wake = createWakeListener({ onWake() {} });
    wake.start();
    browser.live()[0].fail('no-speech');
    assert.equal(browser.live().length, 0);
    t.mock.timers.tick(300);
    assert.equal(browser.live().length, 1, 'restarted after the browser stopped it');
    wake.pause();
    t.mock.timers.tick(20000);
    assert.equal(browser.live().length, 0, 'paused while the chat talks or listens');
    wake.resume();
    assert.equal(browser.live().length, 1);
    wake.stop();
  } finally {
    browser.cleanup();
  }
});

test('a blocked microphone switches hands-free off and says why', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser();
  try {
    const blocked = [];
    const wake = createWakeListener({ onWake() {}, onBlocked: (reason) => blocked.push(reason) });
    wake.start();
    browser.live()[0].fail('not-allowed');
    t.mock.timers.tick(20000);
    assert.deepEqual(blocked, ['blocked']);
    assert.equal(wake.enabled, false);
    assert.equal(browser.live().length, 0, 'never retries a blocked mic');
  } finally {
    browser.cleanup();
  }
});

test('a speech service that keeps failing is given up on, with growing waits between tries', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser();
  try {
    const blocked = [];
    const wake = createWakeListener({ onWake() {}, onBlocked: (reason) => blocked.push(reason) });
    wake.start();
    for (let i = 0; i < 6 && browser.live().length; i++) {
      browser.live()[0].fail('network');
      t.mock.timers.tick(20000);
    }
    assert.deepEqual(blocked, ['failing']);
    assert.equal(browser.made.length, 6);
  } finally {
    browser.cleanup();
  }
});
