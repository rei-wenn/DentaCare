// Dr. Quack says a greeting back the way it was given ("Hello, good evening!"),
// also when a question follows, and answers "who is the available dentist
// today?" with the dentists in that day instead of the fee list.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  splitGreeting,
  tryInstantPatientReply,
  tryInstantStaffReply,
} from '../frontend/assets/js/components/dr-quack-instant.js';

const shifts = (days, start, end) => days.map((day_of_week) => ({ day_of_week, start_time: start, end_time: end }));
const CLINIC = {
  services: [
    { id: 'svc-braces', name: 'Braces and Alignment', price: 500, duration_minutes: 30 },
    { id: 'svc-clean', name: 'Check-up and Cleaning', price: 800, duration_minutes: 30 },
  ],
  dentists: [
    { id: 'd-bianca', full_name: 'Bianca M. De Guzman', specialization: 'Orthodontics', schedules: shifts([1, 2, 3, 4, 5], '09:00:00', '17:00:00') },
    { id: 'd-carlo', full_name: 'Carlo Montalbo', specialization: 'General Dentistry', schedules: shifts([4, 6], '13:00:00', '20:00:00') },
  ],
  clinicInfo: null,
};
// Thursday 26 November 2026 in Manila (UTC+8).
const THU_10AM = new Date('2026-11-26T02:00:00Z');
const THU_7PM = new Date('2026-11-26T11:00:00Z');
const THU_9PM = new Date('2026-11-26T13:00:00Z');
const ask = (message, now = THU_10AM, extra = {}) =>
  tryInstantPatientReply(message, CLINIC, { role: 'patient', now, ...extra });

test('greetings are split off the question and said back as given', () => {
  assert.deepEqual(splitGreeting('Hello good evening'), { greeting: 'Hello, good evening', rest: '' });
  assert.deepEqual(splitGreeting('good evening po'), { greeting: 'Good evening', rest: '' });
  assert.deepEqual(splitGreeting('Hello there, Dr. Quack!'), { greeting: 'Hello', rest: '' });
  assert.deepEqual(splitGreeting('Hey, good morning po! What time do you open?'), {
    greeting: 'Hey, good morning',
    rest: 'What time do you open?',
  });
  assert.deepEqual(splitGreeting('highlights of the clinic'), { greeting: null, rest: 'highlights of the clinic' });
});

test('a greeting gets the same greeting back, even before clinic data loads', () => {
  assert.match(ask('Hello good evening').reply, /^Hello, good evening! I'm Dr\. Quack/);
  assert.match(ask('Good evening po').reply, /^Good evening! I'm Dr\. Quack/);
  assert.match(tryInstantPatientReply('Hello good evening', null, { role: 'guest' }).reply, /^Hello, good evening!/);
  const history = [{ role: 'assistant', content: 'We open at 9.' }];
  assert.equal(ask('good morning', THU_10AM, { history }).reply, 'Good morning! What can I help you with?');
  assert.match(ask('Hi, how are you?').reply, /^Hi! I'm doing great/);
  assert.match(tryInstantStaffReply('Hello good evening', { loadedAt: 1, appts: [] }).text, /^Hello, good evening!/);
});

test('a greeting with a question gets the greeting, then the answer', () => {
  const reply = ask('Hello good evening, who is the available dentist today?', THU_7PM);
  assert.match(reply.reply, /^Hello, good evening! Today \(Thursday\)/);
  assert.match(reply.reply, /Carlo Montalbo/);
});

test('"who is the available dentist today" lists the dentists in, never the fee list', () => {
  const question = 'Who is the available dentist today to do my treatment';

  const morning = ask(question, THU_10AM);
  assert.match(morning.reply, /^Today \(Thursday\), these dentists are in:/);
  assert.match(morning.reply, /Bianca M\. De Guzman\*\* — Orthodontics, 9:00 AM–5:00 PM/);
  assert.match(morning.reply, /Carlo Montalbo\*\* — General Dentistry, 1:00 PM–8:00 PM/);
  assert.doesNotMatch(morning.reply, /pesos|starting fees/);
  assert.deepEqual(
    morning.richCards.map((c) => c.href),
    ['pages/appointment.html?dentist=d-bianca', 'pages/appointment.html?dentist=d-carlo']
  );

  // Dentists whose hours are over for the day are left out.
  const evening = ask(question, THU_7PM);
  assert.match(evening.reply, /this dentist is in:\n• \*\*Dr\. Carlo Montalbo/);
  assert.doesNotMatch(evening.reply, /De Guzman/);

  const night = ask(question, THU_9PM);
  assert.match(night.reply, /^Our dentists have finished for today \(Thursday\)\. The next dentists in are tomorrow \(Friday\):/);
  assert.match(night.reply, /De Guzman/);
});

test('roster questions by day, by dentist and by treatment', () => {
  const tomorrow = ask('Which dentist is available tomorrow for braces?');
  assert.match(tomorrow.reply, /^Tomorrow \(Friday\), this dentist is in:/);
  assert.match(tomorrow.reply, /open times for Braces and Alignment/);
  assert.equal(tomorrow.richCards[0].href, 'pages/appointment.html?dentist=d-bianca&service=svc-braces');

  assert.match(ask('Any doctor available on Sunday?').reply, /^No dentists are in on Sunday\. The next dentists in are on Monday:/);
  assert.match(ask('Is Dr. Montalbo available today?').reply, /^Yes, Dr\. Carlo Montalbo is in today \(Thursday\), 1:00 PM–8:00 PM/);
  assert.match(
    ask('Is Dr. De Guzman in on Saturday?').reply,
    /^Dr\. Bianca M\. De Guzman isn't in on Saturday\. They're next in on Monday, 9:00 AM–5:00 PM\./
  );

  // "Is Dr. X free on Friday?" asks for open times: the server's live slot check answers it.
  assert.equal(ask('Is Dr. Montalbo free on Friday?'), null);
  // Without weekly hours there is nothing to answer from here.
  const noHours = { ...CLINIC, dentists: CLINIC.dentists.map((d) => ({ ...d, schedules: [] })) };
  assert.doesNotMatch(
    tryInstantPatientReply('Which dentist is available today?', noHours, { role: 'guest', now: THU_10AM })?.reply ?? '',
    /pesos/
  );
});

test('"who" questions about a treatment get the team, while service questions keep the fee list', () => {
  const who = ask('Who is the dentist for my treatment?');
  assert.match(who.reply, /^Meet our dental team:/);
  assert.doesNotMatch(who.reply, /pesos/);

  assert.match(ask('What services do you offer?').reply, /^Here are our dental treatments and starting fees:/);
  assert.match(ask('What treatments do your dentists offer?').reply, /starting fees/);
});
