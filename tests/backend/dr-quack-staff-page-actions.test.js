// Staff Robi can use the admin's own screen (page_action in staff mode):
// press a button by its label and row, pick a filter option, search, sort,
// close a window. The browser does it from what the screen shows; the server
// only checks the call. It is screen only: never a plan step or an audit
// entry. A press that changes the clinic's records is allowed only when the
// admin names the button, and their screen asks "Shall I go ahead?" first and
// presses it on their yes (changes described in words go through the write tools).
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler, resetAgentRunsMemory } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { STAFF_PAGE_ACTIONS, staffPageAction } from '../../supabase/functions/dr-quack/admin/tools.ts';
import { buildStaffSystemPrompt } from '../../supabase/functions/dr-quack/admin/prompt.ts';
import {
  PAGE_ACTIONS as BROWSER_PAGE_ACTIONS,
  STAFF_PAGE_ACTIONS as BROWSER_STAFF_PAGE_ACTIONS,
} from '../../frontend/assets/js/components/dr-quack-actions.js';

function adminClient() {
  const rpcCalls = [];
  const fallback = {
    select() { return this; },
    eq() { return this; },
    order() { return this; },
    limit() { return this; },
    insert() { return this; },
    update() { return this; },
    async maybeSingle() { return { data: null, error: { message: 'schema cache: test memory store' } }; },
  };
  return {
    rpcCalls,
    auth: { getUser: async () => ({ data: { user: { id: 'admin-1', email: 'admin@dentacare.ph' } }, error: null }) },
    async rpc(fnName, params) {
      rpcCalls.push({ fnName, params });
      return { data: { ok: true }, error: null };
    },
    from(table) {
      if (table === 'profiles') {
        return {
          select() { return this; },
          eq() { return this; },
          async single() {
            return { data: { id: 'admin-1', role: 'admin', username: 'admin', full_name: 'Staff', email: 'admin@dentacare.ph' }, error: null };
          },
        };
      }
      return fallback;
    },
  };
}

const staffChat = (goal, llmCompletion, client = adminClient()) =>
  handler(
    new Request('https://fn.local/dr-quack/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-jwt' },
      body: JSON.stringify({ goal }),
    }),
    { userClient: client, serviceClient: null, llmCompletion }
  );

test('every staff screen action is one the browser can do', () => {
  const browser = new Set([...BROWSER_PAGE_ACTIONS, ...BROWSER_STAFF_PAGE_ACTIONS]);
  for (const action of Object.keys(STAFF_PAGE_ACTIONS)) assert.ok(browser.has(action), action);
  for (const action of BROWSER_STAFF_PAGE_ACTIONS) assert.ok(Object.hasOwn(STAFF_PAGE_ACTIONS, action), action);
});

test('staff page_action checks the action, its target and its row', () => {
  assert.deepEqual(staffPageAction({ action: 'click', target: 'Adjust', within: 'Lidocaine <b>' }), {
    ok: true,
    action: 'click',
    target: 'Adjust',
    within: 'Lidocaine b',
    note: "The admin's screen is doing this now and will say what happened. Do not describe the result.",
  });
  assert.equal(staffPageAction({ action: 'choose', target: 'Low stock' }).ok, true);
  assert.equal(staffPageAction({ action: 'close' }).ok, true, 'needs no target');
  assert.equal(staffPageAction({ action: 'search' }).ok, false, 'needs the words');
  assert.match(staffPageAction({ action: 'delete_row', target: 'x' }).error, /Use one of: click, choose, search/);
});

test('staff page_action presses what changes the clinic’s records only after the admin’s yes', () => {
  for (const label of ['Complete', 'Confirm', 'Mark as replied', 'Remove', 'Record payment', 'Apply movement', 'Failed — Retry', 'Log out']) {
    const result = staffPageAction({ action: 'click', target: label });
    assert.equal(result.ok, true, label);
    assert.match(result.note, /asks them "Shall I go ahead\?" and presses it only on their yes/, label);
  }
  for (const label of ['Adjust', 'Edit', 'Log', 'View profile', 'Add stock item', 'Create bill', 'Export CSV']) {
    const result = staffPageAction({ action: 'click', target: label });
    assert.equal(result.ok, true, label);
    assert.match(result.note, /doing this now/, label);
  }
});

test('staff chat: the model uses the screen, and the browser says what happened', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  let calls = 0;
  let offered = null;
  const client = adminClient();
  const llmCompletion = async (opts) => {
    calls += 1;
    offered ??= opts.tools.map((t) => t.name);
    return {
      text: null,
      toolCalls: [{ name: 'page_action', args: { action: 'click', target: 'Log', within: 'Lidocaine' } }],
      provider: 'gemini',
      model: 'm',
    };
  };
  const res = await staffChat('show me the movement history of the lidocaine', llmCompletion, client);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(offered.includes('page_action'));
  assert.equal(calls, 1, 'no second model round just to word the action');
  assert.deepEqual(body.pageAction, { action: 'click', target: 'Log', within: 'Lidocaine', withAnswer: false });
  assert.equal(body.run, undefined, 'a screen action is not an agent run');
  assert.deepEqual(body.suggestions, []);
  assert.equal(client.rpcCalls.length, 0, 'nothing was read or written');
});

test('staff chat: "press Complete for Maria" goes to the screen, which asks the admin first', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  let calls = 0;
  const client = adminClient();
  const llmCompletion = async () => {
    calls += 1;
    return {
      text: null,
      toolCalls: [{ name: 'page_action', args: { action: 'click', target: 'Complete', within: 'Maria' } }],
      provider: 'gemini',
      model: 'm',
    };
  };
  const body = await (await staffChat('press complete for maria', llmCompletion, client)).json();
  assert.equal(calls, 1);
  assert.deepEqual(body.pageAction, { action: 'click', target: 'Complete', within: 'Maria', withAnswer: false });
  assert.equal(body.run, undefined, 'not a plan step: the browser asks and presses');
  assert.equal(client.rpcCalls.length, 0, 'nothing was written by the server');
});

test('the staff prompt explains page_action, the controls line and its limits', () => {
  const prompt = buildStaffSystemPrompt({ now: new Date('2026-11-27T02:00:00Z') });
  assert.match(prompt, /page_action/);
  assert.match(prompt, /Controls Robi can use/);
  assert.match(prompt, /only when the admin asks for that button by name/);
  assert.match(prompt, /asks them "Shall I go ahead\?" and presses it only on their yes/);
  assert.match(prompt, /whole dashboard view/);
});
