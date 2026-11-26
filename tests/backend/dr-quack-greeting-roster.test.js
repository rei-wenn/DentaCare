// Server side: greetings come back as given, and "who is the available
// dentist today?" gets the dentists in that day (offline replies and prompt).
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler, resetAgentRunsMemory } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { splitGreeting, withGreeting } from '../../supabase/functions/dr-quack/greetings.ts';
import { rosterReply } from '../../supabase/functions/dr-quack/patient/roster.ts';
import { buildPatientSystemPrompt } from '../../supabase/functions/dr-quack/patient/prompt.ts';

const shifts = (days, start, end) => days.map((day_of_week) => ({ day_of_week, start_time: start, end_time: end, is_active: true }));
const DENTISTS = [
  { id: 'd-bianca', full_name: 'Dr. Bianca De Guzman', specialization: 'Orthodontics', bio: null, schedules: shifts([1, 2, 3, 4, 5], '09:00:00', '17:00:00') },
  { id: 'd-carlo', full_name: 'Dr. Carlo Montalbo', specialization: 'General Dentistry', bio: null, schedules: shifts([4, 6], '13:00:00', '20:00:00') },
];
// Thursday 26 November 2026 in Manila (UTC+8).
const THU_10AM = new Date('2026-11-26T02:00:00Z');
const THU_9PM = new Date('2026-11-26T13:00:00Z');

test('server greeting helpers match the browser ones', () => {
  assert.deepEqual(splitGreeting('Hello good evening'), { greeting: 'Hello, good evening', rest: '' });
  assert.deepEqual(splitGreeting('good evening po, who is in today?'), { greeting: 'Good evening', rest: 'who is in today?' });
  assert.equal(withGreeting('Sure! Tap below.', 'Good evening'), 'Good evening! Tap below.');
});

test('rosterReply lists who is in, leaves out finished shifts and names the next day', () => {
  const q = 'who is the available dentist today to do my treatment';
  const morning = rosterReply(q, DENTISTS, THU_10AM);
  assert.match(morning.reply, /^Today \(Thursday\), these dentists are in:/);
  assert.match(morning.reply, /Dr\. Carlo Montalbo — General Dentistry, 1:00 PM–8:00 PM/);
  assert.equal(morning.richCards[0].href, 'pages/appointment.html?dentist=d-bianca');

  const night = rosterReply(q, DENTISTS, THU_9PM);
  assert.match(night.reply, /^Our dentists have finished for today \(Thursday\)\. The next dentists in are tomorrow \(Friday\):/);

  assert.match(rosterReply('is dr montalbo available today?', DENTISTS, THU_10AM).reply, /^Yes, Dr\. Carlo Montalbo is in today/);
  assert.equal(rosterReply('is dr montalbo free on friday?', DENTISTS, THU_10AM), null, 'open times go to the slot check');
  assert.equal(rosterReply('what services do you offer?', DENTISTS, THU_10AM), null);
});

function clinicClient() {
  // Shifts every day, all day, so "today" always has both dentists in.
  const allDay = DENTISTS.map((d) => ({ ...d, schedules: shifts([0, 1, 2, 3, 4, 5, 6], '00:00:00', '23:59:00') }));
  const rows = {
    dentists: allDay.map(({ schedules, ...d }) => d),
    dentist_schedules: allDay.flatMap((d) => d.schedules.map((s) => ({ ...s, dentist_id: d.id }))),
    services: [{ id: 'svc-braces', name: 'Braces and Alignment', price: 500, duration_minutes: 30, is_active: true }],
    clinic_info: { name: 'DentaCare', clinic_hours: [{ days: 'Mon–Sat', hours: '9:00 AM–5:00 PM' }] },
  };
  const chain = (table) => {
    const resolve = () => ({ data: table === 'clinic_info' ? rows.clinic_info : rows[table] ?? [], error: null });
    const b = {
      select: () => b,
      eq: () => b,
      gte: () => b,
      lte: () => b,
      in: () => b,
      order: () => b,
      limit: () => b,
      single: async () => resolve(),
      maybeSingle: async () => resolve(),
      then: (ok, fail) => Promise.resolve(resolve()).then(ok, fail),
    };
    return b;
  };
  return {
    auth: { getUser: async () => ({ data: { user: null }, error: { message: 'No user' } }) },
    rpc: async () => ({ data: [], error: null }),
    from: chain,
  };
}

async function askOffline(message) {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const silent = async () => ({ text: null, toolCalls: [], provider: 'gemini', model: 'm' });
  const res = await handler(
    new Request('https://fn.local/dr-quack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    }),
    { userClient: clinicClient(), serviceClient: null, llmCompletion: silent, confirmationSecret: 'test-secret' }
  );
  assert.equal(res.status, 200, message);
  return (await res.json()).reply;
}

test('offline replies: the screenshot question gets dentists, and greetings come back first', async () => {
  const reply = await askOffline('Who is the available dentist today to do my treatment');
  assert.match(reply, /these dentists are in:/);
  assert.match(reply, /Dr\. Bianca De Guzman/);
  assert.doesNotMatch(reply, /pesos/);

  assert.match(await askOffline('Hello good evening'), /^Hello, good evening! I'm Dr\. Quack/);
  assert.match(await askOffline('Hello good evening, who is in today?'), /^Hello, good evening! Today \(/);
  assert.match(await askOffline('Good evening po, how much are braces?'), /^Good evening! /);
});

test('the patient prompt tells the model to greet back and how to answer who is in', () => {
  const prompt = buildPatientSystemPrompt({ role: 'guest' });
  assert.match(prompt, /open your reply by saying it back the way they said it/);
  assert.match(prompt, /Which dentist is available today\?/);
  assert.match(prompt, /Never answer this with the services or fee list/);
});
