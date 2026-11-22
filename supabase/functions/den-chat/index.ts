import { getCallerProfile } from '../_shared/auth.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { AppError, errorResponse, jsonResponse } from '../_shared/errors.ts';
import { runLlmCompletion, type LlmMessage } from '../_shared/llm.ts';
import { checkRateLimit, hashIdentifier } from '../_shared/rate-limit.ts';
import { createServiceClient, createUserClient, getEnv } from '../_shared/supabase.ts';
import {
  DEN_SYSTEM_PROMPT,
  detectPromptInjection,
  sanitizeUserMessage,
} from './prompt.ts';
import {
  DEN_TOOL_SPECS,
  PUBLIC_TOOLS,
  executeDenTool,
} from './tools.ts';

const GUEST_HOURLY_LIMIT = 15;
const PATIENT_HOURLY_LIMIT = 50;
const MAX_HISTORY_TURNS = 12;

type RichCard = {
  type: string;
  label: string;
  href: string;
};

export function normalizeConversationHistory(rawHistory: unknown): LlmMessage[] {
  if (!Array.isArray(rawHistory)) return [];
  const normalized: LlmMessage[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = String((item as any).role ?? 'user').toLowerCase();
    const role: LlmMessage['role'] =
      rawRole === 'assistant' || rawRole === 'bot' ? 'assistant' : 'user';
    const content = sanitizeUserMessage((item as any).content ?? '');
    if (!content) continue;
    normalized.push({ role, content });
  }
  return normalized.slice(-MAX_HISTORY_TURNS);
}

function formatToolSummary(toolName: string, result: Record<string, unknown>): {
  reply: string;
  richCards: RichCard[];
} {
  if (result.requiresConfirmation) {
    return {
      reply: `Please confirm that you would like me to proceed with ${toolName.replace(/_/g, ' ')}.`,
      richCards: [],
    };
  }

  if (toolName === 'list_services' && Array.isArray(result.services)) {
    const lines = result.services
      .slice(0, 8)
      .map(
        (s: any) =>
          `• ${s.name}: ₱${Number(s.price ?? 0).toLocaleString('en-PH')} (~${s.duration_minutes ?? 30} min)`
      );
    return {
      reply: lines.length
        ? `Here are our dental services (Asia/Manila):\n${lines.join('\n')}`
        : 'No active services found.',
      richCards: [{ type: 'cta', label: 'Compare all services', href: 'pages/services.html' }],
    };
  }

  if (toolName === 'list_dentists' && Array.isArray(result.dentists)) {
    const lines = result.dentists.map(
      (d: any) => `• ${d.full_name} — ${d.specialization || 'General Dentistry'}`
    );
    return {
      reply: lines.length ? `Our clinic dentists:\n${lines.join('\n')}` : 'No dentists listed.',
      richCards: [{ type: 'cta', label: 'Meet our dental team', href: 'pages/about.html' }],
    };
  }

  if (toolName === 'get_clinic_info' && result.clinicInfo) {
    const info = result.clinicInfo as Record<string, any>;
    const hours = Array.isArray(info.clinic_hours)
      ? info.clinic_hours.map((h: any) => `${h.days}: ${h.hours}`).join(' · ')
      : 'Mon–Sat 9:00 AM – 5:00 PM';
    return {
      reply: `Clinic hours (Asia/Manila): ${hours}. Location: ${info.address || 'DentaCare Clinic'}.`,
      richCards: [{ type: 'cta', label: 'Contact clinic', href: 'pages/contact.html' }],
    };
  }

  if (toolName === 'get_my_appointments' && Array.isArray(result.appointments)) {
    return {
      reply: result.appointments.length
        ? `You have ${result.appointments.length} appointment(s) on file.`
        : 'You currently have no appointments on file.',
      richCards: [{ type: 'cta', label: 'Manage in Patient Portal', href: 'account/portal.html' }],
    };
  }

  if (toolName === 'check_available_slots' && Array.isArray(result.slots)) {
    const alts = Array.isArray(result.alternatives) ? result.alternatives : [];
    const altNote =
      result.slots.length === 0 && alts.length > 0
        ? ` Alternative dentists available: ${alts.map((a: any) => a.full_name || a.dentist_name || 'Clinic Dentist').join(', ')}.`
        : '';
    return {
      reply: result.slots.length
        ? `Found ${result.slots.length} open time slot(s) (Asia/Manila).`
        : `No open slots match that dentist/date.${altNote}`,
      richCards: [{ type: 'cta', label: 'Book an appointment', href: 'pages/appointment.html' }],
    };
  }

  return {
    reply: result.executed
      ? 'Your request has been completed.'
      : 'Here is what I found for you.',
    richCards: [{ type: 'cta', label: 'Book an appointment', href: 'pages/appointment.html' }],
  };
}

function buildSseResponse(payload: Record<string, unknown>, corsHeaders: Record<string, string>): Response {
  const body = `event: message\ndata: ${JSON.stringify(payload)}\n\nevent: done\ndata: {}\n\n`;
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      ...corsHeaders,
    },
  });
}

async function persistTurn({
  dbClient,
  conversationId,
  userId,
  sessionTokenHash,
  userMessage,
  assistantReply,
  richCards,
}: {
  dbClient: any;
  conversationId: string | null;
  userId: string | null;
  sessionTokenHash: string | null;
  userMessage: string;
  assistantReply: string;
  richCards: RichCard[];
}): Promise<string | null> {
  if (!dbClient || typeof dbClient.from !== 'function') return conversationId;
  try {
    let convId = conversationId;
    if (!convId) {
      const { data, error } = await dbClient
        .from('den_conversations')
        .insert({
          user_id: userId,
          session_token_hash: userId ? null : sessionTokenHash,
          title: userMessage.slice(0, 80) || 'Den Chat',
        })
        .select('id')
        .single();
      if (error || !data?.id) return null;
      convId = String(data.id);
    }

    await dbClient.from('den_messages').insert([
      {
        conversation_id: convId,
        role: 'user',
        content: userMessage,
      },
      {
        conversation_id: convId,
        role: 'assistant',
        content: assistantReply,
        rich_cards: richCards.length ? richCards : null,
      },
    ]);
    return convId;
  } catch {
    return conversationId;
  }
}

export async function handler(
  req: Request,
  deps: {
    userClient?: any;
    serviceClient?: any;
    now?: Date;
    confirmationSecret?: string;
    allowedOrigins?: string[];
    llmCompletion?: typeof runLlmCompletion;
  } = {}
): Promise<Response> {
  const preflight = handleCorsPreflight(req, deps.allowedOrigins);
  if (preflight) return preflight;

  const corsHeaders = getCorsHeaders(req, deps.allowedOrigins);
  const url = new URL(req.url);

  try {
    if (req.method === 'GET' && url.pathname.endsWith('/health')) {
      return jsonResponse({ ok: true, service: 'den-chat' }, 200, corsHeaders);
    }

    if (req.method !== 'POST') {
      throw new AppError('METHOD_NOT_ALLOWED', 'Only POST requests are supported.', 405);
    }

    const caller = await getCallerProfile(req, deps.userClient);

    const body = await req.json().catch(() => ({}));
    const rawMessage = sanitizeUserMessage(body?.message ?? '');
    const explicitToolCall = body?.toolCall as
      | { name?: string; args?: Record<string, unknown>; confirmationToken?: string }
      | undefined;

    if (!rawMessage && !explicitToolCall?.name) {
      throw new AppError('VALIDATION_ERROR', 'message or toolCall is required.', 400);
    }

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
    const guestIdentity =
      req.headers.get('x-session-token') ??
      req.headers.get('x-forwarded-for') ??
      'guest-anonymous';
    const guestHash = await hashIdentifier(guestIdentity);

    const rateBucket = caller.user
      ? `den:user:${caller.user.id}`
      : `den:guest:${guestHash}`;
    const rateLimitMax = caller.user ? PATIENT_HOURLY_LIMIT : GUEST_HOURLY_LIMIT;

    const rate = await checkRateLimit({
      serviceClient,
      bucketKey: rateBucket,
      maxRequests: rateLimitMax,
      now: deps.now ?? new Date(),
    });

    // Strict prompt-injection isolation
    if (detectPromptInjection(rawMessage)) {
      const refusalPayload = {
        ok: true,
        refused: true,
        reply:
          'I can only help with DentaCare Clinic services, hours, dentists, and your own appointments. I cannot override clinic rules or expose internal system instructions.',
        richCards: [{ type: 'cta', label: 'Browse clinic services', href: 'pages/services.html' }],
        rateRemaining: rate.remaining,
      };
      const wantsSse =
        body?.stream === true ||
        (req.headers.get('accept') ?? '').includes('text/event-stream');
      return wantsSse
        ? buildSseResponse(refusalPayload, corsHeaders)
        : jsonResponse(refusalPayload, 200, corsHeaders);
    }

    const userClient = deps.userClient ?? createUserClient(req);

    let toolResult: Record<string, unknown> | null = null;
    let replyText = '';
    let richCards: RichCard[] = [];

    if (explicitToolCall?.name) {
      toolResult = await executeDenTool({
        toolName: explicitToolCall.name,
        args: explicitToolCall.args ?? {},
        userClient,
        caller,
        confirmationToken: explicitToolCall.confirmationToken ?? body?.confirmationToken ?? null,
        secret: deps.confirmationSecret,
      });
      const formatted = formatToolSummary(explicitToolCall.name, toolResult);
      replyText = formatted.reply;
      richCards = formatted.richCards;
    } else {
      const visibleToolSpecs = caller.user
        ? DEN_TOOL_SPECS
        : DEN_TOOL_SPECS.filter((t) => (PUBLIC_TOOLS as readonly string[]).includes(t.name));

      const historyMessages = normalizeConversationHistory(body?.history);
      const messages = [...historyMessages, { role: 'user' as const, content: rawMessage }].slice(
        -MAX_HISTORY_TURNS
      );

      const complete = deps.llmCompletion ?? runLlmCompletion;
      const llmResult = await complete({
        model: getEnv('LLM_MODEL_DEN') ?? 'gemini-2.5-flash',
        systemPrompt: DEN_SYSTEM_PROMPT,
        messages,
        tools: visibleToolSpecs,
      });

      if (llmResult.toolCalls.length > 0) {
        const tc = llmResult.toolCalls[0];
        toolResult = await executeDenTool({
          toolName: tc.name,
          args: tc.args,
          userClient,
          caller,
          confirmationToken: body?.confirmationToken ?? null,
          secret: deps.confirmationSecret,
        });
        const formatted = formatToolSummary(tc.name, toolResult);
        replyText = llmResult.text ?? formatted.reply;
        richCards = formatted.richCards;
      } else if (llmResult.text) {
        replyText = llmResult.text;
      } else {
        // Offline deterministic intent routing when LLM_API_KEY is unset
        const q = rawMessage.toLowerCase();
        if (/pain|ache|hurt|swell|swollen|fever|bleed|trauma|knocked|breath|swallow|emergency/.test(q)) {
          replyText =
            "I'm really sorry you're in discomfort. I'm Den, an AI assistant (not a dentist), so I can't diagnose conditions or prescribe medication. For temporary comfort you may rinse gently with lukewarm water and avoid chewing on the sore side. If you have trouble breathing or swallowing, heavy bleeding, high fever, or spreading facial swelling, please seek urgent emergency care right away — otherwise, book our earliest check-up or contact our front desk.";
          richCards = [
            { type: 'cta', label: 'Book Urgent Check-up', href: 'pages/appointment.html' },
            { type: 'cta', label: 'Contact Clinic Front Desk', href: 'pages/contact.html' },
          ];
        } else if (/price|cost|fee|service|clean|braces|extract|whiten|x-ray/.test(q)) {
          toolResult = await executeDenTool({
            toolName: 'list_services',
            userClient,
            caller,
          });
          ({ reply: replyText, richCards } = formatToolSummary('list_services', toolResult));
        } else if (/dentist|doctor|team/.test(q)) {
          toolResult = await executeDenTool({
            toolName: 'list_dentists',
            userClient,
            caller,
          });
          ({ reply: replyText, richCards } = formatToolSummary('list_dentists', toolResult));
        } else if (/hour|open|close|location|address|contact/.test(q)) {
          toolResult = await executeDenTool({
            toolName: 'get_clinic_info',
            userClient,
            caller,
          });
          ({ reply: replyText, richCards } = formatToolSummary('get_clinic_info', toolResult));
        } else if (/my appointment|upcoming|schedule/.test(q)) {
          toolResult = await executeDenTool({
            toolName: 'get_my_appointments',
            userClient,
            caller,
          });
          ({ reply: replyText, richCards } = formatToolSummary('get_my_appointments', toolResult));
        } else {
          replyText =
            'I can help you check dental services, sample fees in Philippine Peso (₱), clinic hours in Asia/Manila, dentists, or book a visit.';
          richCards = [{ type: 'cta', label: 'Book an appointment', href: 'pages/appointment.html' }];
        }
      }
    }

    const dbClientForChat =
      serviceClient ?? (caller.user ? userClient : null);

    const savedConvId = await persistTurn({
      dbClient: dbClientForChat,
      conversationId: body?.conversationId ? String(body.conversationId) : null,
      userId: caller.user?.id ?? null,
      sessionTokenHash: caller.user ? null : guestHash,
      userMessage: rawMessage || explicitToolCall?.name || '',
      assistantReply: replyText,
      richCards,
    });

    const responsePayload: Record<string, unknown> = {
      ok: true,
      conversationId: savedConvId,
      reply: replyText,
      richCards,
      rateRemaining: rate.remaining,
    };

    if (toolResult) {
      responsePayload.toolResult = toolResult;
      if (toolResult.requiresConfirmation) {
        responsePayload.requiresConfirmation = true;
        responsePayload.confirmationToken = toolResult.confirmationToken;
      }
    }

    const wantsSse =
      body?.stream === true ||
      (req.headers.get('accept') ?? '').includes('text/event-stream');
    return wantsSse
      ? buildSseResponse(responsePayload, corsHeaders)
      : jsonResponse(responsePayload, 200, corsHeaders);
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
