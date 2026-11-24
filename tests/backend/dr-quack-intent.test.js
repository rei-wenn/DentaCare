// Dr. Quack answering the question that was asked: services questions list
// services, a named dentist is the one checked, a missing date finds the next
// open day, an empty model turn is retried, and a dev server on a LAN address
// can reach the function at all (CORS blocked it, which made the browser fall
// back to one canned booking card for every message).
import test from 'node:test';
import assert from 'node:assert/strict';

import { isOriginAllowed, isPrivateDevOrigin } from '../../supabase/functions/_shared/cors.ts';
import { checkSlots } from '../../supabase/functions/dr-quack/patient/lookups.ts';
import { PATIENT_TOOL_SPECS } from '../../supabase/functions/dr-quack/patient/tools.ts';
import { buildPatientSystemPrompt } from '../../supabase/functions/dr-quack/patient/prompt.ts';
import { runAgentLoop } from '../../supabase/functions/dr-quack/agent.ts';

test('CORS: a dev server on a private-network address is allowed, the public internet is not', () => {
  for (const origin of ['http://192.168.56.1:8080', 'http://10.0.0.5:8090', 'http://172.20.1.9:8080', 'http://127.0.0.1:8080']) {
    assert.equal(isPrivateDevOrigin(origin), true, origin);
    assert.equal(isOriginAllowed(origin, ['https://dentacare.clinic']), true, origin);
  }
  for (const origin of [
    'http://192.168.56.1:3000',
    'https://192.168.56.1:8080',
    'http://8.8.8.8:8080',
    'http://172.32.0.1:8080',
    'http://192.168.1.1.evil.example:8080',
    'https://attacker.example',
  ]) {
    assert.equal(isOriginAllowed(origin, ['https://dentacare.clinic']), false, origin);
  }

  process.env.ALLOWED_ORIGINS_PRIVATE_DEV = 'false';
  try {
    assert.equal(isPrivateDevOrigin('http://192.168.56.1:8080'), false);
  } finally {
    delete process.env.ALLOWED_ORIGINS_PRIVATE_DEV;
  }
});

function clinicClient({ openOn }) {
  const calls = [];
  const tables = {
    services: [
      { id: 'svc-braces', name: 'Braces and Alignment', duration_minutes: 30, price: 500 },
      { id: 'svc-clean', name: 'Check-up and Cleaning', duration_minutes: 30, price: 800 },
    ],
    dentists: [
      { id: 'den-bianca', full_name: 'Dr. Bianca A. Montalbo', specialization: 'Orthodontist' },
      { id: 'den-rheywen', full_name: 'Dr. Rheywen M. De Guzman', specialization: 'General Dentist' },
    ],
  };
  return {
    calls,
    from(table) {
      const q = { select: () => q, eq: () => q, order: async () => ({ data: tables[table], error: null }) };
      return q;
    },
    async rpc(name, params) {
      calls.push(params);
      const open = openOn[params.p_dentist_id] === params.p_date;
      return {
        data: open ? [{ slot_start: `${params.p_date}T01:00:00Z`, slot_end: `${params.p_date}T01:30:00Z` }] : [],
        error: null,
      };
    },
  };
}

test('check_available_slots: a named dentist is the only one checked, and no date finds the next open day', async () => {
  const now = new Date('2026-11-24T02:00:00Z'); // Tue, Nov 24 in Manila
  const client = clinicClient({ openOn: { 'den-rheywen': '2026-11-27', 'den-bianca': '2026-11-24' } });
  const result = await checkSlots(client, { service: 'cleaning', dentist: 'dr de guzman' }, now);

  assert.equal(result.ok, true);
  assert.equal(result.date, '2026-11-27', 'skips ahead to the first day De Guzman is open');
  assert.deepEqual([...new Set(client.calls.map((c) => c.p_dentist_id))], ['den-rheywen'], 'Montalbo is never checked');
  assert.equal(result.slots[0].dentistName, 'Dr. Rheywen M. De Guzman');
  assert.equal(result.searchedFrom, '2026-11-24');
});

test('check_available_slots: an explicit date is checked as given, and only the treatment is required', async () => {
  const spec = PATIENT_TOOL_SPECS.find((t) => t.name === 'check_available_slots');
  assert.deepEqual(spec.parameters.required, ['service']);

  const client = clinicClient({ openOn: {} });
  const result = await checkSlots(client, { service: 'braces', date: '2026-11-26' }, new Date('2026-11-24T02:00:00Z'));
  assert.equal(result.date, '2026-11-26');
  assert.equal(result.slots.length, 0);
  assert.equal(result.note, undefined, 'no "next open day" note when a date was asked for');
  assert.equal((await checkSlots(client, { service: 'braces', date: 'next tuesday' })).ok, false);
});

test('patient prompt: services questions list services; booking keeps the named dentist', () => {
  const prompt = buildPatientSystemPrompt({ role: 'guest', now: new Date('2026-11-24T02:00:00Z') });
  assert.match(prompt, /call list_services and answer with the list\. Do not check open times for this/);
  assert.match(prompt, /"Available" in "available services" does not mean booking/);
  assert.match(prompt, /pass that name as the dentist to check_available_slots\. Never swap in a different dentist/);
  assert.match(prompt, /always finish with a reply in your own words/);
  assert.match(prompt, /Never ask for their name, email or phone to book/);
});

test('agent loop: an empty model turn is asked once more instead of ending in a canned summary', async () => {
  const replies = [
    { text: null, toolCalls: [{ name: 'list_services', args: {} }], provider: 'gemini', model: 'm' },
    { text: null, toolCalls: [], provider: 'gemini', model: 'm' },
    { text: 'We offer cleanings, braces and more.', toolCalls: [], provider: 'gemini', model: 'm' },
  ];
  let calls = 0;
  const result = await runAgentLoop({
    complete: async () => replies[calls++],
    model: 'm',
    systemPrompt: 's',
    messages: [{ role: 'user', content: 'what are the available services' }],
    tools: [],
    executeTool: async () => ({ result: { services: [] } }),
  });
  assert.equal(calls, 3);
  assert.equal(result.text, 'We offer cleanings, braces and more.');

  // Only once: two empty turns in a row give up as before.
  let n = 0;
  const empty = await runAgentLoop({
    complete: async () => (n++, { text: null, toolCalls: [], provider: 'gemini', model: 'm' }),
    model: 'm',
    systemPrompt: 's',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [],
    executeTool: async () => ({ result: {} }),
  });
  assert.equal(n, 2);
  assert.equal(empty.text, null);
});
