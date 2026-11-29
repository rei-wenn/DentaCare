// Robi hybrid voice + text: the channel is validated, voice replies are
// written to be heard (role-aware prompt + speakable `speech`), the channel is
// stored with each message, and voice never widens what a role can do.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler, resetAgentRunsMemory } from '../../supabase/functions/robi/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { ASSISTANT_PERSONAS } from '../../supabase/functions/robi/roles.ts';
import { persistAssistantTurn } from '../../supabase/functions/robi/conversations.ts';
import {
  MAX_VOICE_TRANSCRIPT_CHARS,
  buildSpeech,
  resolveChannel,
  toSpeechText,
  voicePromptAddendum,
} from '../../supabase/functions/robi/voice.ts';
import {
  pickFriendlyVoice,
  splitForSpeech,
  toSpeakable,
} from '../../frontend/assets/js/components/robi-voice.js';

function chain(table, resolve, log) {
  const op = { table, filters: {}, payload: null, kind: 'select' };
  const builder = {
    select() { return builder; },
    eq(col, val) { op.filters[col] = val; return builder; },
    order() { return builder; },
    limit() { return builder; },
    insert(payload) { op.kind = 'insert'; op.payload = payload; log.push({ ...op }); return builder; },
    update(payload) { op.kind = 'update'; op.payload = payload; return builder; },
    single: async () => resolve(op),
    maybeSingle: async () => resolve(op),
    then: (ok, fail) => Promise.resolve(resolve(op)).then(ok, fail),
  };
  return builder;
}

function createClient({ user = null, role = 'patient', missingChannelColumn = false } = {}) {
  const writes = [];
  const resolve = (op) => {
    if (op.table === 'profiles') {
      return user
        ? { data: { id: user.id, role, username: 'user_x', full_name: 'User X', email: user.email }, error: null }
        : { data: null, error: { code: 'PGRST116' } };
    }
    if (op.table === 'assistant_conversations') {
      if (op.kind === 'insert') return { data: { id: '99999999-9999-4999-8999-999999999999' }, error: null };
      return { data: null, error: null };
    }
    if (op.table === 'assistant_messages' && op.kind === 'insert') {
      const tagged = Array.isArray(op.payload) && op.payload.some((row) => 'channel' in row);
      return missingChannelColumn && tagged
        ? { data: null, error: { code: 'PGRST204', message: "Could not find the 'channel' column" } }
        : { data: null, error: null };
    }
    if (op.table === 'services') {
      return { data: [{ id: 'svc-1', name: 'Teeth Cleaning', duration_minutes: 30 }], error: null };
    }
    if (op.kind === 'insert' && !Array.isArray(op.payload)) {
      return { data: { id: `${op.table}-row`, ...op.payload }, error: null };
    }
    return { data: [], error: null };
  };
  return {
    writes,
    auth: {
      async getUser() {
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'No user' } };
      },
    },
    async rpc() {
      return { data: [], error: null };
    },
    from: (table) => chain(table, resolve, writes),
  };
}

const PATIENT = { id: 'pat-1', email: 'pat@example.com' };
const ADMIN = { id: 'admin-1', email: 'admin@example.com' };

function post(pathname, body, headers = {}) {
  return new Request(`https://fn.local/robi${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function stubLlm(text = 'Quack! We open at **9:00 AM**.\n• Cleaning — ₱1,500') {
  const calls = [];
  const fn = async (args) => {
    calls.push(args);
    return { text, toolCalls: [], provider: 'gemini', model: args.model };
  };
  return { fn, calls };
}

test('robi voice: channel defaults to text, accepts voice, refuses anything else', async () => {
  assert.equal(resolveChannel({}), 'text');
  assert.equal(resolveChannel({ channel: 'text' }), 'text');
  assert.equal(resolveChannel({ channel: 'voice' }), 'voice');
  assert.throws(() => resolveChannel({ channel: 'telepathy' }), /channel must be/);

  resetRateLimitMemory();
  const res = await handler(post('', { message: 'hi', channel: 'phone' }), {
    userClient: createClient(),
    serviceClient: null,
  });
  assert.equal(res.status, 400);
});

test('robi voice: every role may use both channels, with a role-specific speaking style', () => {
  for (const persona of Object.values(ASSISTANT_PERSONAS)) {
    assert.deepEqual([...persona.channels], ['text', 'voice']);
  }
  assert.equal(ASSISTANT_PERSONAS.patient.voiceStyle, 'cheerful');
  assert.equal(ASSISTANT_PERSONAS.admin.voiceStyle, 'briefing');
  assert.equal(voicePromptAddendum('patient', 'text'), '');
  assert.match(voicePromptAddendum('guest', 'voice'), /Confirm on screen|tap Confirm/);
  assert.match(voicePromptAddendum('admin', 'voice'), /Shall I go ahead\?/);
  assert.match(voicePromptAddendum('admin', 'voice'), /never say a change is done before then/);
});

test('robi voice: replies become natural speech without markdown, bullets or symbols', () => {
  const spoken = toSpeechText(
    '**Clinic hours** (Asia/Manila): Mon–Sat: 9:00 AM – 5:00 PM.\n• Cleaning — ₱1,500\n• See https://example.com/x\n1. [Book](pages/appointment.html)'
  );
  assert.doesNotMatch(spoken, /[*•₱]|https?:|\]\(/);
  assert.match(spoken, /Monday to Saturday/);
  assert.match(spoken, /9:00 AM to 5:00 PM/);
  assert.match(spoken, /1500 pesos/);
  assert.match(spoken, /Manila time/);
  assert.match(spoken, /Book\./);

  const long = toSpeechText('This is a sentence that goes on. '.repeat(40));
  assert.ok(long.length < 700);
  assert.match(long, /The rest is on your screen\.$/);
});

test('robi voice: speech says what to do when something waits on the user', () => {
  // Staff answer out loud: a waiting plan ends with the question (asked once).
  assert.equal(
    buildSpeech({ reply: 'Two checks done.', run: { status: 'awaiting_approval' } }, 'admin'),
    'Two checks done. Shall I go ahead?'
  );
  assert.equal(
    buildSpeech({ reply: "I've prepared a restock of 10 gloves. Shall I go ahead?", run: { status: 'awaiting_approval' } }, 'admin'),
    "I've prepared a restock of 10 gloves. Shall I go ahead?"
  );
  assert.match(buildSpeech({ reply: 'Booking ready.', requiresConfirmation: true }, 'patient'), /tap Confirm/);
  assert.equal(buildSpeech({ reply: 'Hello!' }, 'guest'), 'Hello!');
});

test('robi voice: patient voice chat gets a spoken-style prompt, a speech copy and a voice-tagged history', async () => {
  resetRateLimitMemory();
  const client = createClient({ user: PATIENT });
  const llm = stubLlm();
  const res = await handler(
    post('', { message: 'When are you open?', channel: 'voice' }, { Authorization: 'Bearer patient-jwt' }),
    { userClient: client, serviceClient: null, llmCompletion: llm.fn }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.role, 'patient');
  assert.equal(body.channel, 'voice');
  assert.match(body.reply, /\*\*9:00 AM\*\*/, 'the chat still shows the full written reply');
  assert.equal(typeof body.speech, 'string');
  assert.doesNotMatch(body.speech, /[*•₱]/);
  assert.match(body.speech, /1500 pesos/);

  assert.match(llm.calls[0].systemPrompt, /Voice mode: the patient is speaking/);
  assert.doesNotMatch(llm.calls[0].systemPrompt, /shift briefing/);

  const messageInsert = client.writes.find((w) => w.table === 'assistant_messages');
  assert.ok(messageInsert, 'the turn is stored');
  assert.deepEqual(messageInsert.payload.map((r) => r.channel), ['voice', 'voice']);
});

test('robi voice: text chat is unchanged (no speech, no voice prompt, text-tagged)', async () => {
  resetRateLimitMemory();
  const client = createClient({ user: PATIENT });
  const llm = stubLlm('Hello there.');
  const res = await handler(post('', { message: 'What are your hours?' }, { Authorization: 'Bearer patient-jwt' }), {
    userClient: client,
    serviceClient: null,
    llmCompletion: llm.fn,
  });
  const body = await res.json();
  assert.equal(body.channel, 'text');
  assert.equal(body.speech, undefined);
  assert.doesNotMatch(llm.calls[0].systemPrompt, /Voice mode/);
  const messageInsert = client.writes.find((w) => w.table === 'assistant_messages');
  assert.deepEqual(messageInsert.payload.map((r) => r.channel), ['text', 'text']);
});

test('robi voice: spoken transcripts are capped shorter than typed messages', async () => {
  resetRateLimitMemory();
  const llm = stubLlm('Okay.');
  await handler(post('', { message: 'a'.repeat(900), channel: 'voice' }), {
    userClient: createClient(),
    serviceClient: null,
    llmCompletion: llm.fn,
  });
  const sent = llm.calls[0].messages.at(-1).content;
  assert.equal(sent.length, MAX_VOICE_TRANSCRIPT_CHARS);
});

test('robi voice: staff voice plans wait for the admin’s yes, and ask for it', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const client = createClient({ user: ADMIN, role: 'admin' });
  const llm = stubLlm(null);
  const res = await handler(
    post(
      '',
      {
        message: 'Restock gloves by five',
        channel: 'voice',
        steps: [{ toolName: 'adjust_inventory', args: { itemId: 'item-1', delta: 5, action: 'stock_in' } }],
      },
      { Authorization: 'Bearer admin-jwt' }
    ),
    { userClient: client, serviceClient: null, llmCompletion: llm.fn }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.role, 'admin');
  assert.equal(body.channel, 'voice');
  assert.equal(body.run.status, 'awaiting_approval');
  assert.ok(body.run.steps.every((s) => s.status !== 'executed'), 'nothing is written until they say yes');
  assert.match(body.reply, /Nothing has been changed yet\. Shall I go ahead\?$/);
  assert.match(body.speech, /Shall I go ahead\?$/);
  assert.equal(body.speech.match(/Shall I go ahead/g).length, 1, 'asked once');
});

test('robi voice: voice does not change role checks', async () => {
  resetRateLimitMemory();
  const deps = { userClient: createClient({ user: PATIENT }), serviceClient: null };
  const auth = { Authorization: 'Bearer patient-jwt' };
  const asAdmin = await handler(post('', { message: 'hi', channel: 'voice', role: 'admin' }, auth), deps);
  assert.equal(asAdmin.status, 403);
  const plan = await handler(post('/plan', { message: 'stock', channel: 'voice' }, auth), deps);
  assert.equal(plan.status, 403);
});

test('robi voice: messages are still stored before the channel migration is applied', async () => {
  const client = createClient({ user: PATIENT, missingChannelColumn: true });
  const id = await persistAssistantTurn({
    db: client,
    conversationId: null,
    owner: { role: 'patient', userId: PATIENT.id, sessionTokenHash: null },
    userMessage: 'hello',
    assistantReply: 'hi',
    richCards: [],
    channel: 'voice',
  });
  assert.ok(id);
  const inserts = client.writes.filter((w) => w.table === 'assistant_messages');
  assert.equal(inserts.length, 2);
  assert.ok(inserts[1].payload.every((row) => !('channel' in row)));
});

test('robi voice (browser): speakable text, sentence chunks and a friendly voice pick', () => {
  assert.equal(toSpeakable('• Cleaning — ₱1,500\n• Braces'), 'Cleaning, 1500 pesos. Braces.');
  const chunks = splitForSpeech('One. Two! Three? '.repeat(30), 60);
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 60));

  const voices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
    { name: 'Google Deutsch', lang: 'de-DE' },
    { name: 'Microsoft Rosa Online (Natural) - English (Philippines)', lang: 'en-PH' },
    { name: 'Google US English', lang: 'en-US' },
  ];
  assert.match(pickFriendlyVoice(voices, 'en-PH').name, /David/, 'the male voice, not Rosa');
  assert.equal(pickFriendlyVoice([{ name: 'Google Deutsch', lang: 'de-DE' }]), null);
});

test('voice: a zero in a phone number or email is read as "zero", never the letter O', () => {
  const contact = 'Phone: 0910 879 1234. Email: dentacare.clinic01@gmail.com.';
  const expected =
    'Phone: zero nine one zero, eight seven nine, one two three four. Email: dentacare.clinic zero one@gmail.com.';
  assert.equal(toSpeakable(contact), expected);
  assert.equal(toSpeechText(contact), expected);
  assert.equal(
    toSpeakable('Call 0917-123-4567.'),
    'Call zero nine one seven, one two three, four five six seven.'
  );
  assert.equal(toSpeakable('You have 0 unpaid bills.'), 'You have zero unpaid bills.');
  // Decimals, minutes after the hour and codes: each zero is said as "zero" too.
  for (const [shown, said] of [
    ['Balance: ₱1,234.05 left.', 'Balance: 1234 point zero five pesos left.'],
    ['Collection rate is 87.05%.', 'Collection rate is 87 point zero five%.'],
    ['Rated 4.0 by patients.', 'Rated 4 point zero by patients.'],
    ['It is 0.5 mm.', 'It is zero point five mm.'],
    ['Your appointment is at 10:05 AM.', 'Your appointment is at 10 zero 5 AM.'],
    ['Go to Room B205.', 'Go to Room B two zero five.'],
    ['Php1,050 is due.', '1050 pesos is due.'],
  ]) {
    assert.equal(toSpeakable(shown), said, shown);
    assert.equal(toSpeechText(shown), said, shown);
  }
  // Amounts, times and dates keep reading as numbers.
  for (const same of [
    'Cleaning is 800 pesos.',
    'We open at 9:00 AM to 5:00 PM.',
    'On 2026-01-05 at 10:30 AM.',
    'Revenue grew 10.5% to 12000 pesos.',
    'Room 105 is free.',
  ]) {
    assert.equal(toSpeakable(same), same);
    assert.equal(toSpeechText(same), same);
  }
  // Already-spoken text (the server's `speech`) comes through the browser unchanged.
  const once = toSpeechText('Pay ₱1,234.05 by 10:05 AM. Email dentacare.clinic01@gmail.com.');
  assert.equal(toSpeakable(once), once);
});

test('voice: a decimal point or a dot inside an email never ends a sentence', () => {
  assert.deepEqual(splitForSpeech('Balance: 1234.05 pesos left. Anything else?', 1), [
    'Balance: 1234.05 pesos left.',
    'Anything else?',
  ]);
  assert.deepEqual(splitForSpeech('Revenue grew 10.5% this month.', 1), ['Revenue grew 10.5% this month.']);
  assert.deepEqual(splitForSpeech('Email us at clinic@gmail.com. Thanks!', 1), [
    'Email us at clinic@gmail.com.',
    'Thanks!',
  ]);
  assert.deepEqual(splitForSpeech('Wait... really? Yes!', 1), ['Wait...', 'really?', 'Yes!']);
});
