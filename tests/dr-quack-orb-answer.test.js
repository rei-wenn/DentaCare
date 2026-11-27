// Staff mode, called by name: no page of his own. On every dashboard view but
// Today, "Hi Robi" opens the chat, as on the front desk. On Today he answers in
// the Robi card (the chat left closed), and a conversation that moves on to
// another view carries on in the chat there. "Hi Robi" on its own is a hello,
// never a command to press a button labelled "Robi".
// The full loop is checked in a browser; these tests hold the contract in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { STAFF_VIEW_KEYS, parseNavigationCommand } from '../frontend/assets/js/components/dr-quack-navigator.js';

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8');
const src = read('frontend/assets/js/components/dr-quack.js');
const css = read('frontend/assets/css/components/dr-quack.css');
const adminHtml = read('frontend/admin/index.html');
const adminJs = read('frontend/assets/js/pages/admin.js');

const bodyOf = (text, signature) => {
  const start = text.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  let depth = 0;
  for (let i = text.indexOf('{', text.indexOf(')', start)); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return '';
};

test('the dashboard has no Robi page: no nav pill, no view, no move there', () => {
  assert.doesNotMatch(adminHtml, /data-view="dr-quack"/);
  assert.doesNotMatch(adminHtml, /id="view-dr-quack"/);
  assert.doesNotMatch(adminJs, /'dr-quack'/);
  assert.ok(!STAFF_VIEW_KEYS.includes('dr-quack'));
  // "Robi" is a name, not a place: no staff view answers to it.
  for (const words of ['go to robi', 'open robi', 'robi']) {
    const command = parseNavigationCommand(words, { role: 'admin', pageKey: 'admin' });
    assert.ok(!(command?.kind === 'view' && command.view === 'dr-quack'), words);
  }
});

test('"Hi Robi" is a hello, never a command to press something', () => {
  const screen = bodyOf(src, 'async function handleScreenRequest(');
  assert.match(screen, /^[^]*?if \(isCallToRobi\(text\)\) return null;[^]*?parseSiteAction/);
});

test('called by name, the chat opens as on the front desk, except in the Today card', () => {
  assert.match(src, /const answersInPlace = \(\) => mode\?\.key === 'staff' && launcherHidden && !docked;/);
  const call = bodyOf(src, 'async function answerCall(');
  assert.match(call, /if \(!docked && !isOpen\(\) && !answersInPlace\(\)\) \{\s*pokeAvatar\(fabMark\);\s*setOpen\(true\);/);
  assert.match(call, /setVoiceLive\(true\)/);
  // The launcher orb is the front desk's: no caption card of its own.
  assert.doesNotMatch(src, /fabCaption|has-caption/);
  assert.doesNotMatch(css, /dq-fab-caption/);
  // Leaving Today mid-conversation carries it on in the chat.
  assert.match(bodyOf(src, 'function setLauncherHidden('), /leavingCard && voiceLive && mode\?\.key === 'staff'[^\n]*setOpen\(true\)/);
});

test('the Today card shows what was heard, then what Robi says, word by word', () => {
  assert.match(src, /if \(voice\.listening && text\) setCaption\('user', text\);/);
  assert.match(bodyOf(src, 'async function handleUserPrompt('), /setCaption\('user', clean\);/);
  const speak = bodyOf(src, 'function speakReply(');
  assert.match(speak, /setCaption\('bot', spokenSoFar\(spoken, fraction\)\)/);
  assert.match(speak, /onProgress: progress/);
  assert.match(bodyOf(src, 'function addMessage('), /setCaption\('bot', toSpeakable\(text\)\)/);

  assert.match(adminHtml, /id="quackCardCaption"/);
  // Its mic talks to Robi in the card (and ends it), instead of opening the chat.
  const card = bodyOf(adminJs, 'function wireQuackCard(');
  assert.match(card, /now\.live \? quackApi\.endTalk\(\) : quackApi\.talk\(\)/);
  assert.match(card, /quackApi\.onCaption/);
  assert.match(card, /quackApi\.onLiveChange/);
  assert.doesNotMatch(adminHtml, /id="quackCardVoice"[^>]*data-dr-quack-open/);
});
