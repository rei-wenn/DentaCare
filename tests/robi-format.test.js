// Robi's replies use light Markdown; the chat must show it formatted,
// never as raw "**" or "* " markers.
import test from 'node:test';
import assert from 'node:assert/strict';

import { appendInline, parseReply } from '../frontend/assets/js/components/robi-format.js';

// Just enough of a DOM to see what appendInline builds.
const fakeDoc = {
  createTextNode: (text) => ({ text }),
  createElement: (tag) => ({ tag, children: [], append(...n) { this.children.push(...n); } }),
};
const flat = (n) => (n.text != null ? n.text : `<${n.tag}>${n.children.map(flat).join('')}</${n.tag}>`);
const inline = (text) => flat(appendInline(fakeDoc.createElement('p'), text, fakeDoc));

test('format: **bold** and *italic* become real emphasis', () => {
  assert.equal(inline('**Check-up and Cleaning** (₱800, 30 mins)'), '<p><strong>Check-up and Cleaning</strong> (₱800, 30 mins)</p>');
  assert.equal(inline('a *gentle* clean'), '<p>a <em>gentle</em> clean</p>');
  assert.equal(inline('2 * 3 = 6'), '<p>2 * 3 = 6</p>', 'a lone star is left alone');
  assert.equal(inline('<b>hi</b>'), '<p><b>hi</b></p>', 'markup stays text, never HTML');
});

test('format: "* " and "1. " lines become lists, other lines paragraphs', () => {
  const blocks = parseReply(
    'Here are the dental services we offer:\n\n* **Check-up and Cleaning** (₱800) - Routine exams.\n* **Dental X-ray** (₱600)\n\nWant to book one?'
  );
  assert.deepEqual(blocks.map((b) => b.kind), ['p', 'ul', 'p']);
  assert.deepEqual(blocks[1].items, ['**Check-up and Cleaning** (₱800) - Routine exams.', '**Dental X-ray** (₱600)']);

  const steps = parseReply('1. Pick a time\n2. Tap Confirm');
  assert.equal(steps[0].kind, 'ol');
  assert.equal(steps[0].items.length, 2);
});

test('format: Markdown pipe tables parse into table blocks', () => {
  const blocks = parseReply(
    'Comparison:\n\n| Metric | Nov | Oct |\n| --- | --- | --- |\n| Revenue | ₱10,000 | ₱8,000 |\n| Visits | 25 | 20 |'
  );
  assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table']);
  assert.deepEqual(blocks[1].headers, ['Metric', 'Nov', 'Oct']);
  assert.equal(blocks[1].rows.length, 2);
  assert.deepEqual(blocks[1].rows[0], ['Revenue', '₱10,000', '₱8,000']);
});
