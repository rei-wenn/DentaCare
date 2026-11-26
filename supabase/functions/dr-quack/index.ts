// Dr. Quack: DentaCare's one AI assistant: one Edge Function, one chat interface.
//
//   POST /dr-quack            { message, history?, conversationId?, role?, channel?, pageContext?, stream? }
//   POST /dr-quack            { toolCall: { name, args, confirmationToken? } }   (patient)
//   POST /dr-quack/plan       { goal | message, steps?, history?, pageContext? } (admin)
//   POST /dr-quack/approve    { runId, approvedStepIds?, rejectedStepIds?, stepOverrides? } (admin)
//   POST /dr-quack/transcribe { audio, mimeType, lang? } -> { text }                   (voice)
//   POST /dr-quack/speak      { text, style? }           -> { audio, mimeType }        (voice)
//   GET  /dr-quack/runs                                                           (admin)
//   GET  /dr-quack            -> { role, persona }  (what the browser should render)
//   GET  /dr-quack/health
//
// Supports real-time Server-Sent Events (`event: status`, `event: delta`,
// `event: message`, `event: done`) so words and tool progress stream live as
// Gemini generates them, while preserving exact HTTP error codes before the
// stream opens.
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
import { buildSpeech, handleVoiceRequest, removeDuckNoises, resolveChannel } from './voice.ts';
import type { SpeechConfig } from '../_shared/speech.ts';

export { resetAgentRunsMemory } from './admin/handler.ts';

export type AssistantDeps = {
  userClient?: any;
  serviceClient?: any;
  now?: Date;
  confirmationSecret?: string;
  allowedOrigins?: string[];
  llmCompletion?: typeof runLlmCompletion;
  speechConfig?: SpeechConfig;
  speechFetch?: typeof fetch;
};

function sseHeaders(headers: Record<string, string>): Record<string, string> {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...headers,
  };
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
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
    const channel = resolveChannel(body);
    if (!persona.channels.includes(channel)) {
      throw new AppError('FORBIDDEN', 'Voice is not available for your account.', 403);
    }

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
      channel,
      userClient,
      serviceClient: deps.serviceClient !== undefined ? deps.serviceClient : defaultServiceClient(),
      now: deps.now ?? new Date(),
      confirmationSecret: deps.confirmationSecret,
      llmCompletion: deps.llmCompletion,
    };

    if (action === 'transcribe' || action === 'speak') {
      if (!persona.channels.includes('voice')) {
        throw new AppError('FORBIDDEN', 'Voice is not available for your account.', 403);
      }
      const voicePayload = await handleVoiceRequest(ctx, {
        speechConfig: deps.speechConfig,
        fetchImpl: deps.speechFetch,
      });
      return jsonResponse(voicePayload, 200, corsHeaders);
    }

    const finalizePayload = (result: { payload: Record<string, unknown> }) => {
      const payload: Record<string, unknown> = {
        ...result.payload,
        role,
        persona: describePersona(role),
        channel,
      };
      if (typeof payload.reply === 'string') payload.reply = removeDuckNoises(payload.reply);
      if (channel === 'voice' && typeof payload.reply === 'string') {
        payload.speech = buildSpeech(payload, role);
      }
      return payload;
    };

    const wantsSse =
      body?.stream === true || (req.headers.get('accept') ?? '').includes('text/event-stream');

    if (!wantsSse) {
      const result = role === 'admin' ? await handleAdminRequest(ctx) : await handlePatientRequest(ctx);
      return jsonResponse(finalizePayload(result), result.status ?? 200, corsHeaders);
    }

    // Real-time SSE stream with deferred header open:
    // - If validation, rate-limit, or unauthorized tool check throws BEFORE any stream
    //   chunk is emitted, we reject cleanly and return the exact 4xx/5xx errorResponse!
    // - As soon as the first tool status or Gemini token delta arrives, we resolve
    //   immediately with a live ReadableStream and continue streaming until `done`.
    const encoder = new TextEncoder();
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    let streamOpened = false;
    let streamClosed = false;

    let openStreamResponse!: (res: Response) => void;
    let failBeforeStream!: (err: unknown) => void;
    const responseReady = new Promise<Response>((resolve, reject) => {
      openStreamResponse = resolve;
      failBeforeStream = reject;
    });

    const ensureStreamOpen = () => {
      if (streamOpened) return;
      streamOpened = true;
      openStreamResponse(new Response(readable, { status: 200, headers: sseHeaders(corsHeaders) }));
    };

    const pushEvent = (event: string, data: unknown) => {
      if (streamClosed) return;
      ensureStreamOpen();
      writer.write(encoder.encode(formatSseEvent(event, data))).catch(() => {
        streamClosed = true;
      });
    };

    ctx.onStreamStatus = (label: string) => {
      if (label) pushEvent('status', { label });
    };
    ctx.onStreamDelta = (chunk: string) => {
      if (chunk) pushEvent('delta', { text: chunk });
    };

    (async () => {
      try {
        const result = role === 'admin' ? await handleAdminRequest(ctx) : await handlePatientRequest(ctx);
        const payload = finalizePayload(result);
        pushEvent('message', payload);
        pushEvent('done', {});
      } catch (err) {
        if (!streamOpened) {
          streamClosed = true;
          writer.close().catch(() => {});
          failBeforeStream(err);
          return;
        }
        const message = err instanceof AppError ? err.message : 'Assistant stream interrupted.';
        const code = err instanceof AppError ? err.code : 'STREAM_ERROR';
        pushEvent('error', { ok: false, error: { code, message } });
        pushEvent('done', {});
      } finally {
        if (!streamClosed) {
          streamClosed = true;
          writer.close().catch(() => {});
        }
      }
    })();

    return await responseReady;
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
