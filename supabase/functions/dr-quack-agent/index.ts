import { requireAdmin } from '../_shared/auth.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { AppError, errorResponse, jsonResponse } from '../_shared/errors.ts';
import { runLlmCompletion } from '../_shared/llm.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';
import { createServiceClient, createUserClient, getEnv } from '../_shared/supabase.ts';
import {
  DR_QUACK_SYSTEM_PROMPT,
  buildStructuredPlan,
  normalizeLlmSteps,
  type PlannedStepInput,
} from './prompt.ts';
import {
  DR_QUACK_TOOLS,
  MAX_TOOL_STEPS,
  buildStepPreviewDiff,
  executeQuackTool,
  getToolDefinition,
  getToolRiskTier,
  type RiskTier,
} from './tools.ts';

const ADMIN_HOURLY_RUN_LIMIT = 60;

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

function resolveRouteAction(req: Request, body: Record<string, unknown>): 'plan' | 'approve' | 'runs' {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/approve') || body?.action === 'approve') return 'approve';
  if (path.endsWith('/runs') || req.method === 'GET' || body?.action === 'runs') return 'runs';
  return 'plan';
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

export async function handler(
  req: Request,
  deps: {
    userClient?: any;
    serviceClient?: any;
    now?: Date;
    allowedOrigins?: string[];
  } = {}
): Promise<Response> {
  const preflight = handleCorsPreflight(req, deps.allowedOrigins);
  if (preflight) return preflight;

  const corsHeaders = getCorsHeaders(req, deps.allowedOrigins);
  const url = new URL(req.url);

  try {
    if (req.method === 'GET' && url.pathname.endsWith('/health')) {
      return jsonResponse({ ok: true, service: 'dr-quack-agent' }, 200, corsHeaders);
    }

    if (req.method !== 'GET' && req.method !== 'POST') {
      throw new AppError('METHOD_NOT_ALLOWED', 'Only GET and POST requests are supported.', 405);
    }

    // Strict Admin verification BEFORE any LLM call, rate limit increment, or tool execution
    const admin = await requireAdmin(req, deps.userClient);
    const userClient = deps.userClient ?? createUserClient(req);

    const body =
      req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const action = resolveRouteAction(req, body);
    const now = deps.now ?? new Date();
    const nowIso = now.toISOString();

    const serviceClient =
      deps.serviceClient !== undefined
        ? deps.serviceClient
        : (() => {
            try {
              return createServiceClient();
            } catch {
              return null;
            }
          })();

    if (action === 'runs') {
      if (userClient && typeof userClient.from === 'function') {
        try {
          const { data: dbRuns, error } = await userClient
            .from('agent_runs')
            .select('*, steps:agent_steps(*)')
            .order('created_at', { ascending: false })
            .limit(20);
          if (!error && Array.isArray(dbRuns)) {
            return jsonResponse({ ok: true, runs: dbRuns }, 200, corsHeaders);
          }
        } catch {
          // Fall through to memory store
        }
      }
      const runs = Array.from(memoryRuns.values())
        .filter((r) => r.admin_id === admin.user.id)
        .reverse();
      return jsonResponse({ ok: true, runs }, 200, corsHeaders);
    }

    if (action === 'plan') {
      const rate = await checkRateLimit({
        serviceClient,
        bucketKey: `quack:admin:${admin.user.id}`,
        maxRequests: ADMIN_HOURLY_RUN_LIMIT,
        now,
      });

      const goal = String(body?.goal ?? '').trim();
      const explicitSteps = Array.isArray(body?.steps) ? (body.steps as PlannedStepInput[]) : null;
      if (!goal && (!explicitSteps || explicitSteps.length === 0)) {
        throw new AppError('VALIDATION_ERROR', 'goal or steps is required.', 400);
      }

      let plannedSteps: PlannedStepInput[] = [];
      if (explicitSteps && explicitSteps.length > 0) {
        plannedSteps = explicitSteps;
      } else {
        const llmRes = await runLlmCompletion({
          model: getEnv('LLM_MODEL_QUACK') ?? 'gemini-2.5-pro',
          systemPrompt: DR_QUACK_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: goal }],
          tools: DR_QUACK_TOOLS,
        });
        plannedSteps =
          llmRes.toolCalls.length > 0
            ? normalizeLlmSteps(llmRes.toolCalls)
            : buildStructuredPlan(goal, (body?.context ?? {}) as Record<string, unknown>);
      }

      if (plannedSteps.length > MAX_TOOL_STEPS) {
        throw new AppError(
          'MAX_STEPS_EXCEEDED',
          `Agent plan exceeds maximum limit of ${MAX_TOOL_STEPS} steps per run.`,
          400,
          { maxSteps: MAX_TOOL_STEPS, requestedSteps: plannedSteps.length }
        );
      }

      const runId = nextId('run');
      const steps: AgentStepRecord[] = [];
      let hasAwaitingApproval = false;

      for (let i = 0; i < plannedSteps.length; i++) {
        const spec = plannedSteps[i];
        const tier = getToolRiskTier(spec.toolName);
        const args = spec.args ?? {};

        if (tier === 'read') {
          try {
            const result = await executeQuackTool({
              toolName: spec.toolName,
              args,
              userClient,
            });
            steps.push({
              id: nextId('step'),
              run_id: runId,
              step_index: i,
              tool_name: spec.toolName,
              tool_args: args,
              risk_tier: tier,
              status: 'executed',
              preview_diff: null,
              result,
              executed_at: nowIso,
            });
          } catch (readErr) {
            steps.push({
              id: nextId('step'),
              run_id: runId,
              step_index: i,
              tool_name: spec.toolName,
              tool_args: args,
              risk_tier: tier,
              status: 'failed',
              preview_diff: null,
              result: {
                error: readErr instanceof Error ? readErr.message : 'Read tool failed.',
              },
              executed_at: nowIso,
            });
          }
        } else {
          hasAwaitingApproval = true;
          steps.push({
            id: nextId('step'),
            run_id: runId,
            step_index: i,
            tool_name: spec.toolName,
            tool_args: args,
            risk_tier: tier,
            status: 'awaiting_approval',
            preview_diff: buildStepPreviewDiff(spec.toolName, args),
            result: null,
          });
        }
      }

      const runDraft: AgentRunRecord = {
        id: runId,
        admin_id: admin.user.id,
        goal: goal || 'Planned clinic workflow',
        plan: plannedSteps,
        status: hasAwaitingApproval ? 'awaiting_approval' : 'completed',
        summary: hasAwaitingApproval
          ? 'Read checks completed; write actions are awaiting admin approval.'
          : 'All read-only checks completed.',
        created_at: nowIso,
        completed_at: hasAwaitingApproval ? null : nowIso,
        steps,
      };

      const persistedRun = await persistNewRun({ userClient, run: runDraft });
      return jsonResponse(
        {
          ok: true,
          run: persistedRun,
          rateRemaining: rate.remaining,
        },
        200,
        corsHeaders
      );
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
        const execResult = await executeQuackTool({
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
              source: 'dr_quack',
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

    return jsonResponse(
      {
        ok: true,
        run,
        stepOutcomes,
      },
      200,
      corsHeaders
    );
  } catch (err) {
    return errorResponse(err, corsHeaders);
  }
}

const denoRuntime = (
  globalThis as { Deno?: { serve?: (fn: (req: Request) => Promise<Response>) => void } }
).Deno;
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve((req: Request) => handler(req));
}
