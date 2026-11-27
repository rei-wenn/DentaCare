// Staff work hands-free: Robi asks "Shall I go ahead?" before a change to the
// clinic's records (a plan, or a button such as Complete), and the admin's
// spoken yes runs it, the same as tapping Approve. "No" drops it. Only the
// very next message answers the question, so a later "okay" never approves
// anything. He also reads the whole dashboard view, not just what is in sight.
// The full loop is checked in a browser; these tests hold the contract in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  GO_AHEAD_QUESTION,
  asksSomething,
  isExplicitApproval,
  parseConsentReply,
  withGoAhead,
} from '../frontend/assets/js/components/dr-quack-consent.js';
import { needsStaffConsent } from '../frontend/assets/js/components/dr-quack-actions.js';
import { buildStaffPageContext } from '../frontend/assets/js/components/dr-quack-instant.js';
import { formatScreenScan } from '../frontend/assets/js/components/dr-quack-navigator.js';
import { MAX_PAGE_CONTEXT_CHARS } from '../supabase/functions/dr-quack/suggestions.ts';
import { buildStaffSystemPrompt } from '../supabase/functions/dr-quack/admin/prompt.ts';
import { summarizeStaffSteps } from '../supabase/functions/dr-quack/admin/summary.ts';

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8');
const core = read('frontend/assets/js/components/dr-quack.js');
const staff = read('frontend/assets/js/components/dr-quack-staff.js');
const actions = read('frontend/assets/js/components/dr-quack-actions.js');
const navigator = read('frontend/assets/js/components/dr-quack-navigator.js');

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

test('a yes, said any everyday way, answers "Shall I go ahead?"', () => {
  for (const said of [
    'yes',
    'Yes.',
    'Yeah',
    'yes please',
    'Yes, go ahead',
    'okay',
    'OK Robi',
    'sure',
    'go ahead',
    'go for it',
    'do it',
    'approve it',
    'Approve the plan',
    'confirm',
    'Robi, yes, run it',
    'yes yes do it now',
    'that’s right',
    'oo',
    'sige po',
    'Robbie go ahead',
  ]) {
    assert.equal(parseConsentReply(said), 'yes', said);
  }
});

test('a no drops it', () => {
  for (const said of ['no', 'No.', 'nope', 'no thanks', 'don’t', 'cancel', 'cancel it', 'cancel the plan', 'not now', 'never mind', 'forget it', 'hindi', 'wag na', 'no, Robi']) {
    assert.equal(parseConsentReply(said), 'no', said);
  }
});

test('anything else is a new message, never taken for an answer', () => {
  for (const said of [
    'yes but make it 20',
    'yes, and also check the bills',
    'go to stock',
    'what will that change?',
    'okay show me the bills',
    'confirm Maria’s appointment',
    'add 10 boxes of gloves',
    'yes no',
    'stop',
    'wait',
    '',
    'yes '.repeat(30),
  ]) {
    assert.equal(parseConsentReply(said), null, JSON.stringify(said));
  }
});

test('only an approval that names it re-opens a waiting plan later', () => {
  for (const said of ['approve it', 'go ahead', 'run the plan', 'confirm it', 'yes, do it', 'Robi, proceed']) {
    assert.ok(isExplicitApproval(said), said);
  }
  for (const said of ['yes', 'okay', 'sure', 'right', 'no', 'cancel it', 'approve Maria’s bill']) {
    assert.ok(!isExplicitApproval(said), said);
  }
});

test('Robi asks the question once, at the end', () => {
  assert.equal(GO_AHEAD_QUESTION, 'Shall I go ahead?');
  assert.equal(withGoAhead('I’ve prepared a restock of 10 gloves.'), 'I’ve prepared a restock of 10 gloves.\n\nShall I go ahead?');
  assert.equal(withGoAhead('Restock 10 gloves. Shall I go ahead?'), 'Restock 10 gloves. Shall I go ahead?');
  assert.ok(asksSomething('Which one do you mean?'));
  assert.ok(!asksSomething('Done.'));
});

test('the next message answers the question, and anything else lets it go', () => {
  const prompt = bodyOf(core, 'async function handleUserPrompt(');
  // Controls ("stop", "wait") come first and keep the question open.
  assert.match(prompt, /parseControlCommand\(clean\)[^]*?if \(isBusy\) return;\s*[^]*?const ask = consent;\s*consent = null;\s*const decision = ask \? parseConsentReply\(clean\) : null;/);
  // The answer runs before anything else could read the words as a command ("confirm" a button).
  assert.match(
    prompt,
    /const replyText = decision\s*\? await \(decision === 'yes' \? ask\.approve\(\) : ask\.cancel\(\)\)\s*: \(\(reask \? mode\.reaskConsent\(\) : null\) \?\?\s*\(await handleScreenRequest\(clean\)\) \?\?/
  );
  assert.match(prompt, /const reask = !ask && isExplicitApproval\(clean\)/);
  assert.match(bodyOf(core, 'function startConversation('), /consent = null;/);
  assert.match(core, /^ {4}askConsent,\r?$/m);
});

test('a button that changes records is pressed only on a yes', () => {
  const press = bodyOf(actions, 'async function press(');
  assert.match(press, /if \(staff && !consented && needsStaffConsent\(el\)\)/);
  assert.match(press, /Shall I go ahead\?/);
  // The screen may have moved on since the question.
  assert.match(press, /if \(!el\.isConnected \|\| !isShown\(el, exclude\) \|\| el\.disabled\)/);
  assert.match(press, /return press\(el, row, \{ consented: true \}\)/);
  // The page's own "Are you sure?" window is read out and asked about too.
  assert.match(press, /goAheadButtonIn\(dialog, exclude\)/);
  assert.match(press, /Shall I press “\$\{button\}”\?/);
  assert.match(press, /onDecline: \(\) => closeWindow\(dialog, doc\)/);
  // Its Cancel or Close is never the button that goes ahead.
  assert.match(bodyOf(actions, 'function goAheadButtonIn('), /!\/\^\(\?:cancel\|close\|back\|no\|keep\|go back\)\\b\/\.test/);
  assert.doesNotMatch(actions, /[\u0000-\u0008]/, 'no stray control characters');

  // Which buttons ask first: records-changing ones, and any in a window except Close.
  const button = (label, inWindow = false) => ({
    tagName: 'BUTTON',
    innerText: label,
    getAttribute: (name) => (name === 'type' ? 'button' : null),
    matches: () => false,
    closest: (sel) => (inWindow && sel.includes('dialog') ? {} : null),
  });
  assert.equal(needsStaffConsent(button('Complete')), true);
  assert.equal(needsStaffConsent(button('Mark no-show')), true);
  assert.equal(needsStaffConsent(button('Adjust')), false);
  assert.equal(needsStaffConsent(button('More actions for Maria Santos')), false);
  assert.equal(needsStaffConsent(button('Next', true)), true);
  assert.equal(needsStaffConsent(button('Close', true)), false);

  const settle = bodyOf(core, 'function settleSiteAction(');
  assert.match(settle, /if \(result\.confirm\) \{[^]*?const question = say\(result\.text\);\s*askConsent\(\{/);
  assert.match(settle, /const pressed = await result\.confirm\(\);/);
  assert.match(settle, /result\.onDecline\?\.\(\);/);
});

test('a plan card answers to a spoken yes or no, and says when it fails', () => {
  const card = bodyOf(staff, 'function addApprovalCard(');
  assert.match(card, /takeBack = ui\.askConsent\(\{ approve, cancel \}\)/);
  assert.match(card, /approveBtn\.addEventListener\('click', \(\) => approve\(\)\)/);
  assert.match(card, /cancelBtn\.addEventListener\('click', \(\) => cancel\(\)\)/);
  assert.match(card, /That didn’t go through/);
  assert.match(card, /Or just say “yes” to run it, or “no” to cancel\./);
  assert.match(bodyOf(staff, 'function addStaffReply('), /if \(plan\?\.steps\?\.length && !asksSomething\(text\)\) \{\s*ui\.dropSpeech\?\.\(\);\s*text = withGoAhead\(text\);/);
  assert.match(bodyOf(staff, 'function reaskConsent('), /is still waiting\. \$\{GO_AHEAD_QUESTION\}/);
});

test('the server asks too, and never approves anything itself', () => {
  const prompt = buildStaffSystemPrompt({ now: new Date('2026-11-27T02:00:00Z') });
  assert.match(prompt, /then ask "Shall I go ahead\?"/);
  assert.match(prompt, /You never approve anything yourself/);
  assert.doesNotMatch(prompt, /only the on-screen button is/);
  assert.match(prompt, /One spoken sentence can hold several commands/);
  const summary = summarizeStaffSteps([{ tool_name: 'adjust_inventory', status: 'awaiting_approval', result: null }]);
  assert.match(summary, /Nothing has been changed yet\. Shall I go ahead\?$/);
});

test('on the staff pages Robi reads the whole view, scrolled into sight or not', () => {
  assert.match(bodyOf(core, 'function readScreen('), /const whole = onStaffPage\(\);[^]*?scanScreen\(\{[^}]*whole \}\)[^]*?describeControls\(\{ exclude: panel, whole \}\)/);
  const scan = bodyOf(navigator, 'export function scanScreen(');
  assert.match(scan, /if \(!whole\) \{\s*const rect = el\.getBoundingClientRect\(\);\s*if \(rect\.bottom <= 0 \|\| rect\.top >= viewport\) continue;/);
  assert.match(bodyOf(actions, 'export function describeControls('), /if \(whole\) return true;/);
  const whole = formatScreenScan(
    { pageLabel: 'Staff dashboard', view: 'Stock', path: '/admin/index.html', visibleText: 'x '.repeat(2500), whole: true },
    { maxChars: 6000 }
  );
  assert.match(whole, /Text on this view \(all of it, scrolled into sight or not\)/);
  assert.ok(whole.length > 4000);
  // What the browser sends fits what the server keeps.
  const context = buildStaffPageContext({ appts: [], stock: [], bills: [], inquiries: [], today: [] }, 'y'.repeat(9000));
  assert.ok(context.length <= MAX_PAGE_CONTEXT_CHARS);
  assert.ok(context.length >= 6000);
});
