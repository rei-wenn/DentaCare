// Using the website: "How can I create an account?" gets the exact steps from
// the sign-up page, not a generic "I can help you find an open time" menu.
import test from 'node:test';
import assert from 'node:assert/strict';

import { siteGuideReply } from '../frontend/assets/js/components/dr-quack-site-guide.js';
import { tryInstantPatientReply } from '../frontend/assets/js/components/dr-quack-instant.js';
import { buildPatientSystemPrompt } from '../supabase/functions/dr-quack/patient/prompt.ts';

const CASES = [
  ['How can i create an account', 'create-account'],
  ['How do I sign up?', 'create-account'],
  ['I want to register', 'create-account'],
  ['Is the account free?', 'create-account'],
  ['How do I log in?', 'log-in'],
  ['I forgot my password', 'reset-password'],
  ['How can I reset my password?', 'reset-password'],
  ["I didn't get the confirmation email", 'confirm-email'],
  ['How does booking work?', 'how-booking-works'],
  ['How do I cancel my appointment?', 'cancel-reschedule'],
  ['How can I change my phone number?', 'update-profile'],
  ['Can I turn off the reminders?', 'reminders'],
  ['What is in the patient portal?', 'portal'],
];

test('site guide: each "how do I…" question gets its own topic', () => {
  for (const [question, topic] of CASES) {
    assert.equal(siteGuideReply(question)?.topic, topic, question);
  }
});

test('site guide: leaves clinic questions alone', () => {
  for (const question of [
    'What services do you offer?',
    'What is the clinic phone number?',
    'Book an appointment',
    'Who are your dentists?',
    'What are the clinic hours?',
  ]) {
    assert.equal(siteGuideReply(question), null, question);
  }
});

test('site guide: "How can i create an account" answers with the sign-up steps at once', () => {
  const reply = tryInstantPatientReply('How can i create an account', null, { role: 'guest' });
  assert.ok(reply, 'answered instantly, even before clinic data loads');
  assert.match(reply.reply, /Sign Up/);
  assert.match(reply.reply, /Continue with Google/);
  assert.match(reply.reply, /at least 8 characters, with a letter and a number/);
  assert.match(reply.reply, /confirmation link/);
  assert.doesNotMatch(reply.reply, /find a real open time/);
  assert.deepEqual(reply.richCards, [{ type: 'cta', label: 'Create an account', href: 'account/signup.html' }]);
});

test('site guide: signed-in patients are not sent to log in again', () => {
  assert.match(siteGuideReply('How do I log in?', { role: 'patient' }).reply, /already logged in/);
  assert.doesNotMatch(siteGuideReply('How does booking work?', { role: 'patient' }).reply, /Create a free account/);
  assert.match(siteGuideReply('How does booking work?', { role: 'guest' }).reply, /^1\. Create a free account/);
});

test('site guide: the server prompt carries the same website facts', () => {
  const prompt = buildPatientSystemPrompt({ role: 'guest' });
  assert.match(prompt, /Create an account \(free\): open the Sign Up page/);
  assert.match(prompt, /Forgot password/);
});

test('site guide: "What is DentaCare?" gets the About page answer at once', () => {
  for (const question of [
    'What is dentacare',
    "What's DentaCare?",
    'what is dentacare clinic',
    'Tell me about the clinic',
    'Tell me more about DentaCare',
    'What is this website?',
    'What does DentaCare do?',
    'so what is dentacare all about',
  ]) {
    assert.equal(siteGuideReply(question)?.topic, 'about', question);
  }
  const reply = tryInstantPatientReply('What is dentacare', null, { role: 'guest' });
  assert.match(reply.reply, /^DentaCare Clinic is a family dental clinic in Alangilan, Batangas/);
  assert.match(reply.reply, /what it costs/);
  assert.doesNotMatch(reply.reply, /couldn.t find/);
  assert.deepEqual(reply.richCards, [{ type: 'cta', label: 'About DentaCare', href: 'pages/about.html' }]);
  // Specific clinic questions are not swallowed by the overview.
  for (const question of ["What is DentaCare's phone number?", 'What is the clinic address?', 'What are the clinic hours?']) {
    assert.notEqual(siteGuideReply(question)?.topic, 'about', question);
  }
  assert.match(buildPatientSystemPrompt({ role: 'guest' }), /About DentaCare \(from the About page/);
});

test('site guide: "cancel my appointment" is left to the assistant, which prepares it', () => {
  assert.equal(siteGuideReply('I want to cancel my appointment', { role: 'patient' }), null);
  assert.equal(siteGuideReply('Reschedule my visit to Friday', { role: 'patient' }), null);
});
