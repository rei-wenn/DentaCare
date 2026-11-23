// Dr. Quack (patient mode) — guest/patient role handler for the unified assistant.
// index.ts has already verified the caller, resolved the role (guest or
// patient) and checked that "chat" is an allowed action for it. Guests only
// see public tools; personal tools additionally require a signed-in caller
// inside executePatientTool, and every mutation needs an HMAC confirmation token.
import { AppError } from '../../_shared/errors.ts';
import { runLlmCompletion } from '../../_shared/llm.ts';
import { checkRateLimit, hashIdentifier } from '../../_shared/rate-limit.ts';
import { getEnv } from '../../_shared/supabase.ts';
import {
  MAX_HISTORY_TURNS,
  normalizeConversationHistory,
  persistAssistantTurn,
  sanitizeUserMessage,
  type RichCard,
} from '../conversations.ts';
import type { AssistantContext, AssistantResult } from '../roles.ts';
import { PATIENT_SYSTEM_PROMPT, detectPromptInjection } from './prompt.ts';
import { PATIENT_TOOL_SPECS, executePatientTool } from './tools.ts';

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
      .map((s: any) => `• ${s.name} (~${s.duration_minutes ?? 30} min)`);
    return {
      reply: lines.length
        ? `Here are our dental services (Asia/Manila):\n${lines.join('\n')}\nYour dentist confirms the plan and cost after examining your teeth.`
        : 'No active services found.',
      richCards: [{ type: 'cta', label: 'View all services', href: 'pages/services.html' }],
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


export async function handlePatientRequest(ctx: AssistantContext): Promise<AssistantResult> {
  const { req, body, caller, role, persona, userClient, serviceClient } = ctx;
  if (role !== 'guest' && role !== 'patient') {
    throw new AppError('FORBIDDEN', 'This conversation belongs to the patient assistant.', 403);
  }

  const rawMessage = sanitizeUserMessage(body?.message ?? '');
  const explicitToolCall = body?.toolCall as
    | { name?: string; args?: Record<string, unknown>; confirmationToken?: string }
    | undefined;

  if (!rawMessage && !explicitToolCall?.name) {
    throw new AppError('VALIDATION_ERROR', 'message or toolCall is required.', 400);
  }

  // Tools outside this role's capability list are refused before anything runs.
  if (explicitToolCall?.name && !persona.tools.includes(explicitToolCall.name)) {
    throw new AppError(
      role === 'guest' ? 'FORBIDDEN' : 'UNKNOWN_TOOL',
      role === 'guest'
        ? 'Please sign in to access personal appointment or billing tools.'
        : `Tool "${explicitToolCall.name}" is not available in patient mode.`,
      role === 'guest' ? 403 : 400
    );
  }

  const guestIdentity =
    req.headers.get('x-session-token') ??
    req.headers.get('x-forwarded-for') ??
    'guest-anonymous';
  const guestHash = await hashIdentifier(guestIdentity);

  const rate = await checkRateLimit({
    serviceClient,
    bucketKey: caller.user ? `assistant:${role}:${caller.user.id}` : `assistant:guest:${guestHash}`,
    maxRequests: persona.hourlyLimit,
    now: ctx.now,
  });

  // Strict prompt-injection isolation
  if (detectPromptInjection(rawMessage)) {
    return {
      payload: {
        ok: true,
        refused: true,
        reply:
          'I can only help with DentaCare Clinic services, hours, dentists, and your own appointments. I cannot override clinic rules or expose internal system instructions.',
        richCards: [{ type: 'cta', label: 'Browse clinic services', href: 'pages/services.html' }],
        rateRemaining: rate.remaining,
      },
    };
  }

  let toolResult: Record<string, unknown> | null = null;
  let replyText = '';
  let richCards: RichCard[] = [];

  const runTool = (toolName: string, args: Record<string, unknown> = {}, confirmationToken: string | null = null) =>
    executePatientTool({
      toolName,
      args,
      userClient,
      caller,
      confirmationToken,
      secret: ctx.confirmationSecret,
    });

  if (explicitToolCall?.name) {
    toolResult = await runTool(
      explicitToolCall.name,
      explicitToolCall.args ?? {},
      explicitToolCall.confirmationToken ?? body?.confirmationToken ?? null
    );
    ({ reply: replyText, richCards } = formatToolSummary(explicitToolCall.name, toolResult));
  } else {
    const visibleToolSpecs = PATIENT_TOOL_SPECS.filter((t) => persona.tools.includes(t.name));
    const historyMessages = normalizeConversationHistory(body?.history);
    const messages = [...historyMessages, { role: 'user' as const, content: rawMessage }].slice(
      -MAX_HISTORY_TURNS
    );

    const complete = ctx.llmCompletion ?? runLlmCompletion;
    const llmResult = await complete({
      model: getEnv('LLM_MODEL_PATIENT') ?? getEnv('LLM_MODEL_DEN') ?? 'gemini-2.5-flash',
      systemPrompt: PATIENT_SYSTEM_PROMPT,
      messages,
      tools: visibleToolSpecs,
    });

    if (llmResult.toolCalls.length > 0) {
      const tc = llmResult.toolCalls[0];
      if (!persona.tools.includes(tc.name)) {
        throw new AppError('FORBIDDEN', 'That assistant action is not available for your account.', 403);
      }
      toolResult = await runTool(tc.name, tc.args, body?.confirmationToken ?? null);
      const formatted = formatToolSummary(tc.name, toolResult);
      replyText = llmResult.text ?? formatted.reply;
      richCards = formatted.richCards;
    } else if (llmResult.text) {
      replyText = llmResult.text;
    } else {
      // Offline deterministic intent routing when LLM_API_KEY is unset
      const q = rawMessage.toLowerCase();
      const routed = (toolName: string) => async () => {
        toolResult = await runTool(toolName);
        ({ reply: replyText, richCards } = formatToolSummary(toolName, toolResult));
      };
      if (/pain|ache|hurt|swell|swollen|fever|bleed|trauma|knocked|breath|swallow|emergency/.test(q)) {
        replyText =
          "I'm really sorry you're in discomfort. I'm Dr. Quack, an AI assistant (not a dentist), so I can't diagnose conditions or prescribe medication. For temporary comfort you may rinse gently with lukewarm water and avoid chewing on the sore side. If you have trouble breathing or swallowing, heavy bleeding, high fever, or spreading facial swelling, please seek urgent emergency care right away — otherwise, book our earliest check-up or contact our front desk.";
        richCards = [
          { type: 'cta', label: 'Book Urgent Check-up', href: 'pages/appointment.html' },
          { type: 'cta', label: 'Contact Clinic Front Desk', href: 'pages/contact.html' },
        ];
      } else if (/price|cost|fee|service|clean|braces|extract|whiten|x-ray/.test(q)) {
        await routed('list_services')();
      } else if (/dentist|doctor|team/.test(q)) {
        await routed('list_dentists')();
      } else if (/hour|open|close|location|address|contact/.test(q)) {
        await routed('get_clinic_info')();
      } else if (/my appointment|upcoming|schedule/.test(q)) {
        if (role === 'patient') {
          await routed('get_my_appointments')();
        } else {
          replyText = 'Please log in to see your own appointments. I never share appointment details without a signed-in account.';
          richCards = [{ type: 'cta', label: 'Log in', href: 'account/login.html' }];
        }
      } else {
        replyText =
          'I can help you check dental services, clinic hours in Asia/Manila, dentists, or book a visit.';
        richCards = [{ type: 'cta', label: 'Book an appointment', href: 'pages/appointment.html' }];
      }
    }
  }

  const conversationId = await persistAssistantTurn({
    db: serviceClient ?? (caller.user ? userClient : null),
    conversationId: body?.conversationId,
    owner: {
      role,
      userId: caller.user?.id ?? null,
      sessionTokenHash: caller.user ? null : guestHash,
    },
    userMessage: rawMessage || explicitToolCall?.name || '',
    assistantReply: replyText,
    richCards,
  });

  const payload: Record<string, unknown> = {
    ok: true,
    conversationId,
    reply: replyText,
    richCards,
    rateRemaining: rate.remaining,
  };

  if (toolResult) {
    const result = toolResult as Record<string, unknown>;
    payload.toolResult = result;
    if (result.requiresConfirmation) {
      payload.requiresConfirmation = true;
      payload.confirmationToken = result.confirmationToken;
    }
  }

  return { payload };
}
