import test from 'node:test';
import assert from 'node:assert/strict';

import {
  handler,
  resetAgentRunsMemory,
} from '../../supabase/functions/dr-quack-agent/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import {
  DR_QUACK_MOODS,
  createDuckSvg,
} from '../../frontend/assets/js/components/dr-quack-avatar.js';

function createQuackMockClient({ role = 'admin', userId = 'admin-1' } = {}) {
  const rpcCalls = [];
  const auditLogs = [];

  return {
    rpcCalls,
    auditLogs,
    auth: {
      async getUser() {
        return { data: { user: { id: userId, email: `${role}@dentacare.ph` } }, error: null };
      },
    },
    async rpc(fnName, params) {
      rpcCalls.push({ fnName, params });
      if (fnName === 'admin_dashboard_stats') {
        return { data: { appointments_today: 4, pending: 2 }, error: null };
      }
      if (fnName === 'admin_bulk_confirm_appointments') {
        return { data: (params.p_appointment_ids || []).map((id) => ({ id, outcome: 'confirmed' })), error: null };
      }
      return { data: { ok: true, fnName, ...params }, error: null };
    },
    from(table) {
      if (table === 'profiles') {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          async single() {
            return {
              data: { id: userId, role, username: role, full_name: 'Staff', email: `${role}@dentacare.ph` },
              error: null,
            };
          },
        };
      }

      if (table === 'admin_audit_logs') {
        return {
          async insert(row) {
            auditLogs.push(row);
            return { data: row, error: null };
          },
        };
      }

      if (table === 'inquiries') {
        return {
          update(patch) {
            return {
              eq(_col, id) {
                return {
                  select() {
                    return {
                      async single() {
                        return {
                          data: { id, name: 'Ana Cruz', email: 'ana@example.com', ...patch },
                          error: null,
                        };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }

      // Return schema-miss for agent_runs/agent_steps so handler exercises its in-memory persistence cleanly
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        insert() {
          return this;
        },
        update() {
          return this;
        },
        async maybeSingle() {
          return { data: null, error: { message: 'schema cache: test memory store' } };
        },
      };
    },
  };
}

test('dr-quack-agent: rejects unauthenticated (401) and non-admin patient (403) before any execution', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();

  const anonRes = await handler(
    new Request('https://fn.local/dr-quack-agent/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Check today schedule' }),
    })
  );
  assert.equal(anonRes.status, 401);

  const patientClient = createQuackMockClient({ role: 'patient', userId: 'pat-99' });
  const patientRes = await handler(
    new Request('https://fn.local/dr-quack-agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer patient-jwt',
      },
      body: JSON.stringify({ goal: 'Check today schedule' }),
    }),
    { userClient: patientClient, serviceClient: null }
  );
  assert.equal(patientRes.status, 403);
  assert.equal(patientClient.rpcCalls.length, 0);
});

test('dr-quack-agent /plan: enforces MAX_TOOL_STEPS=10, auto-runs read tools, pauses writes at awaiting_approval', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const adminClient = createQuackMockClient({ role: 'admin', userId: 'admin-1' });

  const tooManySteps = Array.from({ length: 11 }, () => ({
    toolName: 'get_dashboard_stats',
    args: {},
  }));
  const overRes = await handler(
    new Request('https://fn.local/dr-quack-agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({ goal: 'Too many', steps: tooManySteps }),
    }),
    { userClient: adminClient, serviceClient: null }
  );
  assert.equal(overRes.status, 400);
  const overBody = await overRes.json();
  assert.equal(overBody.error.code, 'MAX_STEPS_EXCEEDED');

  const planRes = await handler(
    new Request('https://fn.local/dr-quack-agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        goal: 'Review KPIs, restock gloves, and bulk confirm pending slots',
        steps: [
          { toolName: 'get_dashboard_stats', args: {} },
          { toolName: 'adjust_inventory', args: { itemId: 'item-1', delta: 10, action: 'stock_in' } },
          { toolName: 'bulk_confirm_appointments', args: { appointmentIds: ['a1', 'a2'] } },
        ],
      }),
    }),
    { userClient: adminClient, serviceClient: null }
  );

  assert.equal(planRes.status, 200);
  const planBody = await planRes.json();
  assert.equal(planBody.run.status, 'awaiting_approval');
  assert.equal(planBody.run.steps[0].status, 'executed');
  assert.equal(planBody.run.steps[1].status, 'awaiting_approval');
  assert.equal(planBody.run.steps[2].status, 'awaiting_approval');
  assert.ok(planBody.run.steps[1].preview_diff);
  assert.equal(adminClient.rpcCalls.length, 1); // Only read step executed during /plan
});

test('dr-quack-agent /approve: supports per-step approval, writes audit logs, and is idempotent on double-click', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const adminClient = createQuackMockClient({ role: 'admin', userId: 'admin-1' });

  const planRes = await handler(
    new Request('https://fn.local/dr-quack-agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        goal: 'Adjust stock and confirm',
        steps: [
          { toolName: 'adjust_inventory', args: { itemId: 'item-1', delta: 5, action: 'stock_in' } },
          { toolName: 'bulk_confirm_appointments', args: { appointmentIds: ['a1'] } },
        ],
      }),
    }),
    { userClient: adminClient, serviceClient: null }
  );
  const { run } = await planRes.json();
  const stepAdjust = run.steps[0];
  const stepConfirm = run.steps[1];

  // Approve ONLY stepAdjust (per-step filtering rejects stepConfirm)
  const approveRes1 = await handler(
    new Request('https://fn.local/dr-quack-agent/approve', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        runId: run.id,
        approvedStepIds: [stepAdjust.id],
      }),
    }),
    { userClient: adminClient, serviceClient: null }
  );
  assert.equal(approveRes1.status, 200);
  const body1 = await approveRes1.json();
  assert.equal(body1.run.status, 'completed');
  assert.equal(body1.stepOutcomes[0].status, 'executed');
  assert.equal(body1.stepOutcomes[1].status, 'rejected');
  assert.equal(adminClient.rpcCalls.length, 1);
  assert.equal(adminClient.rpcCalls[0].fnName, 'admin_adjust_inventory');
  assert.equal(adminClient.auditLogs.length, 1);
  assert.equal(adminClient.auditLogs[0].source, 'dr_quack');
  assert.equal(adminClient.auditLogs[0].action, 'adjust_inventory');

  // Double-click /approve: must NOT re-execute anything
  const approveRes2 = await handler(
    new Request('https://fn.local/dr-quack-agent/approve', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        runId: run.id,
        approvedStepIds: [stepAdjust.id, stepConfirm.id],
      }),
    }),
    { userClient: adminClient, serviceClient: null }
  );
  assert.equal(approveRes2.status, 200);
  const body2 = await approveRes2.json();
  assert.equal(body2.stepOutcomes[0].alreadyProcessed, true);
  assert.equal(body2.stepOutcomes[1].alreadyProcessed, true);
  assert.equal(adminClient.rpcCalls.length, 1); // Unchanged!
  assert.equal(adminClient.auditLogs.length, 1);
});

test('dr-quack Plan 06: avatar renders all 6 moods (< 6 KB) and draft_and_send_inquiry_reply enforces Plan -> Approve -> Audit', async () => {
  // 1. Validate white duck SVG avatar (< 6 KB) across all 6 mood states
  assert.deepEqual(DR_QUACK_MOODS, [
    'idle',
    'thinking',
    'working',
    'awaiting_approval',
    'celebrating',
    'alert',
  ]);

  const fakeDoc = {
    createElementNS(_ns, tag) {
      const attrs = {};
      const children = [];
      return {
        tag,
        attrs,
        children,
        dataset: {},
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        append(...nodes) {
          children.push(...nodes);
        },
      };
    },
  };

  for (const mood of DR_QUACK_MOODS) {
    const svg = createDuckSvg(24, mood, fakeDoc);
    assert.equal(svg.dataset.mood, mood);
    const serialized = JSON.stringify(svg);
    assert.ok(Buffer.byteLength(serialized, 'utf8') < 6144, `SVG payload for ${mood} exceeds 6 KB`);
    assert.match(serialized, /#0e7c82/i);
    assert.match(serialized, /#f0a23b/i);
  }

  // 2. Validate Tier 2 draft_and_send_inquiry_reply workflow with stepOverrides + admin_audit_logs
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const adminClient = createQuackMockClient({ role: 'admin', userId: 'admin-1' });

  const planRes = await handler(
    new Request('https://fn.local/dr-quack-agent/plan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        goal: 'Reply to unread patient inquiry',
        steps: [
          {
            toolName: 'draft_and_send_inquiry_reply',
            args: {
              inquiryId: 'inq-42',
              recipientEmail: 'ana@example.com',
              recipientName: 'Ana Cruz',
              replyBody: 'Initial draft message.',
            },
          },
        ],
      }),
    }),
    { userClient: adminClient, serviceClient: null }
  );

  assert.equal(planRes.status, 200);
  const planBody = await planRes.json();
  assert.equal(planBody.run.status, 'awaiting_approval');
  assert.equal(planBody.run.steps[0].risk_tier, 'write_high');

  const approveRes = await handler(
    new Request('https://fn.local/dr-quack-agent/approve', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        runId: planBody.run.id,
        approvedStepIds: [planBody.run.steps[0].id],
        stepOverrides: {
          [planBody.run.steps[0].id]: {
            replyBody: 'Confirmed! Dr. Santos can see you Saturday at 10:00 AM.',
          },
        },
      }),
    }),
    { userClient: adminClient, serviceClient: null }
  );

  assert.equal(approveRes.status, 200);
  const approveBody = await approveRes.json();
  assert.equal(approveBody.run.status, 'completed');
  assert.equal(approveBody.stepOutcomes[0].status, 'executed');
  assert.equal(approveBody.stepOutcomes[0].result.inquiry.status, 'replied');
  assert.match(approveBody.stepOutcomes[0].result.draftedReply.replyBody, /Saturday at 10:00 AM/);
  assert.equal(adminClient.auditLogs.length, 1);
  assert.equal(adminClient.auditLogs[0].source, 'dr_quack');
  assert.equal(adminClient.auditLogs[0].action, 'draft_and_send_inquiry_reply');
  assert.equal(adminClient.auditLogs[0].target_id, 'inq-42');
});
