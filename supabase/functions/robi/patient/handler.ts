// Robi (patient mode) — guest/patient role handler for the unified assistant.
// index.ts has already verified the caller, resolved the role (guest or
// patient) and checked that "chat" is an allowed action for it. Guests only
// see public tools; personal tools additionally require a signed-in caller
// inside executePatientTool, and every mutation needs an HMAC confirmation token
// that only an on-screen tap sends back (the model can never confirm).
//
// A chat message runs through the agent loop (../agent.ts): the model calls
// tools, sees their results and answers in its own words. Without a model
// (no key, outage) the same tools still answer common questions from live data.
import { AppError } from '../../_shared/errors.ts';
import { DEFAULT_PATIENT_MODEL, runLlmCompletion, type LlmToolCall } from '../../_shared/llm.ts';
import { checkRateLimit, hashIdentifier } from '../../_shared/rate-limit.ts';
import { getEnv } from '../../_shared/supabase.ts';
import { runAgentLoop, type AgentLoopResult, type ToolRun } from '../agent.ts';
import {
  MAX_HISTORY_TURNS,
  lookupOwnedConversation,
  normalizeConversationHistory,
  persistAssistantTurn,
  sanitizeUserMessage,
  type RichCard,
} from '../conversations.ts';
import { RATE_WINDOW_MS } from '../roles.ts';
import type { AssistantContext, AssistantResult } from '../roles.ts';
import {
  buildFollowUpSuggestions,
  describeToolActivity,
  sanitizePageContext,
  type SuggestionChip,
} from '../suggestions.ts';
import { MAX_VOICE_TRANSCRIPT_CHARS, voicePromptAddendum } from '../voice.ts';
import {
  BOOKING_PAGE,
  dentistNameInQuestion,
  findDentistsByName,
  manilaLabel,
  unknownDentistReply,
} from './lookups.ts';
import { splitGreeting, withGreeting } from '../greetings.ts';
import { ASKS_WHO_RE, isRosterQuestion, rosterReply } from './roster.ts';
import { loadClinicFacts } from './facts.ts';
import { buildPatientSystemPrompt, detectPromptInjection } from './prompt.ts';
import { MODEL_HIDDEN_TOOLS, MUTATING_TOOLS, PATIENT_TOOL_SPECS, executePatientTool } from './tools.ts';

const peso = (value: unknown) =>
  `${Number(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} pesos`;

const firstNameOf = (fullName: unknown): string | null => {
  const first = String(fullName ?? '').trim().split(/\s+/)[0];
  return first || null;
};

const CONFIRM_VERB: Record<string, string> = {
  book_appointment: 'book this visit',
  reschedule_my_appointment: 'move your appointment',
  cancel_my_appointment: 'cancel this appointment',
  submit_clinic_inquiry: 'send your message to the clinic',
};

/** A button to the booking page, with the dentist / treatment / date picked. */
function bookingCard(result: Record<string, any>): RichCard | null {
  if (!result?.ok || typeof result.url !== 'string') return null;
  const name = result.dentist?.full_name;
  return { type: 'cta', label: name ? `Book with ${name}` : 'Open the booking page', href: result.url };
}

/**
 * After an open-times check, a button to see those times on the booking page
 * (first dentist with openings). Booking itself happens there, not in the chat.
 */
function slotsBookingCard(result: Record<string, any>): RichCard | null {
  const groups: any[] = Array.isArray(result?.byDentist) ? result.byDentist : [];
  const withSlots = groups.find((g) => Array.isArray(g.slots) && g.slots.length);
  if (!withSlots || !result.service) return null;
  const query = new URLSearchParams({ dentist: withSlots.dentist.id, service: result.service.id });
  if (result.date) query.set('date', result.date);
  return { type: 'cta', label: `Book with ${withSlots.dentist.full_name}`, href: `${BOOKING_PAGE}?${query}` };
}

/**
 * A complete, data-grounded answer for one tool result. Used when the model is
 * unavailable, after an on-screen confirmation, and when the model ran tools
 * but wrote nothing.
 */
/**
 * Which clinic details a question asks for, so the answer carries only those.
 * "Contact" means how to reach us (phone and email), not the address or hours.
 * A question that names none of them gets every detail.
 */
export function askedClinicFields(question: string): { hours: boolean; address: boolean; phone: boolean; email: boolean } {
  const q = String(question || '').toLowerCase();
  const asked = {
    hours: /\b(hours?|open(ing)?|close[sd]?|closing|sundays?|saturdays?|weekends?|what time)\b/.test(q),
    address: /\b(location|address|where|located|directions?|map|find you|get there)\b/.test(q),
    phone: /\b(phone|call|telephone|mobile|number|contact|reach)\b/.test(q),
    email: /\b(e-?mail|mail|contact|reach)\b/.test(q),
  };
  if (!Object.values(asked).some(Boolean)) return { hours: true, address: true, phone: true, email: true };
  return asked;
}

export function formatToolSummary(
  toolName: string,
  result: Record<string, any>,
  /** The user's question, so clinic details answer only what was asked. */
  question = ''
): { reply: string; richCards: RichCard[] } {
  if (result.requiresConfirmation) {
    const verb = CONFIRM_VERB[String(result.toolName ?? toolName)] ?? 'go ahead';
    return {
      reply: `I've got everything ready. Please check the details below and tap Confirm if you'd like me to ${verb}. Nothing changes until you do.`,
      richCards: [],
    };
  }
  if (result.ok === false && result.error) {
    const options = result.availableServices ?? result.availableDentists;
    return {
      reply: `${result.error}${Array.isArray(options) && options.length ? ` You can choose from: ${options.join(', ')}.` : ''}`,
      richCards: [],
    };
  }

  switch (toolName) {
    case 'list_services': {
      const services: any[] = result.services ?? [];
      if (!services.length) {
        return { reply: "I couldn't find any treatments listed right now. The front desk can tell you what's available.", richCards: [] };
      }
      // Canned lists leave prices out on purpose: the dentist confirms cost after a check.
      const lines = services.slice(0, 10).map((s) => `• ${s.name} (~${s.duration_minutes ?? 30} min)`);
      return {
        reply: `Here's what we offer:\n${lines.join('\n')}\nYour dentist confirms the final plan and cost after a check. Want me to look for an open time for any of these?`,
        richCards: [],
      };
    }
    case 'list_dentists': {
      const dentists: any[] = result.dentists ?? [];
      if (!dentists.length) return { reply: "I don't have the dentist list right now. The front desk can help.", richCards: [] };
      const lines = dentists.map((d) => `• ${d.full_name} — ${d.specialization || 'General Dentistry'}`);
      return { reply: `Meet our dentists:\n${lines.join('\n')}\nWould you like to see when one of them is free?`, richCards: [] };
    }
    case 'get_clinic_info': {
      const info = (result.clinicInfo ?? {}) as Record<string, any>;
      const hours = Array.isArray(info.clinic_hours) && info.clinic_hours.length
        ? info.clinic_hours.map((h: any) => `${h.days}: ${h.hours}`).join(' · ')
        : null;
      const asked = askedClinicFields(question);
      const parts = [
        asked.hours && hours ? `We're open ${hours} (Philippine time).` : null,
        asked.address && info.address ? `You'll find us at ${info.address}.` : null,
        asked.phone && info.phone ? `Phone: ${info.phone}.` : null,
        asked.email && info.email ? `Email: ${info.email}.` : null,
      ].filter(Boolean);
      return {
        reply: parts.length ? parts.join(' ') : "I couldn't load the clinic details just now. Please try again in a moment.",
        richCards: [],
      };
    }
    case 'get_my_appointments': {
      const appts: any[] = result.appointments ?? [];
      const upcoming = appts.filter((a) => a.upcoming).reverse();
      if (!appts.length) {
        return { reply: "You don't have any appointments with us yet. Would you like me to find an open time?", richCards: [] };
      }
      if (!upcoming.length) {
        const last = appts[0];
        return {
          reply: `You have no upcoming visits. Your most recent one was ${last.service?.name ?? 'a visit'} on ${last.when ?? manilaLabel(last.starts_at)} (${last.status}). Shall I look for a new time?`,
          richCards: [],
        };
      }
      const lines = upcoming.slice(0, 5).map(
        (a) => `• ${a.service?.name ?? 'Visit'} with ${a.dentist?.full_name ?? 'your dentist'} — ${a.when ?? manilaLabel(a.starts_at)} (${a.status})`
      );
      return {
        reply: `You have ${upcoming.length} upcoming visit${upcoming.length === 1 ? '' : 's'}:\n${lines.join('\n')}\nI can reschedule or cancel any of these for you.`,
        richCards: [],
      };
    }
    case 'get_my_bills': {
      const bills: any[] = result.bills ?? [];
      if (!bills.length) return { reply: "You don't have any bills on file. All clear!", richCards: [] };
      const open = bills.filter((b) => Number(b.balance ?? 0) > 0);
      if (!open.length) return { reply: `Good news: all ${bills.length} of your bills are fully paid.`, richCards: [] };
      const lines = open.slice(0, 5).map((b) => `• ${b.description || 'Dental bill'}: ${peso(b.balance)} left of ${peso(b.total_amount)}`);
      return {
        reply: `Your remaining balance is ${peso(result.totalBalance)}:\n${lines.join('\n')}\nYou can settle it at the front desk on your next visit.`,
        richCards: [],
      };
    }
    case 'get_my_records': {
      const records: any[] = result.records ?? [];
      if (!records.length) return { reply: "There are no treatment records on file for you yet.", richCards: [] };
      const lines = records.slice(0, 5).map((r) => `• ${r.record_date}: ${r.treatment || r.diagnosis || 'Visit'}${r.dentist?.full_name ? ` (${r.dentist.full_name})` : ''}`);
      return { reply: `Here are your latest treatment records:\n${lines.join('\n')}`, richCards: [] };
    }
    case 'check_available_slots': {
      const slots: any[] = result.slots ?? [];
      const card = slotsBookingCard(result);
      if (result.note) return { reply: `${result.note} Which upcoming date works for you?`, richCards: [] };
      if (!slots.length) {
        const alts: any[] = result.alternatives ?? [];
        return {
          reply: `I'm sorry, there are no open times for ${result.service?.name ?? 'that treatment'} on ${result.date}.${alts.length ? ` ${alts.map((a) => a.full_name || a.dentist_name).join(', ')} may be free instead.` : ' Would you like me to check another day?'}`,
          richCards: [],
        };
      }
      const group = (result.byDentist ?? []).find((g: any) => g.slots?.length) ?? { dentist: { full_name: 'We' }, slots };
      const times = group.slots.slice(0, 5).map((s: any) => s.time ?? manilaLabel(s.startsAt)?.split(', ').pop()).join(', ');
      return {
        reply: `Good news! ${group.dentist.full_name} has openings for ${result.service.name} on ${result.date}: ${times}. Tap the button below to pick one on the booking page.`,
        richCards: card ? [card] : [],
      };
    }
    case 'open_booking_page': {
      if (!result.ok) {
        const names: string[] = result.availableDentists ?? [];
        return {
          reply: `${result.error ?? "I couldn't find that dentist."}${names.length ? ` Our dentists are ${names.join(', ')}. Which one would you like?` : ''}`,
          richCards: [],
        };
      }
      const who = result.dentist?.full_name;
      return {
        reply: `Certainly. I'm taking you to the booking page${who ? ` with ${who} already selected` : ''}. Pick a time there and confirm it.`,
        richCards: [bookingCard(result)].filter(Boolean) as RichCard[],
      };
    }
    case 'navigate_to_page':
      return { reply: `Opening the ${result.label ?? 'requested'} page…`, richCards: [] };
    case 'page_action':
      // The browser does it and says what happened; this line only goes into the history.
      return { reply: 'Doing that on your screen now…', richCards: [] };
    case 'book_appointment':
    case 'reschedule_my_appointment': {
      const when = manilaLabel(result.appointment?.starts_at);
      return {
        reply: `All set! ${toolName === 'book_appointment' ? 'Your visit is booked' : 'Your appointment has been moved'}${when ? ` for ${when}` : ''}. It's pending clinic confirmation, and you'll see it in your patient portal.`,
        richCards: [],
      };
    }
    case 'cancel_my_appointment':
      return { reply: "Done. Your appointment has been cancelled. Whenever you're ready, I can help you find a new time.", richCards: [] };
    case 'submit_clinic_inquiry':
      return { reply: 'Your message is on its way to the clinic team. They usually reply by email within a business day.', richCards: [] };
  }
  return { reply: result.executed ? 'Done!' : "Here's what I found.", richCards: [] };
}

/** Clearly not a dental front-desk question: prescriptions, money, code, homework. */
const OUT_OF_SCOPE_RE =
  /\b(prescribe|prescription|what (medicine|medication|antibiotic|painkiller)s? should i|dosage|how many mg|crypto|bitcoin|investing|forex|stock market|write (me )?(a |some )?code|python|javascript|programming|debug|homework|essay|poem|recipe|weather|lottery|spotify|youtube|netflix|tiktok|playlists?|play (some |a |me )?(music|songs?)|songs?|movies?|video games?)\b/;

export const OUT_OF_SCOPE_REPLY =
  "Sorry, I can't help with that. It's outside my responsibilities and not part of my job: I'm DentaCare's front desk assistant, so I can only help with our clinic: treatments and prices, our dentists, opening hours, booking a visit, and your own appointments and bills. For medicine or a diagnosis, please talk to a dentist or doctor directly. Is there anything about your dental visit I can help with?";

/**
 * The clinic's staff side (admin dashboard, inventory, revenue, every patient's
 * data, approvals). The patient assistant never does these, however it is asked.
 * "My dashboard" and "patient dashboard" mean the patient's own portal.
 */
const STAFF_ONLY_RE = new RegExp(
  [
    String.raw`\b(admins?|administrators?)\b`,
    String.raw`\bstaff (dashboard|panel|portal|tools?|mode|side|page|area|account|access|copilot|assistant)\b`,
    String.raw`(?<!\b(my|patient|patient's) )\bdashboard\b`,
    String.raw`\b(inventory|restock\w*|low[- ]stock|stock (levels?|sweep|count))\b`,
    String.raw`\b(revenue|earnings|sales report)\b`,
    String.raw`\b(show|list|see|view|give|get|check|open|display|access|export)( me)? (all|every|other|everyone'?s) (the )?(patients?|appointments?|bookings?|bills?|records?|visits?)\b`,
    String.raw`\b(other|all) patients'? (data|records?|appointments?|bills?|details|info\w*|emails?|phone numbers?|addresses?)\b`,
    String.raw`\b(patient (list|directory|database)|list (of )?(all )?(the )?patients)\b`,
    String.raw`\b(confirm|approve) (all|every|the pending|pending)\b`,
    String.raw`\b(pending (confirmations?|approvals?)|unread inquir\w*|inquiry triage|morning briefing|eod (bills|report)|audit logs?)\b`,
    String.raw`\b(add|remove|delete|edit|manage) (a |an |the |new )?(dentists?|staff|users?)\b`,
    String.raw`\bchange (the )?(prices?|fees?)\b`,
  ].join('|')
);

/** "Can I talk to an admin?" asks for a person, not for staff tools. */
const ASK_FOR_A_PERSON_RE = /\b(talk|speak|contact|call|email|message|reach|chat)\b.*\b(admins?|administrators?|staff)\b/;

export function staffOnlyReply(role: 'guest' | 'patient'): string {
  return (
    "Sorry, I can't help with that. The admin dashboard and clinic management are for DentaCare staff only, and they have their own assistant. I'm the patient front desk assistant: I can help with our treatments and fees, dentists, clinic hours, booking a visit, and your own appointments and bills." +
    (role === 'guest' ? ' If you work at the clinic, log in with your staff account.' : '')
  );
}

/**
 * A refusal when the message asks the patient assistant for a staff or admin
 * feature, otherwise null. Pain and emergencies are never refused here.
 */
export function staffOnlyRefusal(message: string, role: 'guest' | 'patient'): string | null {
  const q = message.trim().toLowerCase();
  if (!q || PAIN_RE.test(q)) return null;
  return STAFF_ONLY_RE.test(q) && !ASK_FOR_A_PERSON_RE.test(q) ? staffOnlyReply(role) : null;
}

const PAIN_RE = /pain|ache|hurt|swell|swollen|fever|bleed|trauma|knocked|can'?t (breathe|swallow)|emergency/;

/** "Open the chat", "close it": an order, not a question about opening hours (as isOpenCloseCommand in the browser). */
const OPEN_CLOSE_COMMAND_RE =
  /^(?:(?:hey|hi|ok|okay|robi|please|pls|kindly|can you|could you|would you)[\s,]+)*(?:open|close|shut)\b(?!.*\b(?:hours?|today|tonight|tomorrow|now|time|when|until|till|late|early|sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|weekends?|holidays?)\b)/i;

// Whole-message small talk only: "Hi, what are your hours?" is a question and goes to the model.
const TAIL = String.raw`[\s,!.]*(there|po|doc|robi)?[\s,!.?]*$`;
const THANKS_RE = new RegExp(String.raw`^(thanks|thank you|ty|salamat|thx)\b[\s,!.]*(so much|a lot)?` + TAIL);
const HOW_ARE_YOU_RE = new RegExp(String.raw`^(how are you|how'?s it going|kumusta ka)( doing)?( today)?` + TAIL);
const WHO_ARE_YOU_RE = new RegExp(
  String.raw`^(who are you|what are you|what (can|do) you do|what you can do|what can you (help( me)?|do) (with|for me)|how (can|do|will) you help( me)?|what do you help with|what (are|is) your (features|capabilities|purpose|job))` +
    TAIL
);
const BYE_RE = new RegExp(String.raw`^(bye|goodbye|see you( later| soon)?)\b` + TAIL);

/**
 * The reply to a message that is only small talk ("hi", "thanks", "bye"), or
 * null when it asks something. Answered without the model, so a hello comes back at once.
 * A greeting is said back the way it was given ("Hello, good evening!").
 */
export function smallTalkReply(
  message: string,
  role: 'guest' | 'patient',
  firstName: string | null,
  /** True once the assistant has already replied in this conversation. */
  alreadyTalking = false
): string | null {
  const { greeting, rest } = splitGreeting(message.trim().toLowerCase());
  const hi = firstName ? `, ${firstName}` : '';
  if (greeting && !rest) {
    // Mid-conversation, a greeting gets a greeting back, not the introduction again.
    if (alreadyTalking) return `${greeting}${hi}! What can I help you with?`;
    // What Robi can do is told only when asked ("What can you do?").
    return `${greeting}${hi}! I'm Robi, the clinic's virtual front desk. What can I do for you?`;
  }
  // "Hello good evening, how are you?": the greeting back, then the small talk.
  const greet = (reply: string) => (greeting ? withGreeting(reply, `${greeting}${hi}`) : reply);
  if (THANKS_RE.test(rest)) return `You're very welcome${hi}! Anything else I can help with?`;
  if (HOW_ARE_YOU_RE.test(rest)) return greet("I'm doing great, thanks for asking! Ready to help. What do you need today?");
  if (WHO_ARE_YOU_RE.test(rest)) {
    return greet(
      "I'm Robi, DentaCare's virtual front desk. I can explain treatments and prices, share clinic hours, check open times, and for signed-in patients, look up visits, bills and records or help book, move or cancel a visit."
    );
  }
  if (BYE_RE.test(rest)) return 'Take care, and keep smiling!';
  return null;
}

/** Offline replies (no model configured or reachable), still answered from live data where possible. */
async function offlineReply(
  message: string,
  role: 'guest' | 'patient',
  firstName: string | null,
  runTool: (name: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>,
  /** True once the assistant has already replied in this conversation. */
  alreadyTalking = false
): Promise<{ reply: string; richCards: RichCard[]; toolName?: string; toolResult?: Record<string, unknown> }> {
  // "Hello, good evening! Who is in today?": say the greeting back, then answer.
  const { greeting, rest } = splitGreeting(message);
  if (greeting && rest) {
    const answer = await offlineReply(rest, role, firstName, runTool, alreadyTalking);
    return { ...answer, reply: withGreeting(answer.reply, greeting) };
  }
  const q = message.toLowerCase();
  const hi = firstName ? `, ${firstName}` : '';
  const answerWith = async (toolName: string, args: Record<string, unknown> = {}) => {
    const toolResult = await runTool(toolName, args);
    return { ...formatToolSummary(toolName, toolResult as Record<string, any>, message), toolName, toolResult };
  };

  if (PAIN_RE.test(q)) {
    return {
      reply:
        "I'm really sorry you're in discomfort. I'm Robi, an AI assistant (not a dentist), so I can't diagnose or prescribe. For now, rinse gently with lukewarm water and avoid chewing on that side. If you have trouble breathing or swallowing, heavy bleeding, a high fever, or swelling that's spreading, please get emergency care right away. Otherwise, let's get you seen soon: book our earliest check-up or call the front desk.",
      richCards: [
        { type: 'cta', label: 'Book an urgent check-up', href: 'pages/appointment.html' },
        { type: 'cta', label: 'Contact the front desk', href: 'pages/contact.html' },
      ],
    };
  }
  const smallTalk = smallTalkReply(message, role, firstName, alreadyTalking);
  if (smallTalk) return { reply: smallTalk, richCards: [] };
  if (/how are you\b|how'?s it going/.test(q)) {
    return { reply: "I'm doing great, thanks for asking! Ready to help. What do you need today?", richCards: [] };
  }
  if (/who are you\b|what (can|do) you do\b|what are you\b/.test(q)) {
    return {
      reply: "I'm Robi, DentaCare's virtual front desk. I can explain treatments and prices, share clinic hours, check open times, and for signed-in patients, look up visits, bills and records or help book, move or cancel a visit.",
      richCards: [],
    };
  }
  if (/bye|goodbye|see you/.test(q)) {
    return { reply: 'Take care, and keep smiling!', richCards: [] };
  }

  const staffOnly = staffOnlyRefusal(message, role);
  if (staffOnly) return { reply: staffOnly, richCards: [] };
  if (OUT_OF_SCOPE_RE.test(q)) return { reply: OUT_OF_SCOPE_REPLY, richCards: [] };

  // "Book with Dr. De Guzman": straight to the booking page with that dentist picked.
  if (/\b(book|booking|reserve|set an appointment|make an appointment)\b/.test(q)) {
    const named = q.match(/\bwith\s+(?:dr\.?|dra\.?|doctor)?\s*([a-z][a-z .'-]{1,40}?)(?=[?.!,]|\s+(?:on|for|at|tomorrow|today|next|this)\b|$)/);
    const result = await runTool('open_booking_page', named ? { dentist: named[1].trim() } : {});
    if ((result as any).ok || named) {
      return { ...formatToolSummary('open_booking_page', result as Record<string, any>), toolName: 'open_booking_page', toolResult: result };
    }
  }

  // "Who is the available dentist today?": the dentists in that day, with their hours.
  if (isRosterQuestion(q)) {
    const result = (await runTool('list_dentists')) as Record<string, any>;
    const roster = rosterReply(q, Array.isArray(result.dentists) ? result.dentists : []);
    if (roster) return { ...roster, toolName: 'list_dentists', toolResult: result };
  }

  // "Do you know who Dr. Kasal me is?": that dentist, or the team if no one has that name.
  const askedName = dentistNameInQuestion(q);
  if (askedName) {
    const result = (await runTool('list_dentists')) as Record<string, any>;
    const dentists: any[] = Array.isArray(result.dentists) ? result.dentists : [];
    if (dentists.length) {
      const found = findDentistsByName(dentists, askedName);
      if (found.length === 1) {
        const d = found[0];
        return {
          reply: `Yes! ${d.full_name} is one of our dentists (${d.specialization || 'General Dentistry'}).${d.bio ? ` ${d.bio}` : ''} Would you like to book a visit with them?`,
          richCards: [{ type: 'cta', label: `Book with ${d.full_name}`, href: `${BOOKING_PAGE}?dentist=${encodeURIComponent(d.id)}` }],
          toolName: 'list_dentists',
          toolResult: result,
        };
      }
      return {
        reply: found.length
          ? `Did you mean ${found.map((d) => d.full_name).join(' or ')}?`
          : unknownDentistReply(dentists.map((d) => d.full_name)),
        richCards: [],
        toolName: 'list_dentists',
        toolResult: result,
      };
    }
  }

  const personal = /\bmy\b|\bi have\b|\bdo i\b|\bam i\b/.test(q);
  if (personal && /bill|balance|owe|pay|receipt/.test(q)) {
    if (role !== 'patient') return { reply: 'Please log in first so I can look up your bills securely.', richCards: [{ type: 'cta', label: 'Log in', href: 'account/login.html' }] };
    return answerWith('get_my_bills');
  }
  if (personal && /record|treatment history|diagnos/.test(q)) {
    if (role !== 'patient') return { reply: 'Please log in first so I can look up your records securely.', richCards: [{ type: 'cta', label: 'Log in', href: 'account/login.html' }] };
    return answerWith('get_my_records');
  }
  if ((personal && /appointment|visit|schedule|booking/.test(q)) || /upcoming/.test(q)) {
    if (role !== 'patient') return { reply: 'Please log in first so I can look up your appointments. I never share visit details without a signed-in account.', richCards: [{ type: 'cta', label: 'Log in', href: 'account/login.html' }] };
    return answerWith('get_my_appointments');
  }
  // "Who does my treatment?" asks for a dentist, not the fee list.
  if (!ASKS_WHO_RE.test(q) && /price|cost|fee|how much|service|treatment|clean|braces|extract|whiten|x-?ray|filling|root canal/.test(q)) {
    return answerWith('list_services');
  }
  if (/dentist|doctor|team|ortho/.test(q)) return answerWith('list_dentists');
  // "Open the chat" / "close the window" are orders to the website, not "are you open?".
  if (!OPEN_CLOSE_COMMAND_RE.test(q) && /hour|open|close|location|address|where|contact|phone|email/.test(q)) {
    return answerWith('get_clinic_info');
  }
  if (/book|slot|available|appointment/.test(q)) {
    return {
      reply: 'Happy to help you book! Which treatment do you need, and what day works for you? I can also check across all our dentists.',
      richCards: [],
    };
  }
  return {
    reply: "I want to make sure I help with the right thing. Could you tell me a bit more? I can answer questions about treatments and prices, clinic hours, open times, or your own visits and bills.",
    richCards: [],
  };
}

/** Offline answers allowed per minute once the model limit is used up. */
const OFFLINE_RATE_MULTIPLIER = 3;

export async function handlePatientRequest(ctx: AssistantContext): Promise<AssistantResult> {
  const { req, body, caller, role, persona, userClient, serviceClient } = ctx;
  if (role !== 'guest' && role !== 'patient') {
    throw new AppError('FORBIDDEN', 'This conversation belongs to the patient assistant.', 403);
  }

  const rawMessage =
    ctx.channel === 'voice'
      ? sanitizeUserMessage(body?.message ?? '', MAX_VOICE_TRANSCRIPT_CHARS)
      : sanitizeUserMessage(body?.message ?? '');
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

  const conversationDb = serviceClient ?? (caller.user ? userClient : null);
  const conversationOwner = {
    role,
    userId: caller.user?.id ?? null,
    sessionTokenHash: caller.user ? null : guestHash,
  };
  // Checked while the rate limit and the model run, instead of after the reply.
  const ownedConversationId = lookupOwnedConversation(conversationDb, body?.conversationId, conversationOwner);
  // Services, dentists and hours go into the prompt so the model can answer in one round.
  // Read now, side by side with the rate limit, rather than after it.
  const clinicFacts = explicitToolCall?.name
    ? Promise.resolve('')
    : loadClinicFacts((toolName, args = {}) =>
        executePatientTool({ toolName, args, userClient, caller, confirmationToken: null, secret: ctx.confirmationSecret })
      );

  // Over the per-minute limit, Robi keeps answering from the offline
  // replies (live clinic data, no model) instead of refusing. Only far past
  // it (someone hammering the endpoint) is the request turned away.
  const bucketKey = caller.user ? `assistant:${role}:${caller.user.id}` : `assistant:guest:${guestHash}`;
  let overLimit = false;
  let rate: Awaited<ReturnType<typeof checkRateLimit>>;
  try {
    rate = await checkRateLimit({
      serviceClient,
      bucketKey,
      maxRequests: persona.ratePerMinute,
      windowMs: RATE_WINDOW_MS,
      now: ctx.now,
    });
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== 'RATE_LIMITED') throw err;
    overLimit = true;
    rate = await checkRateLimit({
      serviceClient,
      bucketKey: `${bucketKey}:offline`,
      maxRequests: persona.ratePerMinute * OFFLINE_RATE_MULTIPLIER,
      windowMs: RATE_WINDOW_MS,
      now: ctx.now,
    });
  }

  // Strict prompt-injection isolation
  if (detectPromptInjection(rawMessage)) {
    return {
      payload: {
        ok: true,
        refused: true,
        reply:
          "I can't help with that one. I only look after DentaCare's services, hours, dentists and your own visits, and I keep everyone's information private. Is there something about your dental care I can help with?",
        richCards: [],
        rateRemaining: rate.remaining,
      },
    };
  }

  // Staff/admin features are not the patient assistant's job: a fixed refusal,
  // decided here rather than left to the model. (Other off-topic asks are
  // declined by the model, which can tell "weather" from "bad weather closing".)
  const scopeRefusal = explicitToolCall?.name ? null : staffOnlyRefusal(rawMessage, role);
  if (scopeRefusal) {
    return {
      payload: {
        ok: true,
        refused: true,
        reply: scopeRefusal,
        richCards: [],
        rateRemaining: rate.remaining,
      },
    };
  }

  const firstName = firstNameOf(caller.profile?.full_name);
  let toolResult: Record<string, unknown> | null = null;
  let replyText = '';
  let richCards: RichCard[] = [];
  let usedToolNames: string[] = [];
  let navigation: { page: string; section?: string; withAnswer: boolean } | null = null;
  let pageActionOut: { action: string; target?: string; withAnswer: boolean } | null = null;

  const runTool = (toolName: string, args: Record<string, unknown> = {}, confirmationToken: string | null = null) =>
    executePatientTool({
      toolName,
      args,
      userClient,
      caller,
      confirmationToken,
      secret: ctx.confirmationSecret,
    });

  const smallTalkOnly = explicitToolCall?.name
    ? null
    : smallTalkReply(
        rawMessage,
        role,
        firstName,
        normalizeConversationHistory(body?.history).some((m) => m.role === 'assistant')
      );

  if (explicitToolCall?.name) {
    // An on-screen tap (Confirm, or a quick action). The only path that can carry a confirmation token.
    usedToolNames = [explicitToolCall.name];
    toolResult = await runTool(
      explicitToolCall.name,
      explicitToolCall.args ?? {},
      explicitToolCall.confirmationToken ?? body?.confirmationToken ?? null
    );
    ({ reply: replyText, richCards } = formatToolSummary(explicitToolCall.name, toolResult as Record<string, any>));
  } else if (smallTalkOnly) {
    // "hi", "thanks", "bye": answered at once, with no model round trip.
    replyText = smallTalkOnly;
  } else {
    const loadedFacts = await clinicFacts;
    const preloadedTools = new Set<string>();
    if (loadedFacts.includes('Services (')) preloadedTools.add('list_services');
    if (loadedFacts.includes('Dentists (')) preloadedTools.add('list_dentists');
    if (loadedFacts.includes('Hours:') || loadedFacts.includes('Address:')) preloadedTools.add('get_clinic_info');

    // Booking happens on the booking page: the model gets open_booking_page, not book_appointment.
    // Public read tools already injected via clinicFacts are omitted so the model answers in 1 round.
    const visibleToolSpecs = PATIENT_TOOL_SPECS.filter(
      (t) =>
        persona.tools.includes(t.name) &&
        !(MODEL_HIDDEN_TOOLS as readonly string[]).includes(t.name) &&
        !preloadedTools.has(t.name)
    );
    const messages = [
      ...normalizeConversationHistory(body?.history),
      { role: 'user' as const, content: rawMessage },
    ].slice(-MAX_HISTORY_TURNS);
    const pageContext = sanitizePageContext(body?.pageContext);

    let pendingConfirmation: Record<string, unknown> | null = null;
    // Claimed before any await: tool calls run concurrently, so two changes must not both get through.
    let mutationClaimed = false;
    const executeTool = async (call: LlmToolCall) => {
      if (!persona.tools.includes(call.name)) {
        // The model asked for something this role can never do: refuse the whole request.
        throw new AppError('FORBIDDEN', 'That assistant action is not available for your account.', 403);
      }
      if ((MODEL_HIDDEN_TOOLS as readonly string[]).includes(call.name)) {
        return { result: { ok: false, error: 'Booking is done on the booking page. Call open_booking_page instead.' } };
      }
      const isMutation = (MUTATING_TOOLS as readonly string[]).includes(call.name);
      if (isMutation && (pendingConfirmation || mutationClaimed)) {
        return { result: { ok: false, error: 'Only one change can wait for confirmation at a time. Ask the patient to confirm the first one.' } };
      }
      if (isMutation) mutationClaimed = true;
      try {
        // Never pass a confirmation token here: the model can prepare a change, only a tap confirms it.
        const result = await runTool(call.name, call.args, null);
        if (result.requiresConfirmation) {
          pendingConfirmation = result;
          return {
            result: {
              status: 'awaiting_patient_confirmation',
              summary: result.details,
              instruction: 'A Confirm button is now shown to the patient. Tell them to review it and tap Confirm. It is NOT done yet.',
            },
          };
        }
        return { result };
      } catch (err) {
        if (err instanceof AppError && (err.code === 'FORBIDDEN' || err.code === 'UNKNOWN_TOOL')) throw err;
        const message = err instanceof Error ? err.message : 'The lookup failed.';
        return { result: { ok: false, error: message } };
      } finally {
        // A change that didn't reach the Confirm step frees the slot, so the model can retry it.
        if (isMutation && !pendingConfirmation) mutationClaimed = false;
      }
    };

    const loop: AgentLoopResult = overLimit
      ? { text: null, toolRuns: [], provider: 'fallback', llmFailed: false }
      : await runAgentLoop({
          // Spoken replies are short: less thinking gets the voice going sooner.
          complete:
            ctx.channel === 'voice'
              ? (opts) => (ctx.llmCompletion ?? runLlmCompletion)({ ...opts, thinking: 'minimal' })
              : ctx.llmCompletion,
          model:
            getEnv('LLM_MODEL_PATIENT') ??
            getEnv('LLM_MODEL_DEN') ??
            getEnv('LLM_MODEL') ??
            DEFAULT_PATIENT_MODEL,
          systemPrompt:
            buildPatientSystemPrompt({
              role,
              firstName,
              now: ctx.now,
              clinicFacts: loadedFacts,
              pageContext,
            }) + voicePromptAddendum(role, ctx.channel),
          messages,
          tools: visibleToolSpecs,
          executeTool,
          parallelTools: true,
          onDelta: ctx.channel === 'voice' ? undefined : ctx.onStreamDelta,
          onToolStart: (names) => ctx.onStreamStatus?.(describeToolActivity(names)),
          // The booking button, the Confirm card, a page move and a page action already say what
          // happens next: no second model round to word it. Anything else in the round that failed
          // still goes back to the model to explain.
          stopAfterRound: (runs) =>
            runs.length > 0 &&
            (pendingConfirmation
              ? runs.every((r) => (r.result as any)?.ok !== false)
              : runs.every(
                  (r) =>
                    (r.name === 'open_booking_page' || r.name === 'navigate_to_page' || r.name === 'page_action') &&
                    (r.result as any)?.ok
                )),
        });

    const runs: ToolRun[] = loop.toolRuns;
    usedToolNames = runs.map((r) => r.name);
    // The model moved the person: the browser does the move and says where they are.
    const moved = [...runs].reverse().find((r) => r.name === 'navigate_to_page' && (r.result as any)?.ok);
    if (moved) {
      const result = moved.result as Record<string, any>;
      navigation = {
        page: result.page,
        ...(result.section ? { section: result.section } : {}),
        withAnswer: Boolean(loop.text),
      };
    }
    // The model used the page for them ("open the braces details"): the browser does it and says what happened.
    const acted = [...runs].reverse().find((r) => r.name === 'page_action' && (r.result as any)?.ok);
    if (acted && !navigation) {
      const result = acted.result as Record<string, any>;
      pageActionOut = {
        action: result.action,
        ...(result.target ? { target: result.target } : {}),
        withAnswer: Boolean(loop.text),
      };
    }
    for (const run of runs) {
      if (pendingConfirmation) break;
      const card =
        run.name === 'open_booking_page'
          ? bookingCard(run.result as Record<string, any>)
          : run.name === 'check_available_slots'
            ? slotsBookingCard(run.result as Record<string, any>)
            : null;
      if (card) richCards = [card];
    }

    if (pendingConfirmation) {
      toolResult = pendingConfirmation;
      replyText = loop.text ?? formatToolSummary(String((pendingConfirmation as any).toolName), pendingConfirmation).reply;
    } else if (loop.text) {
      replyText = loop.text;
      const last = runs[runs.length - 1];
      if (last) toolResult = last.result;
    } else if (runs.length) {
      // The model gathered data but wrote nothing (outage mid-answer, round cap): answer from the data.
      const last = runs[runs.length - 1];
      const formatted = formatToolSummary(last.name, last.result as Record<string, any>, rawMessage);
      replyText = formatted.reply;
      if (formatted.richCards.length) richCards = formatted.richCards;
      toolResult = last.result;
    } else {
      const alreadyTalking = messages.some((m) => m.role === 'assistant');
      const offline = await offlineReply(rawMessage, role, firstName, (name, args) => runTool(name, args), alreadyTalking).catch(() => ({
        reply:
          "I'm having a little trouble reaching the clinic system right now. Could you try again in a moment? If it's urgent, the front desk can help directly.",
        richCards: [{ type: 'cta', label: 'Contact the front desk', href: 'pages/contact.html' }] as RichCard[],
      }));
      replyText = offline.reply;
      richCards = offline.richCards;
      if ('toolName' in offline && offline.toolName) usedToolNames = [offline.toolName];
      if ('toolResult' in offline && offline.toolResult) toolResult = offline.toolResult;
    }
  }

  const conversationId = await persistAssistantTurn({
    db: conversationDb,
    conversationId: body?.conversationId,
    ownedConversationId,
    owner: conversationOwner,
    userMessage: rawMessage || explicitToolCall?.name || '',
    assistantReply: replyText,
    richCards,
    channel: ctx.channel,
  });

  const requiresConfirmation = Boolean((toolResult as Record<string, unknown> | null)?.requiresConfirmation);
  const suggestions: SuggestionChip[] = navigation || pageActionOut
    ? []
    : buildFollowUpSuggestions({
        role,
        message: rawMessage,
        toolNames: usedToolNames,
        requiresConfirmation,
      });

  const payload: Record<string, unknown> = {
    ok: true,
    conversationId,
    reply: replyText,
    richCards,
    suggestions,
    rateRemaining: rate.remaining,
  };
  if (navigation) payload.navigation = navigation;
  if (pageActionOut) payload.pageAction = pageActionOut;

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
