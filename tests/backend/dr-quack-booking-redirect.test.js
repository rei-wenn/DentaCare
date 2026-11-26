// Dr. Quack sends people to the booking page (with their dentist picked)
// instead of booking inside the chat, and politely declines anything that
// isn't the clinic's front desk.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { bookingPageLink } from '../../supabase/functions/dr-quack/patient/lookups.ts';
import { buildPatientSystemPrompt } from '../../supabase/functions/dr-quack/patient/prompt.ts';
import { OUT_OF_SCOPE_REPLY } from '../../supabase/functions/dr-quack/patient/handler.ts';

const TABLES = {
  services: [
    { id: 'svc-clean', name: 'Check-up and Cleaning', duration_minutes: 30, price: 800 },
    { id: 'svc-braces', name: 'Braces and Alignment', duration_minutes: 30, price: 500 },
  ],
  dentists: [
    { id: 'den-bianca', full_name: 'Dr. Bianca A. Montalbo', specialization: 'Orthodontist' },
    { id: 'den-rheywen', full_name: 'Dr. Rheywen M. De Guzman', specialization: 'General Dentist' },
  ],
};

function clinicClient() {
  return {
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    from(table) {
      const q = {
        select: () => q,
        eq: () => q,
        order: async () => ({ data: TABLES[table] ?? [], error: null }),
        single: async () => ({ data: null, error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

test('open_booking_page: a named dentist becomes a link to the booking page with them picked', async () => {
  const link = await bookingPageLink(clinicClient(), { dentist: 'Dr. De Guzman', service: 'cleaning' });
  assert.equal(link.ok, true);
  assert.equal(link.url, 'pages/appointment.html?dentist=den-rheywen&service=svc-clean');
  assert.equal(link.dentist.full_name, 'Dr. Rheywen M. De Guzman');

  const none = await bookingPageLink(clinicClient(), {});
  assert.equal(none.url, 'pages/appointment.html');

  const unknown = await bookingPageLink(clinicClient(), { dentist: 'Dr. Strange' });
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.availableDentists, ['Dr. Bianca A. Montalbo', 'Dr. Rheywen M. De Guzman']);
});

const chat = (message, llmCompletion) =>
  handler(
    new Request('https://fn.local/dr-quack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    }),
    { userClient: clinicClient(), serviceClient: null, llmCompletion, confirmationSecret: 'test-secret' }
  );

test('chat: "book with Dr. De Guzman" answers with a button to her booking page, not times', async () => {
  resetRateLimitMemory();
  let offered = null;
  let round = 0;
  const llmCompletion = async ({ tools }) => {
    offered ??= tools.map((t) => t.name);
    return round++ === 0
      ? { text: null, toolCalls: [{ name: 'open_booking_page', args: { dentist: 'Dr. De Guzman' } }], provider: 'gemini', model: 'm' }
      : { text: "I'm taking you to Dr. De Guzman's booking page now.", toolCalls: [], provider: 'gemini', model: 'm' };
  };
  const res = await chat('I want to book with Dr. De Guzman', llmCompletion);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(offered.includes('open_booking_page'));
  assert.ok(!offered.includes('book_appointment'), 'the model is never offered in-chat booking');
  assert.deepEqual(body.richCards, [
    { type: 'cta', label: 'Book with Dr. Rheywen M. De Guzman', href: 'pages/appointment.html?dentist=den-rheywen' },
  ]);
  assert.ok(!body.requiresConfirmation);
});

test('chat: without the model, booking and out-of-scope requests still behave', async () => {
  resetRateLimitMemory();
  const silent = async () => ({ text: null, toolCalls: [], provider: 'gemini', model: 'm' });

  const booking = await (await chat('Can I book with Dr. Montalbo?', silent)).json();
  assert.equal(booking.richCards[0].href, 'pages/appointment.html?dentist=den-bianca');
  assert.match(booking.reply, /taking you to the booking page/);

  for (const ask of ['Can you write me some Python code?', 'Should I buy bitcoin?', 'Can you prescribe antibiotics?']) {
    const body = await (await chat(ask, silent)).json();
    assert.equal(body.reply, OUT_OF_SCOPE_REPLY, ask);
  }
});

test('patient prompt: strict out-of-scope rule and booking redirect', () => {
  const prompt = buildPatientSystemPrompt({ role: 'patient', now: new Date('2026-11-24T02:00:00Z') });
  assert.match(prompt, /You are ONLY a front desk assistant for DentaCare/);
  assert.match(prompt, /politely decline: start with "Sorry, I can't…", state that it is outside your responsibilities and not part of your job/);
  assert.match(prompt, /tell the user you are taking them to the booking page\. Do not try to book it for them/);
});

test('dentist names: misspelled or misheard names still find the dentist', async () => {
  const { findDentistsByName, dentistNameInQuestion, unknownDentistReply } = await import(
    '../../supabase/functions/dr-quack/patient/lookups.ts'
  );
  const team = [
    { id: 'den-bianca', full_name: 'Dr. Bianca A. Montalbo' },
    { id: 'den-jade', full_name: 'Dr. Jade Jagger Casalme' },
    { id: 'den-rheywen', full_name: 'Dr. Rheywen M. De Guzman' },
  ];
  const find = (q) => findDentistsByName(team, q).map((d) => d.id);
  assert.deepEqual(find('kasal me'), ['den-jade']);
  assert.deepEqual(find('Montalvo tomorrow'), ['den-bianca']);
  assert.deepEqual(find('deguzman'), ['den-rheywen']);
  assert.deepEqual(find('Strange'), []);

  assert.equal(dentistNameInQuestion('do you know who dr kasal me'), 'kasal me');
  assert.equal(dentistNameInQuestion('Is Dr. Quack a real dentist?'), null);
  assert.equal(dentistNameInQuestion('which doctor is best for braces?'), null);
  assert.equal(
    unknownDentistReply(['Dr. A', 'Dr. B', 'Dr. C']),
    "I couldn't find a dentist by that name. Our current dentists are Dr. A, Dr. B and Dr. C."
  );
});

test('chat without the model: a named dentist is found, an unknown one gets the team list', async () => {
  resetRateLimitMemory();
  const silent = async () => ({ text: null, toolCalls: [], provider: 'gemini', model: 'm' });
  const known = await (await chat('do you know who dr de guzmann', silent)).json();
  assert.match(known.reply, /Dr\. Rheywen M\. De Guzman is one of our dentists \(General Dentist\)/);
  const unknown = await (await chat('do you know who dr strange is', silent)).json();
  assert.equal(
    unknown.reply,
    "I couldn't find a dentist by that name. Our current dentists are Dr. Bianca A. Montalbo and Dr. Rheywen M. De Guzman."
  );
});
