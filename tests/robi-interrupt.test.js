// Cutting in on Robi: while he talks, a small listener hears "stop". These
// tests drive it with a fake browser recogniser that, like Chrome, splits what
// it hears into stretches (results) and keeps revising the newest one.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createInterruptListener } from '../frontend/assets/js/components/robi-interrupt.js';

const ANSWER =
  'Braces move crooked teeth into place over a year or two. Stop by the front desk for a fitting. Most patients wear them for eighteen months.';

function fakeBrowser({ failStarts = 0 } = {}) {
  const made = [];
  let starts = 0;
  class FakeRecognition {
    constructor() {
      this.running = false;
      this.results = [];
      made.push(this);
    }
    start() {
      starts += 1;
      if (starts <= failStarts) throw new Error('InvalidStateError: recognition already started');
      this.running = true;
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
    /** Sets stretch `index` to `transcript`, and reports every stretch from `from` on. */
    hear(index, transcript, { isFinal = false, from = index } = {}) {
      const result = [{ transcript }];
      result.isFinal = isFinal;
      this.results[index] = result;
      this.onresult?.({ resultIndex: from, results: this.results.slice() });
    }
  }
  globalThis.window = { webkitSpeechRecognition: FakeRecognition };
  globalThis.document = { visibilityState: 'visible', documentElement: { lang: 'en' } };
  return {
    made,
    live: () => made.filter((r) => r.running),
    cleanup() {
      delete globalThis.window;
      delete globalThis.document;
    },
  };
}

function listen(t, opts = {}, spoken = { all: ANSWER, now: '' }) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const browser = fakeBrowser(opts);
  t.after(() => browser.cleanup());
  const commands = [];
  const ear = createInterruptListener({ getSpoken: () => spoken, onCommand: (c) => commands.push(c) });
  ear.start();
  return { browser, ear, commands };
}

test('a "stop" is not lost when his voice starts a new stretch right after it', (t) => {
  const { browser, commands } = listen(t);
  const rec = browser.live()[0];
  rec.hear(0, 'stop');
  // Within a moment his voice carries on, and the recogniser opens a new stretch for it.
  rec.hear(1, 'most patients wear them', { from: 1 });
  rec.hear(1, 'most patients wear them for eighteen', { from: 1 });
  t.mock.timers.tick(200);
  assert.deepEqual(commands, [{ kind: 'stop' }]);
  assert.equal(browser.live().length, 0, 'the ear lets go once it has acted');
});

test('a "stop" finished in one stretch acts at once, even with his echo already in the next', (t) => {
  const { browser, commands } = listen(t);
  const rec = browser.live()[0];
  rec.hear(0, 'stop');
  // One event: the "stop" stretch is final and his echo has started a new one.
  rec.results[0] = Object.assign([{ transcript: 'stop' }], { isFinal: true });
  rec.hear(1, 'most patients', { from: 0 });
  assert.deepEqual(commands, [{ kind: 'stop' }]);
});

test('a "stop" heard again as something else in the same stretch is let go', (t) => {
  const { browser, commands } = listen(t);
  const rec = browser.live()[0];
  rec.hear(0, 'low stop');
  rec.hear(0, 'low stock alerts');
  t.mock.timers.tick(500);
  assert.deepEqual(commands, [], '"stop" turned out to be "stock"');
  assert.equal(browser.live().length, 1, 'still listening');
});

test('a lone "stop" counts even when his answer says "Stop by" elsewhere', (t) => {
  const { browser, commands } = listen(t, {}, { all: ANSWER, now: 'Most patients wear them for eighteen months.' });
  browser.live()[0].hear(0, 'stop', { isFinal: true });
  assert.deepEqual(commands, [{ kind: 'stop' }]);
});

test('his own "Stop by" said right now never stops him', (t) => {
  const { browser, commands } = listen(t, {}, { all: ANSWER, now: 'Stop by the front desk for a fitting.' });
  const rec = browser.live()[0];
  rec.hear(0, 'stop');
  rec.hear(0, 'stop by the front');
  rec.hear(0, 'stop by the front desk', { isFinal: true });
  t.mock.timers.tick(500);
  assert.deepEqual(commands, []);
});

test('a microphone that is still busy is tried again, not left deaf for the whole answer', (t) => {
  const { browser, ear, commands } = listen(t, { failStarts: 2 });
  assert.equal(browser.live().length, 0, 'the first start failed');
  t.mock.timers.tick(300);
  assert.equal(browser.live().length, 0, 'the second too');
  t.mock.timers.tick(300);
  assert.equal(browser.live().length, 1, 'listening on the third try');
  browser.live()[0].hear(0, 'stop', { isFinal: true });
  assert.deepEqual(commands, [{ kind: 'stop' }]);
  ear.stop();
});

test('Chrome ending the session by itself keeps the ear open', (t) => {
  const { browser, commands } = listen(t);
  browser.live()[0].end();
  t.mock.timers.tick(300);
  assert.equal(browser.live().length, 1);
  browser.live()[0].hear(0, 'no no stop', { isFinal: true });
  assert.deepEqual(commands, [{ kind: 'stop' }]);
});
