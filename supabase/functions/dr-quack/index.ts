// Dr. Quack: DentaCare's one AI assistant: one Edge Function, one chat interface.
//
//   POST /dr-quack            { message, history?, conversationId?, role? }
//   POST /dr-quack            { toolCall: { name, args, confirmationToken? } }   (patient)
//   POST /dr-quack/plan       { goal | message, steps?, history? }               (admin)
//   POST /dr-quack/approve    { runId, approvedStepIds?, rejectedStepIds?, stepOverrides? } (admin)
//   GET  /dr-quack/runs                                                           (admin)
//   GET  /dr-quack            -> { role, persona }  (what the browser should render)
//   GET  /dr-quack/health
//
// Flow: verify JWT -> read profiles.role -> resolve guest | patient | admin
// -> check the client's role hint and the requested action against that role
// -> hand off to the role's own handler (separate prompt, tools, limits and
// conversation context). Data access inside each handler goes through the
// caller's JWT, so Supabase RLS is the second, independent gate.
import { getCallerProfile } from '../_shared/auth.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { AppError, errorResponse, jsonResponse } from '../_shared/errors.ts';
import type { runLlmCompletion } from '../_shared/llm.ts';
import { createServiceClient, createUserClient } from '../_shared/supabase.ts';
import { handleAdminRequest } from './admin/handler.ts';
import { handlePatientRequest } from './patient/handler.ts';
import {
  assertActionAllowed,
  assertRoleHint,
  describePersona,
  getPersona,
  resolveAction,
  resolveAssistantRole,
  type AssistantContext,
} from './roles.ts';

export { resetAgentRunsMemory } from './admin/handler.ts';

export type AssistantDeps = {
  userClient?: any;
  serviceClient?: any;
  now?: Date;
  confirmationSecret?: string;
  allowedOrigins?: string[];
  llmCompletion?: typeof runLlmCompletion;
};

function buildSseResponse(payload: Record<string, unknown>, headers: Record<string, string>): Response {
  const body = `event: message\ndata: ${JSON.stringify(payload)}\n\nevent: done\ndata: {}\n\n`;
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      ...headers,
    },
  });
}

function defaultServiceClient(): any {
  try {
    return createServiceClient();
  } catch {
    return null;
  }
}

export async function handler(req: Request, deps: AssistantDeps = {}): Promise<Response> {
  const preflight = handleCorsPreflight(req, deps.allowedOrigins);
  if (preflight) return preflight;

  const corsHeaders = getCorsHeaders(req, deps.allowedOrigins);
  const url = new URL(req.url);

  try {
    if (req.method === 'GET' && url.pathname.endsWith('/health')) {
      return jsonResponse({ ok: true, service: 'dr-quack' }, 200, corsHeaders);
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      throw new AppError('METHOD_NOT_ALLOWED', 'Only GET and POST requests are supported.', 405);
    }

    // 1. Who is calling? Resolved from Supabase, before any LLM call, rate-limit
    //    increment or tool execution.
    const caller = await getCallerProfile(req, deps.userClient);
    const role = resolveAssistantRole(caller);
    const persona = getPersona(role);

    // 2. What do they want, and are they allowed to ask for it?
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const action = resolveAction(req, url, body ?? {});
    assertRoleHint(body?.role ?? req.headers.get('x-assistant-role'), role);
    assertActionAllowed(role, action);

    if (action === 'session') {
      return jsonResponse({ ok: true, role, persona: describePersona(role) }, 200, corsHeaders);
    }

    // 3. Hand off to the role's own assistant, querying as the caller (RLS applies).
    const userClient = deps.userClient ?? createUserClient(req);
    const ctx: AssistantContext = {
      req,
      url,
      body: body ?? {},
      action,
      caller,
      role,
      persona,
      userClient,
      serviceClient: deps.serviceClient !== undefined ? deps.serviceClient : defaultServiceClient(),
      now: deps.now ?? new Date(),
      confirmationSecret: deps.confirmationSecret,
      llmCompletion: deps.llmCompletion,
    };
    const result = role === 'admin' ? await handleAdminRequest(ctx) : await handlePatientRequest(ctx);
    const payload = { ...result.payload, role, persona: describePersona(role) };

    const wantsSse =
      body?.stream === true || (req.headers.get('accept') ?? '').includes('text/event-stream');
    return wantsSse
      ? buildSseResponse(payload, corsHeaders)
      : jsonResponse(payload, result.status ?? 200, corsHeaders);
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
