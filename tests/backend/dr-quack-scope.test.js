// Server side of Dr. Quack's two jobs: the patient assistant refuses staff and
// admin work, and the staff copilot refuses a patient's own requests, with a
// fixed reply decided before the model is asked.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler, resetAgentRunsMemory } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { buildPatientSystemPrompt } from '../../supabase/functions/dr-quack/patient/prompt.ts';
import { buildStaffSystemPrompt } from '../../supabase/functions/dr-quack/admin/prompt.ts';
import { STAFF_OFF_TOPIC_REPLY, STAFF_PATIENT_REQUEST_REPLY } from '../../supabase/functions/dr-quack/admin/summary.ts';

const PATIENT = { id: 'pat-1', email: 'pat@example.com' };
const ADMIN = { id: 'admin-1', email: 'admin@example.com' };

function createClient({ user = null, role = 'patient' } = {}) {
  const rpcCalls = [];
  const resolve = (op) => {
    if (op.table === 'profiles') {
      return user
        ? { data: { id: user.id, role, username: 'ana_r', full_name: 'Ana Reyes', email: user.email }, error: null }
        : { data: null, error: { code: 'PGRST116' } };
    }
    return { data: op.kind === 'select' ? [] : null, error: null };
  };
  const chain = (table) => {
    const op = { table, kind: 'select' };
    const b = {
      select: () => b,
      eq: () => b,
      gte: () => b,
      lte: () => b,
      in: () => b,
      order: () => b,
      limit: () => b,
      insert: () => ((op.kind = 'insert'), b),
      update: () => ((op.kind = 'update'), b),
      single: async () => resolve(op),
      maybeSingle: async () => resolve(op),
      then: (ok, fail) => Promise.resolve(resolve(op)).then(ok, fail),
    };
    return b;
  };
  return {
    rpcCalls,
    auth: {
      async getUser() {
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'No user' } };
      },
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { data: [], error: null };
    },
    from: chain,
  };
}

const neverCalled = async () => {
  throw new Error('the model should not be asked');
};

async function ask(message, { user = null, role = 'patient', llm = neverCalled } = {}) {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const client = createClient({ user, role });
  const res = await handler(
    new Request('https://fn.local/dr-quack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer jwt' } : {}) },
      body: JSON.stringify({ message }),
    }),
    { userClient: client, serviceClient: null, llmCompletion: llm, confirmationSecret: 'test-secret' }
  );
  assert.equal(res.status, 200, message);
  return { body: await res.json(), client };
}

test('patient assistant refuses admin and staff work without asking the model', async () => {
  for (const message of ['Show the admin dashboard', 'I want to check the admins dashboard', 'How much revenue today?']) {
    const { body } = await ask(message, { user: PATIENT });
    assert.equal(body.refused, true, message);
    assert.match(body.reply, /for DentaCare staff only/, message);
    assert.doesNotMatch(body.reply, /log in with your staff account/);
  }

  const guest = await ask('Show the admin dashboard');
  assert.match(guest.body.reply, /log in with your staff account/);
});

test('patient assistant offline fallback also refuses staff work', async () => {
  const silent = async () => ({ text: null, toolCalls: [], provider: 'gemini', model: 'm' });
  const { body } = await ask('Open the staff panel please', { user: PATIENT, llm: silent });
  assert.match(body.reply, /for DentaCare staff only/);
});

test('staff copilot refuses a patient’s own requests and offline off-topic asks', async () => {
  const visits = await ask('Show my upcoming visits', { user: ADMIN, role: 'admin' });
  assert.equal(visits.body.reply, STAFF_PATIENT_REQUEST_REPLY);
  assert.equal(visits.body.run, undefined, 'no plan run');
  assert.equal(visits.client.rpcCalls.length, 0, 'no database sweep');

  const silent = async () => ({ text: null, toolCalls: [], provider: 'gemini', model: 'm' });
  const poem = await ask('Write me a poem about teeth', { user: ADMIN, role: 'admin', llm: silent });
  assert.equal(poem.body.reply, STAFF_OFF_TOPIC_REPLY);
  assert.equal(poem.body.run, undefined, 'no dashboard sweep for an off-topic ask');
});

test('both prompts spell out the other assistant’s job as out of scope', () => {
  const patient = buildPatientSystemPrompt({ role: 'patient' });
  assert.match(patient, /Staff and admin work is never your job/);
  const staff = buildStaffSystemPrompt();
  assert.match(staff, /patient assistant's job, not yours/);
  assert.match(staff, /outside your responsibilities/);
});

test('staff copilot declines "play some music" before the model is asked', async () => {
  let called = false;
  const llm = async () => {
    called = true;
    return { text: 'Today’s clinic briefing…', toolCalls: [], provider: 'gemini', model: 'm' };
  };
  const { body, client } = await ask('Play some music on Spotify', { user: ADMIN, role: 'admin', llm });
  assert.equal(body.reply, STAFF_OFF_TOPIC_REPLY);
  assert.match(body.reply, /^Sorry, I can't help with that\. .*not part of my job/);
  assert.equal(called, false, 'no model round');
  assert.equal(body.run, undefined);
  assert.equal(client.rpcCalls.length, 0, 'no dashboard sweep');
});
