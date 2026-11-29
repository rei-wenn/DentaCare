// Robi (staff mode) — admin role handler for the unified assistant.
// index.ts has already resolved the caller's role from Supabase; this module
// re-checks it (defence in depth) and every read/write below runs through the
// caller's own JWT, so RLS (is_admin()) applies to every query it makes.
// Read tools run immediately; write tools wait for explicit approval and are
// recorded in admin_audit_logs.
import { AppError } from '../../_shared/errors.ts';
import { DEFAULT_ADMIN_MODEL } from '../../_shared/llm.ts';
import { checkRateLimit } from '../../_shared/rate-limit.ts';
import { getEnv } from '../../_shared/supabase.ts';
import {
  MAX_HISTORY_TURNS,
  normalizeConversationHistory,
  persistAssistantTurn,
  sanitizeUserMessage,
} from '../conversations.ts';
import { runAgentLoop } from '../agent.ts';
import { RATE_WINDOW_MS } from '../roles.ts';
import type { AssistantContext, AssistantResult } from '../roles.ts';
import {
  buildFollowUpSuggestions,
  describeToolActivity,
  sanitizePageContext,
} from '../suggestions.ts';
import { MAX_VOICE_TRANSCRIPT_CHARS, voicePromptAddendum } from '../voice.ts';
import { buildStaffSystemPrompt, buildStructuredPlan, type PlannedStepInput } from './prompt.ts';
import {
  staffOffTopicRefusal,
  staffPatientRequestRefusal,
  staffSmallTalk,
  summarizeStaffSteps,
} from './summary.ts';
import {
  ROBI_TOOLS,
  ROBI_TOOL_NAMES,
  MAX_TOOL_STEPS,
  OPEN_DASHBOARD_VIEW_TOOL,
  RENDER_CHART_TOOL,
  STAFF_PAGE_ACTION_TOOL,
  STAFF_VIEW_LABELS,
  buildStepPreviewDiff,
  executeRobiTool,
  getToolDefinition,
  getToolRiskTier,
  staffPageAction,
  validateChartSpec,
  type RiskTier,
} from './tools.ts';

export type AgentStepRecord = {
  id: string;
  run_id: string;
  step_index: number;
  tool_name: string;
  tool_args: Record<string, unknown>;
  risk_tier: RiskTier;
  status: 'pending' | 'awaiting_approval' | 'approved' | 'rejected' | 'executed' | 'failed';
  preview_diff: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  approved_by?: string | null;
  approved_at?: string | null;
  executed_at?: string | null;
};

export type AgentRunRecord = {
  id: string;
  admin_id: string;
  goal: string;
  plan: PlannedStepInput[];
  status: 'planning' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  summary: string | null;
  created_at: string;
  completed_at: string | null;
  steps: AgentStepRecord[];
};

const memoryRuns = new Map<string, AgentRunRecord>();
let idCounter = 0;

export function resetAgentRunsMemory(): void {
  memoryRuns.clear();
  idCounter = 0;
}

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

function assertStepLimit(count: number): void {
  if (count > MAX_TOOL_STEPS) {
    throw new AppError(
      'MAX_STEPS_EXCEEDED',
      `Agent plan exceeds maximum limit of ${MAX_TOOL_STEPS} steps per run.`,
      400,
      { maxSteps: MAX_TOOL_STEPS, requestedSteps: count }
    );
  }
}

function resolveTargetId(args: Record<string, unknown>): string | null {
  const candidate =
    args.appointmentId ??
    args.itemId ??
    args.billingId ??
    args.inquiryId ??
    args.outboxId ??
    null;
  return typeof candidate === 'string' ? candidate : null;
}

async function persistNewRun({
  userClient,
  run,
}: {
  userClient: any;
  run: AgentRunRecord;
}): Promise<AgentRunRecord> {
  if (userClient && typeof userClient.from === 'function') {
    try {
      const { data: dbRun, error: runErr } = await userClient
        .from('agent_runs')
        .insert({
          admin_id: run.admin_id,
          goal: run.goal,
          plan: run.plan,
          status: run.status,
          summary: run.summary,
          completed_at: run.completed_at,
        })
        .select('*')
        .maybeSingle();

      if (!runErr && dbRun?.id) {
        const persistedSteps: AgentStepRecord[] = [];
        for (const step of run.steps) {
          const { data: dbStep, error: stepErr } = await userClient
            .from('agent_steps')
            .insert({
              run_id: dbRun.id,
              step_index: step.step_index,
              tool_name: step.tool_name,
              tool_args: step.tool_args,
              risk_tier: step.risk_tier,
              status: step.status,
              preview_diff: step.preview_diff,
              result: step.result,
              executed_at: step.executed_at ?? null,
            })
            .select('*')
            .maybeSingle();
          persistedSteps.push(!stepErr && dbStep ? dbStep : { ...step, run_id: dbRun.id });
        }
        return { ...dbRun, steps: persistedSteps };
      }
    } catch {
      // Fall through to memory store when running offline/unit tests
    }
  }

  memoryRuns.set(run.id, run);
  return run;
}

async function loadRun({
  userClient,
  runId,
}: {
  userClient: any;
  runId: string;
}): Promise<{ run: AgentRunRecord; fromMemory: boolean } | null> {
  if (userClient && typeof userClient.from === 'function') {
    try {
      const { data: dbRun, error: runErr } = await userClient
        .from('agent_runs')
        .select('*')
        .eq('id', runId)
        .maybeSingle();

      if (!runErr && dbRun) {
        const { data: dbSteps } = await userClient
          .from('agent_steps')
          .select('*')
          .eq('run_id', runId)
          .order('step_index', { ascending: true });
        return {
          run: { ...dbRun, steps: dbSteps ?? [] },
          fromMemory: false,
        };
      }
    } catch {
      // Fall through to memory lookup
    }
  }

  const mem = memoryRuns.get(runId);
  return mem ? { run: mem, fromMemory: true } : null;
}

export async function handleAdminRequest(ctx: AssistantContext): Promise<AssistantResult> {
  const { body, caller, role, persona, userClient, serviceClient } = ctx;
  // Defence in depth: never run staff tools unless Supabase says this caller is an admin.
  if (role !== 'admin' || !caller.isAdmin || !caller.user || !caller.profile) {
    throw new AppError('FORBIDDEN', 'Admin access required.', 403);
  }
  if (body?.toolCall) {
    throw new AppError('FORBIDDEN', 'Patient assistant tools are not available in the staff assistant.', 403);
  }
  const admin = { user: caller.user, profile: caller.profile };
  const action = ctx.action === 'chat' ? 'plan' : ctx.action;
  const now = ctx.now;
  const nowIso = now.toISOString();

  if (action === 'runs') {
    if (userClient && typeof userClient.from === 'function') {
      try {
        const { data: dbRuns, error } = await userClient
          .from('agent_runs')
          .select('*, steps:agent_steps(*)')
          .order('created_at', { ascending: false })
          .limit(20);
        if (!error && Array.isArray(dbRuns)) {
          return { payload: { ok: true, runs: dbRuns } };
        }
      } catch {
        // Fall through to memory store
      }
    }
    const runs = Array.from(memoryRuns.values())
      .filter((r) => r.admin_id === admin.user.id)
      .reverse();
    return { payload: { ok: true, runs } };
  }

  if (action === 'plan') {
    const rate = await checkRateLimit({
      serviceClient,
      bucketKey: `assistant:admin:${admin.user.id}`,
      maxRequests: persona.ratePerMinute,
      windowMs: RATE_WINDOW_MS,
      now,
    });

    const goal =
      ctx.channel === 'voice'
        ? sanitizeUserMessage(body?.goal ?? body?.message ?? '', MAX_VOICE_TRANSCRIPT_CHARS)
        : sanitizeUserMessage(body?.goal ?? body?.message ?? '');
    const explicitSteps = Array.isArray(body?.steps) ? (body.steps as PlannedStepInput[]) : null;
    if (!goal && (!explicitSteps || explicitSteps.length === 0)) {
      throw new AppError('VALIDATION_ERROR', 'goal or steps is required.', 400);
    }

    const runId = nextId('run');
    const steps: AgentStepRecord[] = [];
    const plannedSteps: PlannedStepInput[] = [];

    // Read steps run now (in parallel when requested in one round, under RLS); write steps wait for the admin's yes (said, or the Approve tap).
    // Pre-allocate step_index synchronously before awaiting so parallel reads keep exact call order.
    const recordStep = async (spec: PlannedStepInput): Promise<Record<string, unknown>> => {
      const toolName = spec.toolName;
      const tier = getToolRiskTier(toolName);
      const args = spec.args ?? {};
      plannedSteps.push({ toolName, args });
      const record: AgentStepRecord = {
        id: nextId('step'),
        run_id: runId,
        step_index: steps.length,
        tool_name: toolName,
        tool_args: args,
        risk_tier: tier,
        status: tier !== 'read' ? 'awaiting_approval' : 'pending',
        preview_diff: tier !== 'read' ? buildStepPreviewDiff(toolName, args) : null,
        result: null,
      };
      steps.push(record);
      if (tier !== 'read') {
        return {
          status: 'queued_for_approval',
          note: 'Not executed. Shown to the admin as a plan step; it runs only after they say yes or tap Approve.',
        };
      }
      try {
        const result = await executeRobiTool({ toolName, args, userClient });
        record.status = 'executed';
        record.result = result;
        record.executed_at = nowIso;
        return result;
      } catch (readErr) {
        const error = readErr instanceof Error ? readErr.message : 'Read tool failed.';
        record.status = 'failed';
        record.result = { error };
        record.executed_at = nowIso;
        return { ok: false, error };
      }
    };

    const firstName = String(caller.profile?.full_name ?? '').trim().split(/\s+/)[0] || null;
    const pageContext = sanitizePageContext(body?.pageContext);
    // "hi", "thanks", "bye": answered at once, with no model round trip.
    const smallTalk = explicitSteps?.length ? null : staffSmallTalk(goal, firstName);
    // A patient's own request ("my upcoming visits", "book me") belongs to the patient assistant.
    const patientRequest = explicitSteps?.length ? null : staffPatientRequestRefusal(goal);
    // Not about running the clinic ("play some music", "open spotify"): declined at once.
    const offTopic = explicitSteps?.length ? null : staffOffTopicRefusal(goal);
    let reply: string | null = null;
    // Set when the model switches the admin's view or uses their screen; the browser does both.
    const moved: { view: string | null; withAnswer: boolean; pageAction: Record<string, unknown> | null } = {
      view: null,
      withAnswer: false,
      pageAction: null,
    };
    const visuals: Record<string, unknown>[] = [];
    if (explicitSteps && explicitSteps.length > 0) {
      assertStepLimit(explicitSteps.length);
      for (const spec of explicitSteps) await recordStep(spec);
    } else if (smallTalk) {
      reply = smallTalk;
    } else if (patientRequest) {
      reply = patientRequest;
    } else if (offTopic) {
      reply = offTopic;
    } else {
      const loop = await runAgentLoop({
        complete: ctx.llmCompletion,
        model:
          getEnv('LLM_MODEL_ADMIN') ??
          getEnv('LLM_MODEL_QUACK') ??
          getEnv('LLM_MODEL') ??
          DEFAULT_ADMIN_MODEL,
        systemPrompt:
          buildStaffSystemPrompt({ firstName, now, pageContext }) +
          voicePromptAddendum(role, ctx.channel),
        messages: [
          ...normalizeConversationHistory(body?.history),
          { role: 'user' as const, content: goal },
        ].slice(-MAX_HISTORY_TURNS),
        tools: [...ROBI_TOOLS, OPEN_DASHBOARD_VIEW_TOOL, STAFF_PAGE_ACTION_TOOL, RENDER_CHART_TOOL],
        parallelTools: true,
        onDelta: ctx.channel === 'voice' ? undefined : ctx.onStreamDelta,
        onToolStart: (names) => ctx.onStreamStatus?.(describeToolActivity(names)),
        // A view switch or a screen action alone needs no second round to word
        // it: the browser says where they are and what happened.
        stopAfterRound: (runs) =>
          runs.length > 0 &&
          runs.every(
            (r) => (r.name === OPEN_DASHBOARD_VIEW_TOOL.name || r.name === STAFF_PAGE_ACTION_TOOL.name) && (r.result as any)?.ok
          ),
        executeTool: async (call) => {
          if (call.name === RENDER_CHART_TOOL.name) {
            if (visuals.length >= 3) {
              return { result: { ok: false, error: 'Maximum of 3 charts per reply reached. Proceed with your written analysis.' } };
            }
            const checked = validateChartSpec(call.args ?? {});
            if (checked.ok && checked.visual) {
              visuals.push(checked.visual as Record<string, unknown>);
            }
            return { result: checked };
          }
          if (call.name === STAFF_PAGE_ACTION_TOOL.name) {
            // Screen only, like a view switch: never a plan step or an audit entry.
            const checked = staffPageAction(call.args ?? {});
            if (checked.ok) {
              const { ok: _ok, note: _note, ...action } = checked;
              moved.pageAction = action;
            }
            return { result: checked };
          }
          if (call.name === OPEN_DASHBOARD_VIEW_TOOL.name) {
            // Screen only: no data read or written, so never a plan step or an audit entry.
            const view = String(call.args?.view ?? '');
            if (!STAFF_VIEW_LABELS[view]) {
              return { result: { ok: false, error: `There is no "${view}" view. Use one of: ${Object.keys(STAFF_VIEW_LABELS).join(', ')}.` } };
            }
            moved.view = view;
            return { result: { ok: true, view, label: STAFF_VIEW_LABELS[view], note: 'The screen is switching to this view now.' } };
          }
          if (!ROBI_TOOL_NAMES.includes(call.name)) {
            return { result: { ok: false, error: `There is no "${call.name}" tool.` } };
          }
          if (steps.length >= MAX_TOOL_STEPS) {
            return { result: { ok: false, error: `Step limit of ${MAX_TOOL_STEPS} reached for this message. Answer with what you have.` } };
          }
          return { result: await recordStep({ toolName: call.name, args: call.args ?? {} }) };
        },
      });

      moved.withAnswer = Boolean(loop.text);
      if (loop.text) {
        reply = loop.text;
      } else if (moved.pageAction && !steps.length) {
        reply = 'Doing that on your screen now…';
      } else if (moved.view && !steps.length) {
        reply = `Opening the ${STAFF_VIEW_LABELS[moved.view]} page…`;
      } else if (!steps.length) {
        // No model available: run the offline planner.
        const offline = buildStructuredPlan(goal, (body?.context ?? {}) as Record<string, unknown>);
        assertStepLimit(offline.length);
        for (const spec of offline) await recordStep(spec);
      }
    }

    if (!reply) reply = summarizeStaffSteps(steps);
    const navigation = moved.view ? { view: moved.view, withAnswer: moved.withAnswer } : undefined;
    const pageAction = moved.pageAction ? { ...moved.pageAction, withAnswer: moved.withAnswer } : undefined;

    const conversationOwner = { role: 'admin' as const, userId: admin.user.id, sessionTokenHash: null };
    if (!steps.length) {
      // A conversational answer with no tool use: no run to record.
      const conversationId = await persistAssistantTurn({
        db: serviceClient ?? userClient,
        conversationId: body?.conversationId,
        owner: conversationOwner,
        userMessage: goal,
        assistantReply: reply,
        richCards: visuals.length ? visuals.map((v) => ({ type: 'chart', visual: v })) : [],
        channel: ctx.channel,
      });
      const suggestions = navigation || pageAction ? [] : buildFollowUpSuggestions({ role: 'admin', message: goal, toolNames: [] });
      return {
        payload: {
          ok: true,
          conversationId,
          reply,
          suggestions,
          rateRemaining: rate.remaining,
          ...(visuals.length ? { visuals } : {}),
          ...(navigation ? { navigation } : {}),
          ...(pageAction ? { pageAction } : {}),
        },
      };
    }

    const hasAwaitingApproval = steps.some((s) => s.status === 'awaiting_approval');
    const runDraft: AgentRunRecord = {
      id: runId,
      admin_id: admin.user.id,
      goal: goal || 'Planned clinic workflow',
      plan: plannedSteps,
      status: hasAwaitingApproval ? 'awaiting_approval' : 'completed',
      summary: reply,
      created_at: nowIso,
      completed_at: hasAwaitingApproval ? null : nowIso,
      steps,
    };

    const persistedRun = await persistNewRun({ userClient, run: runDraft });
    const conversationId = await persistAssistantTurn({
      db: serviceClient ?? userClient,
      conversationId: body?.conversationId,
      owner: conversationOwner,
      userMessage: runDraft.goal,
      assistantReply: reply,
      richCards: [
        { type: 'agent_run', runId: persistedRun.id, status: persistedRun.status },
        ...visuals.map((v) => ({ type: 'chart', visual: v })),
      ],
      channel: ctx.channel,
    });
    const suggestions = buildFollowUpSuggestions({
      role: 'admin',
      message: goal,
      toolNames: steps.map((s) => s.tool_name),
      awaitingApproval: hasAwaitingApproval,
    });
    return {
      payload: {
        ok: true,
        conversationId,
        reply,
        run: persistedRun,
        suggestions,
        rateRemaining: rate.remaining,
        ...(visuals.length ? { visuals } : {}),
        ...(navigation ? { navigation } : {}),
        ...(pageAction ? { pageAction } : {}),
      },
    };
  }

  // POST /approve
  const runId = String(body?.runId ?? '').trim();
  if (!runId) {
    throw new AppError('VALIDATION_ERROR', 'runId is required.', 400);
  }

  const loaded = await loadRun({ userClient, runId });
  if (!loaded) {
    throw new AppError('RUN_NOT_FOUND', `Agent run "${runId}" was not found.`, 404);
  }

  const { run, fromMemory } = loaded;
  const approvedSet = Array.isArray(body?.approvedStepIds)
    ? new Set((body.approvedStepIds as unknown[]).map(String))
    : null;
  const rejectedSet = Array.isArray(body?.rejectedStepIds)
    ? new Set((body.rejectedStepIds as unknown[]).map(String))
    : new Set<string>();
  const stepOverrides =
    body?.stepOverrides && typeof body.stepOverrides === 'object'
      ? (body.stepOverrides as Record<string, Record<string, unknown>>)
      : null;

  const stepOutcomes: Array<{
    stepId: string;
    toolName: string;
    status: string;
    alreadyProcessed?: boolean;
    result?: unknown;
  }> = [];

  for (const step of run.steps) {
    // Idempotency guard: never re-run already executed or rejected steps
    if (step.status !== 'awaiting_approval') {
      stepOutcomes.push({
        stepId: step.id,
        toolName: step.tool_name,
        status: step.status,
        alreadyProcessed: true,
      });
      continue;
    }

    const explicitlyRejected = rejectedSet.has(step.id);
    const excludedBySelectiveApproval = approvedSet !== null && !approvedSet.has(step.id);

    if (explicitlyRejected || excludedBySelectiveApproval) {
      step.status = 'rejected';
      step.approved_by = admin.user.id;
      step.approved_at = nowIso;

      if (!fromMemory && typeof userClient.from === 'function') {
        await userClient
          .from('agent_steps')
          .update({
            status: 'rejected',
            approved_by: admin.user.id,
            approved_at: nowIso,
          })
          .eq('id', step.id)
          .eq('status', 'awaiting_approval');
      }

      stepOutcomes.push({
        stepId: step.id,
        toolName: step.tool_name,
        status: 'rejected',
      });
      continue;
    }

    // Claim step for execution atomically
    if (!fromMemory && typeof userClient.from === 'function') {
      const { data: claimedStep } = await userClient
        .from('agent_steps')
        .update({
          status: 'approved',
          approved_by: admin.user.id,
          approved_at: nowIso,
        })
        .eq('id', step.id)
        .eq('status', 'awaiting_approval')
        .select('id')
        .maybeSingle();

      if (!claimedStep) {
        stepOutcomes.push({
          stepId: step.id,
          toolName: step.tool_name,
          status: 'already_claimed',
          alreadyProcessed: true,
        });
        continue;
      }
    }

    step.approved_by = admin.user.id;
    step.approved_at = nowIso;

    if (stepOverrides?.[step.id] && typeof stepOverrides[step.id] === 'object') {
      step.tool_args = { ...step.tool_args, ...stepOverrides[step.id] };
      step.preview_diff = buildStepPreviewDiff(step.tool_name, step.tool_args);
    }

    try {
      const execResult = await executeRobiTool({
        toolName: step.tool_name,
        args: step.tool_args,
        userClient,
        serviceClient,
      });

      step.status = 'executed';
      step.result = execResult;
      step.executed_at = nowIso;

      if (!fromMemory && typeof userClient.from === 'function') {
        await userClient
          .from('agent_steps')
          .update({
            status: 'executed',
            result: execResult,
            executed_at: nowIso,
          })
          .eq('id', step.id);
      }

      // Write append-only admin audit log
      if (typeof userClient.from === 'function') {
        const def = getToolDefinition(step.tool_name);
        try {
          await userClient.from('admin_audit_logs').insert({
            actor_id: admin.user.id,
            source: 'robi',
            action: step.tool_name,
            target_table: def.targetTable,
            target_id: resolveTargetId(step.tool_args),
            before_state: step.preview_diff,
            after_state: execResult,
            run_id: run.id,
          });
        } catch {
          // Audit log table may not be applied yet in pre-Plan-04 environments
        }
      }

      stepOutcomes.push({
        stepId: step.id,
        toolName: step.tool_name,
        status: 'executed',
        result: execResult,
      });
    } catch (execErr) {
      step.status = 'failed';
      step.result = {
        error: execErr instanceof Error ? execErr.message : 'Execution failed.',
      };
      step.executed_at = nowIso;

      if (!fromMemory && typeof userClient.from === 'function') {
        await userClient
          .from('agent_steps')
          .update({
            status: 'failed',
            result: step.result,
            executed_at: nowIso,
          })
          .eq('id', step.id);
      }

      stepOutcomes.push({
        stepId: step.id,
        toolName: step.tool_name,
        status: 'failed',
        result: step.result,
      });
    }
  }

  const stillWaiting = run.steps.some((s) => s.status === 'awaiting_approval');
  run.status = stillWaiting ? 'awaiting_approval' : 'completed';
  if (!stillWaiting) {
    run.completed_at = nowIso;
  }

  if (!fromMemory && typeof userClient.from === 'function') {
    await userClient
      .from('agent_runs')
      .update({
        status: run.status,
        completed_at: run.completed_at,
      })
      .eq('id', run.id);
  }

  return { payload: { ok: true, run, stepOutcomes } };
}
