// Robi can use the public website for the person (page_action): open a
// treatment's details, show the dentists, search the treatment list, press a
// button. The browser does it; the server only checks the call. This is the
// guest/patient tool, never pressed on risky buttons; staff have their own
// screen version (dr-quack-staff-page-actions.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { PAGE_ACTIONS, PUBLIC_TOOLS, pageAction } from '../../supabase/functions/dr-quack/patient/tools.ts';
import { ASSISTANT_PERSONAS } from '../../supabase/functions/dr-quack/roles.ts';
import { buildPatientSystemPrompt } from '../../supabase/functions/dr-quack/patient/prompt.ts';
import { PAGE_ACTIONS as BROWSER_PAGE_ACTIONS } from '../../frontend/assets/js/components/dr-quack-actions.js';

function guestClient() {
  return {
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    from() {
      const q = {
        select: () => q,
        eq: () => q,
        order: async () => ({ data: [], error: null }),
        single: async () => ({ data: null, error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

const patientChat = (message, llmCompletion) =>
  handler(
    new Request('https://fn.local/dr-quack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    }),
    { userClient: guestClient(), serviceClient: null, llmCompletion, confirmationSecret: 'test-secret' }
  );

test('the server and the browser know the same page actions', () => {
  assert.deepEqual(Object.keys(PAGE_ACTIONS).sort(), [...BROWSER_PAGE_ACTIONS].sort());
});

test('page_action is a guest and patient tool; the staff one is separate', () => {
  assert.ok(PUBLIC_TOOLS.includes('page_action'));
  assert.ok(ASSISTANT_PERSONAS.guest.tools.includes('page_action'));
  assert.ok(ASSISTANT_PERSONAS.patient.tools.includes('page_action'));
  assert.ok(!ASSISTANT_PERSONAS.admin.tools.includes('page_action'), 'staff get their own screen tool, not the patient one');
});

test('page_action checks the action, its target and the sort order', () => {
  assert.deepEqual(pageAction({ action: 'open_service', target: 'Braces <b>' }), {
    ok: true,
    action: 'open_service',
    target: 'Braces b',
    note: "The website is doing this on the user's screen now and will say what happened. Do not describe the result.",
  });
  assert.equal(pageAction({ action: 'show_dentists' }).ok, true, 'needs no target');
  assert.equal(pageAction({ action: 'open_service' }).ok, false, 'needs the treatment');
  assert.match(pageAction({ action: 'drop_tables' }).error, /Use one of: open_service, close/);
  assert.equal(pageAction({ action: 'sort_services', target: 'shortest first' }).target, 'duration');
  assert.equal(pageAction({ action: 'sort_services', target: 'most popular' }).target, 'popular');
  assert.equal(pageAction({ action: 'sort_services', target: 'price' }).ok, false);
});

test('page_action never presses a button that books, confirms, sends, pays, cancels or signs out', () => {
  for (const label of ['Confirm appointment', 'Send message', 'Cancel visit', 'Log out', 'Pay now', 'Save changes', 'Reschedule']) {
    const result = pageAction({ action: 'click', target: label });
    assert.equal(result.ok, false, label);
    assert.match(result.error, /own tap/);
  }
  assert.equal(pageAction({ action: 'click', target: 'View details' }).ok, true);
  assert.equal(pageAction({ action: 'click', target: 'Book' }).ok, true, 'a link to the booking page only moves');
});

test('patient chat: the model uses the page and the browser says what happened', async () => {
  resetRateLimitMemory();
  let calls = 0;
  let offered = null;
  const llmCompletion = async (opts) => {
    calls += 1;
    offered ??= opts.tools.map((t) => t.name);
    return {
      text: null,
      toolCalls: [{ name: 'page_action', args: { action: 'open_service', target: 'root canal' } }],
      provider: 'gemini',
      model: 'm',
    };
  };
  const body = await (await patientChat('could you pull up what a root canal involves', llmCompletion)).json();
  assert.ok(offered.includes('page_action'));
  assert.equal(calls, 1, 'no second model round just to word the action');
  assert.deepEqual(body.pageAction, { action: 'open_service', target: 'root canal', withAnswer: false });
  assert.deepEqual(body.suggestions, []);
});

test('patient chat: a refused click goes back to the model to explain', async () => {
  resetRateLimitMemory();
  let round = 0;
  const llmCompletion = async () =>
    round++ === 0
      ? { text: null, toolCalls: [{ name: 'page_action', args: { action: 'click', target: 'Confirm appointment' } }], provider: 'gemini', model: 'm' }
      : { text: 'Please tap Confirm appointment yourself when you are ready.', toolCalls: [], provider: 'gemini', model: 'm' };
  const body = await (await patientChat('press confirm for me', llmCompletion)).json();
  assert.equal(body.pageAction, undefined);
  assert.equal(body.reply, 'Please tap Confirm appointment yourself when you are ready.');
});

test('the patient prompt explains page_action and its limits', () => {
  const prompt = buildPatientSystemPrompt({ role: 'guest' });
  assert.match(prompt, /page_action/);
  assert.match(prompt, /never books, confirms, sends, pays, cancels, deletes or signs out/);
});
