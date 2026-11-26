// Response-time and Gemini Interactions streaming tests for Dr. Quack:
// - Model-aware thinking_level (`minimal` on gemini-3.5-flash-lite, `low` on gemini-4-*)
// - Real-time SSE `step.delta` streaming (`onDelta`) and live `event: status` / `event: delta` SSE frames
// - Hedged backup racing (`gemini-4-hydrogen` <-> `gemini-3.5-flash-lite`)
// - Parallel tool execution & post-response conversation persistence
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import {
  geminiThinkingConfig,
  quotaPauseMs,
  resetLlmQuotaMemory,
  runLlmCompletion,
} from '../../supabase/functions/_shared/llm.ts';
import { runAgentLoop } from '../../supabase/functions/dr-quack/agent.ts';
import { persistAssistantTurn } from '../../supabase/functions/dr-quack/conversations.ts';

const ok = { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hi!' }] }] };
const reply = (status, body) => new Response(JSON.stringify(body), { status });
const modelOf = (init) => JSON.parse(init.body).model;
const ask = (fetchImpl, extra = {}) =>
  runLlmCompletion({
    model: 'gemini-3.5-flash-lite',
    systemPrompt: 's',
    messages: [{ role: 'user', content: 'hi' }],
    apiKey: 'k',
    fetchImpl,
    retryDelayMs: 1,
    ...extra,
  });

test('llm: Gemini Interactions API uses minimal thinking on Flash-Lite and maps Gemini 4 minimal -> low without a 400 retry', async () => {
  resetLlmQuotaMemory();
  assert.deepEqual(geminiThinkingConfig('gemini-3.5-flash-lite', 'minimal'), { thinking_level: 'minimal' });
  assert.deepEqual(geminiThinkingConfig('gemini-4-hydrogen', 'minimal'), { thinking_level: 'low' });
  assert.deepEqual(geminiThinkingConfig('gemini-4-hydrogen', 'xhigh'), { thinking_level: 'xhigh' });
  assert.deepEqual(geminiThinkingConfig('gemini-4-carbon', 'xhigh'), { thinking_level: 'high' });
  assert.equal(geminiThinkingConfig('gemini-4-hydrogen', 'default'), undefined);

  let body = null;
  await ask(async (_url, init) => ((body = JSON.parse(init.body)), reply(200, ok)));
  assert.deepEqual(body.generation_config, { thinking_level: 'minimal' });
});

test('llm: a model that rejects a thinking level steps down (minimal, low, none) and remembers it', async () => {
  resetLlmQuotaMemory();
  const bodies = [];
  const strictModel = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return body.generation_config?.thinking_level
      ? reply(400, { error: { message: 'Thinking level is not supported for this model.' } })
      : reply(200, ok);
  };
  const res = await ask(strictModel, { hedgeAfterMs: 0 });
  assert.equal(res.text, 'Hi!');
  assert.deepEqual(
    bodies.map((b) => b.generation_config),
    [{ thinking_level: 'minimal' }, { thinking_level: 'low' }, undefined]
  );

  bodies.length = 0;
  await ask(strictModel, { hedgeAfterMs: 0 });
  assert.equal(bodies.length, 1, 'the next message goes straight to the setting that works');

  bodies.length = 0;
  resetLlmQuotaMemory();
  await ask(
    async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      return body.generation_config?.thinking_level === 'minimal'
        ? reply(400, { error: { message: 'thinking_level minimal is not supported' } })
        : reply(200, ok);
    },
    { hedgeAfterMs: 0 }
  );
  assert.deepEqual(bodies.at(-1).generation_config, { thinking_level: 'low' }, 'low is kept when only minimal is refused');
});

test('llm: a stalled main model gets a backup raced against it, and the first answer wins', async () => {
  resetLlmQuotaMemory();
  const asked = [];
  let mainAborted = false;
  const started = Date.now();
  const res = await ask(
    async (_url, init) => {
      const m = modelOf(init);
      asked.push(m);
      if (m === 'gemini-4-hydrogen') {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            mainAborted = true;
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        });
      }
      return reply(200, { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'From the backup.' }] }] });
    },
    { model: 'gemini-4-hydrogen', hedgeAfterMs: 20, timeoutMs: 10_000 }
  );
  assert.equal(res.text, 'From the backup.');
  assert.equal(res.model, 'gemini-3.5-flash-lite');
  assert.equal(asked.length, 2);
  assert.ok(Date.now() - started < 1000, 'did not wait for the main model to time out');
  assert.equal(mainAborted, true, 'the slow request is cancelled');
});

test('llm: a streaming main model that is only thinking still gets the backup (it has not started answering)', async () => {
  resetLlmQuotaMemory();
  const sse = (events, { hang = false } = {}) => {
    const enc = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(controller) {
          for (const e of events) controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
          if (!hang) controller.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );
  };
  const asked = [];
  const deltas = [];
  const started = Date.now();
  const res = await ask(
    async (_url, init) => {
      const m = modelOf(init);
      asked.push(m);
      if (m === 'gemini-4-hydrogen') {
        // Housekeeping and a thought arrive at once, then nothing: still thinking.
        const res = sse(
          [
            { event_type: 'interaction.start' },
            { event_type: 'step.start', index: 0, step: { type: 'thought' } },
            { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', summary: 'Hmm' } },
          ],
          { hang: true }
        );
        init.signal.addEventListener('abort', () => res.body.cancel().catch(() => {}));
        return res;
      }
      return sse([
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'From the backup.' } },
        { event_type: 'step.stop', index: 0 },
      ]);
    },
    { model: 'gemini-4-hydrogen', hedgeAfterMs: 20, timeoutMs: 10_000, onDelta: (c) => deltas.push(c) }
  );
  assert.equal(res.text, 'From the backup.');
  assert.equal(res.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(asked, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.deepEqual(deltas, ['From the backup.'], 'only the winner streams to the user');
  assert.ok(Date.now() - started < 1000, 'did not wait for the thinking model');
});

test('llm: a main model that answers before the hedge delay never touches the backup', async () => {
  resetLlmQuotaMemory();
  const asked = [];
  await ask(async (_url, init) => (asked.push(modelOf(init)), reply(200, ok)), {
    model: 'gemini-4-hydrogen',
    hedgeAfterMs: 50,
  });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(asked.length, 1);
});

test('llm: if the main model and the hedged backup both fail, the usual retries still run', async () => {
  resetLlmQuotaMemory();
  const asked = [];
  let mainCalls = 0;
  const res = await ask(
    async (_url, init) => {
      const m = modelOf(init);
      asked.push(m);
      if (m === 'gemini-4-hydrogen') {
        if (mainCalls++ === 0) {
          await new Promise((r) => setTimeout(r, 40));
          return reply(503, { error: { message: 'overloaded' } });
        }
        return reply(200, ok);
      }
      return reply(503, { error: { message: 'overloaded' } });
    },
    { model: 'gemini-4-hydrogen', hedgeAfterMs: 10 }
  );
  assert.equal(res.text, 'Hi!');
  assert.deepEqual(asked, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
});

test('llm: retries and backups stop at the overall time budget', async () => {
  let calls = 0;
  const started = Date.now();
  await assert.rejects(
    ask(
      async (_url, init) =>
        new Promise((_resolve, reject) => {
          calls++;
          init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
      { totalBudgetMs: 150, timeoutMs: 10_000 }
    )
  );
  assert.ok(Date.now() - started < 2000, 'gave up near the budget, not after every attempt timed out');
  assert.equal(calls, 1, 'no further attempts once the budget is spent');
});

test('llm & edge stream: Gemini Interactions SSE step.delta tokens and tool statuses stream live to the client', async () => {
  resetLlmQuotaMemory();
  resetRateLimitMemory();

  const sseBody = [
    'event: step.start\ndata: {"index":0,"step":{"type":"thought"},"event_type":"step.start"}\n\n',
    'event: step.delta\ndata: {"index":0,"delta":{"type":"thought_signature","signature":"sig_1"},"event_type":"step.delta"}\n\n',
    'event: step.stop\ndata: {"index":0,"event_type":"step.stop"}\n\n',
    'event: step.start\ndata: {"index":1,"step":{"type":"model_output"},"event_type":"step.start"}\n\n',
    'event: step.delta\ndata: {"index":1,"delta":{"type":"text","text":"We open at "},"event_type":"step.delta"}\n\n',
    'event: step.delta\ndata: {"index":1,"delta":{"type":"text","text":"9:00 AM."},"event_type":"step.delta"}\n\n',
    'event: step.stop\ndata: {"index":1,"event_type":"step.stop"}\n\n',
    'event: done\ndata: [DONE]\n\n',
  ];

  const seenDeltas = [];
  const res = await ask(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const enc = new TextEncoder();
            for (const chunk of sseBody) controller.enqueue(enc.encode(chunk));
            controller.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      ),
    {
      hedgeAfterMs: 0,
      onDelta: (chunk) => seenDeltas.push(chunk),
    }
  );
  assert.deepEqual(seenDeltas, ['We open at ', '9:00 AM.']);
  assert.equal(res.text, 'We open at 9:00 AM.');
  assert.equal(res.providerParts[0].signature, 'sig_1');

  // Also verify end-to-end SSE frames from POST /dr-quack (`status`, `delta`, `message`, `done`)
  let round = 0;
  const llmCompletion = async ({ onDelta }) => {
    if (round++ === 0) {
      return {
        text: null,
        toolCalls: [{ name: 'get_my_bills', args: {} }],
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
      };
    }
    onDelta?.('Your balance is ');
    onDelta?.('0 pesos.');
    return { text: 'Your balance is 0 pesos.', toolCalls: [], provider: 'gemini', model: 'gemini-3.5-flash-lite' };
  };

  const edgeRes = await handler(
    new Request('https://fn.local/dr-quack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer patient-jwt' },
      body: JSON.stringify({ message: 'Do I owe anything?', stream: true }),
    }),
    { userClient: patientClientWithBills(), serviceClient: null, llmCompletion }
  );
  assert.equal(edgeRes.status, 200);
  const rawSse = await edgeRes.text();
  assert.match(rawSse, /event: status\ndata: \{"label":"Checking your bills…"\}/);
  assert.match(rawSse, /event: delta\ndata: \{"text":"Your balance is "\}/);
  assert.match(rawSse, /event: message\ndata: \{.*"reply":"Your balance is 0 pesos\."/);
  assert.match(rawSse, /event: done/);
});

test('agent loop: parallel tools overlap but results keep call order', async () => {
  let round = 0;
  let inFlight = 0;
  let peak = 0;
  const result = await runAgentLoop({
    complete: async () =>
      round++ === 0
        ? { text: null, toolCalls: [{ name: 'slow', args: {} }, { name: 'fast', args: {} }], provider: 'gemini', model: 'm' }
        : { text: 'done', toolCalls: [], provider: 'gemini', model: 'm' },
    model: 'm',
    systemPrompt: 's',
    messages: [{ role: 'user', content: 'go' }],
    tools: [],
    parallelTools: true,
    executeTool: async (call) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, call.name === 'slow' ? 30 : 1));
      inFlight--;
      return { result: { from: call.name } };
    },
  });
  assert.equal(peak, 2);
  assert.deepEqual(result.toolRuns.map((r) => r.result.from), ['slow', 'fast']);
  assert.equal(result.text, 'done');
});

function patientClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'pat-1', email: 'pat@example.com' } }, error: null }) },
    from(table) {
      if (table === 'profiles') {
        const q = {
          select: () => q,
          eq: () => q,
          single: async () => ({
            data: { id: 'pat-1', role: 'patient', username: 'maria', full_name: 'Maria Santos', email: 'pat@example.com' },
            error: null,
          }),
        };
        return q;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function patientClientWithBills() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'pat-1', email: 'pat@example.com' } }, error: null }) },
    from(table) {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        limit: async () => ({ data: [], error: null }),
        single: async () =>
          table === 'profiles'
            ? {
                data: { id: 'pat-1', role: 'patient', username: 'maria', full_name: 'Maria Santos', email: 'pat@example.com' },
                error: null,
              }
            : { data: null, error: null },
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
  };
}

test('patient mode: two changes in one round still leave only one waiting for Confirm', async () => {
  resetRateLimitMemory();
  const inquiry = (message) => ({ name: 'submit_clinic_inquiry', args: { message } });
  let round = 0;
  let secondRoundTools = null;
  const llmCompletion = async ({ messages }) => {
    if (round++ === 0) {
      return {
        text: null,
        toolCalls: [inquiry('Please call me about braces.'), inquiry('Also, do you take HMO cards?')],
        provider: 'gemini',
        model: 'm',
      };
    }
    secondRoundTools = messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
    return { text: 'Please tap Confirm to send it.', toolCalls: [], provider: 'gemini', model: 'm' };
  };

  const res = await handler(
    new Request('https://fn.local/dr-quack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer patient-jwt' },
      body: JSON.stringify({ message: 'Send the clinic two questions for me.' }),
    }),
    { userClient: patientClient(), serviceClient: null, llmCompletion, confirmationSecret: 'test-secret' }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.requiresConfirmation, true);
  assert.equal(secondRoundTools.filter((r) => r.status === 'awaiting_patient_confirmation').length, 1);
  assert.equal(secondRoundTools.filter((r) => r.ok === false).length, 1);
});

function recordingDb() {
  const writes = [];
  return {
    writes,
    from(table) {
      return {
        insert(payload) {
          writes.push({ table, payload });
          const done = Promise.resolve({ error: null });
          return Object.assign(done, {
            select: () => ({ single: async () => ({ data: { id: payload.id }, error: null }) }),
          });
        },
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle: async () => ({ data: null, error: null }),
      };
    },
  };
}

test('conversations: on Supabase Edge the turn is saved after the reply is returned', async () => {
  const pending = [];
  globalThis.EdgeRuntime = { waitUntil: (p) => pending.push(p) };
  try {
    const db = recordingDb();
    const id = await persistAssistantTurn({
      db,
      conversationId: null,
      owner: { role: 'guest', userId: null, sessionTokenHash: 'h' },
      userMessage: 'hours?',
      assistantReply: 'We open at 9.',
      richCards: [],
    });
    assert.match(id, /^[0-9a-f-]{36}$/, 'a new conversation id is handed back right away');
    assert.equal(pending.length, 1);
    await Promise.all(pending);
    assert.equal(db.writes[0].table, 'assistant_conversations');
    assert.equal(db.writes[0].payload.id, id);
    assert.ok(db.writes[1].payload.every((row) => row.conversation_id === id));
  } finally {
    delete globalThis.EdgeRuntime;
  }
});

test('llm: a spent daily quota skips straight to a backup and is not asked again for a while', async () => {
  resetLlmQuotaMemory();
  const daily = {
    error: {
      code: 429,
      message:
        'You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen, description: Generate content requests per day limit exceeded on Free Tier.',
    },
  };
  assert.equal(quotaPauseMs(429, JSON.stringify(daily)), 60 * 60_000);
  assert.equal(quotaPauseMs(429, 'Quota exceeded for metric: requests per minute'), 60_000);
  assert.equal(quotaPauseMs(429, ''), 0, 'a bare 429 is just "busy"');
  assert.equal(quotaPauseMs(503, 'quota'), 0);

  const tried = [];
  const fetchImpl = async (_url, init) => {
    const m = modelOf(init);
    tried.push(m);
    return m === 'gemini-4-hydrogen' ? reply(429, daily) : reply(200, ok);
  };
  try {
    const first = await ask(fetchImpl, { model: 'gemini-4-hydrogen', hedgeAfterMs: 0 });
    assert.equal(first.text, 'Hi!');
    assert.deepEqual(tried, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'], 'no retry of a spent model');

    tried.length = 0;
    const second = await ask(fetchImpl, { model: 'gemini-4-hydrogen', hedgeAfterMs: 0 });
    assert.equal(second.model, 'gemini-3.5-flash-lite');
    assert.deepEqual(tried, ['gemini-3.5-flash-lite'], 'the spent model is skipped on the next message');
  } finally {
    resetLlmQuotaMemory();
  }
});
