// Dr. Quack role routing: one endpoint, server-resolved roles, separate
// capabilities and conversation contexts per role.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { handler, resetAgentRunsMemory } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { ASSISTANT_PERSONAS, resolveAssistantRole } from '../../supabase/functions/dr-quack/roles.ts';

const OTHER_USERS_CONVERSATION = '11111111-1111-4111-8111-111111111111';
const OWN_ADMIN_CONVERSATION = '22222222-2222-4222-8222-222222222222';

/** A chainable stand-in for supabase-js; `resolve(table, op)` decides each result. */
function chain(table, resolve, log) {
  const op = { table, filters: {}, payload: null, kind: 'select' };
  const builder = {
    select() { return builder; },
    eq(col, val) { op.filters[col] = val; return builder; },
    order() { return builder; },
    limit() { return builder; },
    insert(payload) { op.kind = 'insert'; op.payload = payload; log.push({ ...op }); return builder; },
    update(payload) { op.kind = 'update'; op.payload = payload; return builder; },
    upsert(payload) { op.kind = 'upsert'; op.payload = payload; return builder; },
    single: async () => resolve(op),
    maybeSingle: async () => resolve(op),
    then: (ok, fail) => Promise.resolve(resolve(op)).then(ok, fail),
  };
  return builder;
}

function createClient({ user = null, role = 'patient', conversations = [] } = {}) {
  const writes = [];
  const rpcCalls = [];
  const resolve = (op) => {
    if (op.table === 'profiles') {
      return user
        ? { data: { id: user.id, role, username: 'user_x', full_name: 'User X', email: user.email }, error: null }
        : { data: null, error: { code: 'PGRST116' } };
    }
    if (op.table === 'assistant_conversations') {
      if (op.kind === 'insert') return { data: { id: '99999999-9999-4999-8999-999999999999' }, error: null };
      return { data: conversations.find((c) => c.id === op.filters.id) ?? null, error: null };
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
    rpcCalls,
    auth: {
      async getUser() {
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'No user' } };
      },
    },
    async rpc(fnName, params) {
      rpcCalls.push({ fnName, params });
      return { data: [], error: null };
    },
    from: (table) => chain(table, resolve, writes),
  };
}

const PATIENT = { id: 'pat-1', email: 'pat@example.com' };
const ADMIN = { id: 'admin-1', email: 'admin@example.com' };

function post(pathname, body, headers = {}) {
  return new Request(`https://fn.local/dr-quack${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('dr-quack roles: the assistant is called Dr. Quack for every role, with a patient or staff mode', () => {
  for (const persona of Object.values(ASSISTANT_PERSONAS)) {
    assert.equal(persona.name, 'Dr. Quack');
  }
  assert.equal(ASSISTANT_PERSONAS.guest.mode, 'patient');
  assert.equal(ASSISTANT_PERSONAS.patient.mode, 'patient');
  assert.equal(ASSISTANT_PERSONAS.admin.mode, 'staff');

  // Capabilities never overlap: staff tools are not patient tools and vice versa.
  const staff = new Set(ASSISTANT_PERSONAS.admin.tools);
  assert.ok(ASSISTANT_PERSONAS.patient.tools.every((t) => !staff.has(t)));
  assert.ok(!ASSISTANT_PERSONAS.patient.actions.includes('approve'));
  assert.ok(ASSISTANT_PERSONAS.guest.tools.every((t) => ASSISTANT_PERSONAS.patient.tools.includes(t)));
});

test('dr-quack roles: role comes only from the verified user and profiles.role', () => {
  assert.equal(resolveAssistantRole({ user: null, profile: null, isAdmin: false, token: null }), 'guest');
  assert.equal(
    resolveAssistantRole({ user: { id: 'x' }, profile: { role: 'patient' }, isAdmin: false, token: 't' }),
    'patient'
  );
  assert.equal(
    resolveAssistantRole({ user: { id: 'x' }, profile: { role: 'admin' }, isAdmin: true, token: 't' }),
    'admin'
  );
  // A token without a matching admin profile row is never staff.
  assert.equal(
    resolveAssistantRole({ user: { id: 'x' }, profile: null, isAdmin: true, token: 't' }),
    'patient'
  );
});

test('dr-quack roles: session endpoint tells each caller which mode to render', async () => {
  resetRateLimitMemory();
  const cases = [
    [createClient(), {}, 'guest', 'patient'],
    [createClient({ user: PATIENT }), { Authorization: 'Bearer patient-jwt' }, 'patient', 'patient'],
    [createClient({ user: ADMIN, role: 'admin' }), { Authorization: 'Bearer admin-jwt' }, 'admin', 'staff'],
  ];
  for (const [client, headers, role, mode] of cases) {
    const res = await handler(post('/session', {}, headers), { userClient: client, serviceClient: null });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.role, role);
    assert.equal(body.persona.mode, mode);
    assert.equal(body.persona.name, 'Dr. Quack');
  }
});

test('dr-quack roles: patients cannot reach staff mode by hint, path or tool', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const client = createClient({ user: PATIENT });
  const auth = { Authorization: 'Bearer patient-jwt' };
  const deps = { userClient: client, serviceClient: null };

  const claimed = await handler(post('', { message: 'hi', role: 'admin' }, auth), deps);
  assert.equal(claimed.status, 403);

  const claimedHeader = await handler(post('', { message: 'hi' }, { ...auth, 'x-assistant-role': 'admin' }), deps);
  assert.equal(claimedHeader.status, 403);

  for (const action of ['/plan', '/approve', '/runs']) {
    const res = await handler(post(action, { goal: 'Confirm all pending', runId: 'run-1' }, auth), deps);
    assert.equal(res.status, 403, `${action} must be refused for patients`);
  }

  const staffTool = await handler(post('', { toolCall: { name: 'adjust_inventory', args: { itemId: 'i', delta: 5 } } }, auth), deps);
  assert.equal(staffTool.status, 400);
  assert.equal((await staffTool.json()).error.code, 'UNKNOWN_TOOL');

  // Even if the model asks for a staff tool, patient mode refuses to run it.
  // ("restock gloves" itself is refused before the model; this wording reaches it.)
  const llmEscalation = await handler(post('', { message: 'we need more gloves' }, auth), {
    ...deps,
    llmCompletion: async () => ({
      text: null,
      toolCalls: [{ name: 'adjust_inventory', args: { itemId: 'i', delta: 5 } }],
      provider: 'fallback',
      model: 'mock',
    }),
  });
  assert.equal(llmEscalation.status, 403);
  assert.equal(client.rpcCalls.length, 0);

  const guestPlan = await handler(post('/plan', { goal: 'Check today' }), { userClient: createClient(), serviceClient: null });
  assert.equal(guestPlan.status, 401);
});

test('dr-quack roles: staff mode refuses patient tools and plans from a plain chat message', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const client = createClient({ user: ADMIN, role: 'admin' });
  const auth = { Authorization: 'Bearer admin-jwt' };
  const deps = { userClient: client, serviceClient: null };

  const patientTool = await handler(post('', { toolCall: { name: 'book_appointment', args: {} } }, auth), deps);
  assert.equal(patientTool.status, 403);

  const chat = await handler(post('', { message: 'Check low stock' }, auth), deps);
  assert.equal(chat.status, 200);
  const body = await chat.json();
  assert.equal(body.role, 'admin');
  assert.equal(body.persona.mode, 'staff');
  assert.ok(body.run, 'a staff chat message becomes a plan run');
  assert.ok(body.run.steps.some((s) => s.tool_name === 'get_low_stock_items'));
});

test('dr-quack roles: a stale role hint gets 409 ROLE_CHANGED so the UI starts a fresh conversation', async () => {
  resetRateLimitMemory();
  const res = await handler(
    post('', { message: 'hello', role: 'patient' }, { Authorization: 'Bearer admin-jwt' }),
    { userClient: createClient({ user: ADMIN, role: 'admin' }), serviceClient: null }
  );
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error.code, 'ROLE_CHANGED');
  assert.equal(body.error.details.role, 'admin');
});

test('dr-quack roles: conversations only continue for the same owner and role', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const conversations = [
    { id: OTHER_USERS_CONVERSATION, user_id: 'someone-else', session_token_hash: null, assistant_role: 'patient' },
    { id: OWN_ADMIN_CONVERSATION, user_id: PATIENT.id, session_token_hash: null, assistant_role: 'admin' },
  ];

  for (const conversationId of [OTHER_USERS_CONVERSATION, OWN_ADMIN_CONVERSATION]) {
    const service = createClient({ conversations });
    const res = await handler(
      post('', { message: 'What services do you offer?', conversationId }, { Authorization: 'Bearer patient-jwt' }),
      { userClient: createClient({ user: PATIENT }), serviceClient: service }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.notEqual(body.conversationId, conversationId, 'must not append to a conversation it does not own in this role');

    const newConversation = service.writes.find((w) => w.table === 'assistant_conversations');
    assert.equal(newConversation.payload.user_id, PATIENT.id);
    assert.equal(newConversation.payload.assistant_role, 'patient');
    const messages = service.writes.find((w) => w.table === 'assistant_messages');
    assert.ok(messages.payload.every((m) => m.conversation_id === body.conversationId));
  }

  // The admin's own staff conversation does continue in staff mode.
  const service = createClient({
    conversations: [{ id: OWN_ADMIN_CONVERSATION, user_id: ADMIN.id, session_token_hash: null, assistant_role: 'admin' }],
  });
  const res = await handler(
    post('', { message: 'Morning briefing', conversationId: OWN_ADMIN_CONVERSATION }, { Authorization: 'Bearer admin-jwt' }),
    { userClient: createClient({ user: ADMIN, role: 'admin' }), serviceClient: service }
  );
  const body = await res.json();
  assert.equal(body.conversationId, OWN_ADMIN_CONVERSATION);
  assert.ok(!service.writes.some((w) => w.table === 'assistant_conversations'));
});

test('dr-quack roles: migration scopes conversation RLS to owner and current role', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20261129000000_unified_dr_quack.sql'),
    'utf8'
  );
  assert.match(sql, /RENAME TO assistant_conversations/);
  assert.match(sql, /RENAME TO assistant_messages/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.assistant_role\(\)/);
  assert.match(sql, /assistant_role IN \('guest', 'patient', 'admin'\)/);
  for (const policy of [
    'assistant_conversations_select_own_role',
    'assistant_conversations_insert_own_role',
    'assistant_messages_select_own_role',
    'assistant_messages_insert_own_role',
  ]) {
    assert.match(sql, new RegExp(`CREATE POLICY ${policy}[\\s\\S]*?public\\.assistant_role\\(\\)`));
  }
  assert.match(sql, /GRANT SELECT \(id, user_id, assistant_role, title, created_at, updated_at\)/);
  assert.match(sql, /agent_runs_admin_insert[\s\S]*admin_id = \(SELECT auth\.uid\(\)\)/);
});

test('dr-quack roles: one assistant in the frontend, no leftover Den widget', () => {
  for (const gone of [
    'frontend/assets/js/components/den-bot.js',
    'frontend/assets/css/components/den-widget.css',
    'supabase/functions/den-chat',
    'supabase/functions/dr-quack-agent',
  ]) {
    assert.ok(!fs.existsSync(path.resolve(gone)), `${gone} should be removed`);
  }
  const layout = fs.readFileSync(path.resolve('frontend/assets/js/components/site-layout.js'), 'utf8');
  assert.match(layout, /import\('\.\/dr-quack\.js'\)/);
  const admin = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin.js'), 'utf8');
  assert.match(admin, /attachStaffWorkspace/);
  const client = fs.readFileSync(path.resolve('frontend/assets/js/components/dr-quack-client.js'), 'utf8');
  assert.match(client, /functions\/v1\/dr-quack/);
});
