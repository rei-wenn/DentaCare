import type { CallerContext } from '../../_shared/auth.ts';
import { AppError } from '../../_shared/errors.ts';
import type { LlmToolSpec } from '../../_shared/llm.ts';
import { getEnv } from '../../_shared/supabase.ts';
import { bookingPageLink, checkSlots, describePendingAction, manilaLabel } from './lookups.ts';

export const PUBLIC_TOOLS = [
  'list_services',
  'list_dentists',
  'get_clinic_info',
  'check_available_slots',
  'open_booking_page',
  'submit_clinic_inquiry',
  'navigate_to_page',
  'page_action',
] as const;

/**
 * Things Robi can do on the public website for the person, on their own
 * screen (the browser does them: frontend/assets/js/components/dr-quack-actions.js,
 * PAGE_ACTIONS). Only what anyone could do with a tap; never a booking,
 * confirmation, message, payment or cancellation, and never clinic data.
 * Staff mode never has this tool.
 */
export const PAGE_ACTIONS: Readonly<Record<string, string>> = Object.freeze({
  open_service: "open a treatment's details window (target: the treatment, e.g. \"braces\")",
  close: 'close the window open on top (treatment details, photo viewer)',
  show_dentists: 'bring the dentists into view',
  show_dentist: 'show one dentist (target: their name, e.g. "Dr. Casalme")',
  show_services: 'bring the treatments into view',
  search_services: 'filter the treatment list on the Services page (target: the words)',
  clear_search: "clear the Services page's search",
  sort_services: 'sort the treatment list (target: "duration" or "popular")',
  open_photo: 'open the clinic photos on the About page (target, optional: "reception", "treatment room", "sterilization")',
  next_photo: 'the next clinic photo, while the photo viewer is open',
  previous_photo: 'the previous clinic photo, while the photo viewer is open',
  open_faq: 'open one FAQ question and read its answer (target: words from the question, e.g. "walk in", "payments")',
  click: 'press a button or link on the screen by its label (target: the label)',
});

const PAGE_ACTIONS_NEEDING_TARGET = new Set(['open_service', 'show_dentist', 'search_services', 'sort_services', 'open_faq', 'click']);

/** Buttons Robi never presses (kept in step with RISKY_LABEL_RE in dr-quack-actions.js). */
const RISKY_LABEL_RE =
  /\b(confirm\w*|submit\w*|send\w*|delete\w*|remove\w*|cancel\w*|pay|paying|payment|purchase|buy|checkout|log ?out|logout|sign ?out|signout|save\w*|update\w*|approve\w*|reject\w*|decline\w*|reschedule\w*|resend|reset|book (?:now|it|this|that)|place order|deactivate|unsubscribe)\b/i;

/** Checks a page_action call. The action itself happens in the browser. */
export function pageAction(args: Record<string, unknown>): Record<string, unknown> {
  const action = String(args?.action ?? '').trim();
  if (!Object.hasOwn(PAGE_ACTIONS, action)) {
    return { ok: false, error: `There is no "${action}" page action. Use one of: ${Object.keys(PAGE_ACTIONS).join(', ')}.` };
  }
  let target = String(args?.target ?? '')
    .replace(/[^\p{L}\p{N} &'.:-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (PAGE_ACTIONS_NEEDING_TARGET.has(action) && !target) {
    return { ok: false, error: `${action} needs a target: ${PAGE_ACTIONS[action]}.` };
  }
  if (action === 'sort_services') {
    const q = target.toLowerCase();
    target = /duration|length|time|short|quick|fast|minute/.test(q) ? 'duration' : /popular|featured|default|recommend/.test(q) ? 'popular' : '';
    if (!target) return { ok: false, error: 'sort_services sorts by "duration" or "popular".' };
  }
  if (action === 'click' && RISKY_LABEL_RE.test(target)) {
    return {
      ok: false,
      error: `Robi never presses "${target}": anything that books, confirms, sends, pays, cancels or signs out needs the person's own tap. Tell them which button to tap.`,
    };
  }
  return {
    ok: true,
    action,
    ...(target ? { target } : {}),
    note: "The website is doing this on the user's screen now and will say what happened. Do not describe the result.",
  };
}

/**
 * Website pages Robi may move a visitor or patient to, by key (the
 * browser maps each key to its own address; the model never supplies a URL).
 * Must match SITE_PAGES in frontend/assets/js/components/dr-quack-navigator.js.
 */
export const SITE_PAGE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  home: 'Home',
  services: 'Services',
  about: 'About',
  contact: 'Contact',
  book: 'Booking',
  portal: 'Patient Portal',
  login: 'Log in',
  signup: 'Sign up',
  resetPassword: 'Reset password',
  privacy: 'Privacy Policy',
  terms: 'Terms of Care',
});

/** Checks a navigate_to_page call. The move itself happens in the browser. */
export function navigatePage(args: Record<string, unknown>): Record<string, unknown> {
  const page = String(args?.page ?? '').trim();
  const label = SITE_PAGE_LABELS[page];
  if (!label) {
    return { ok: false, error: `There is no "${page}" page. Use one of: ${Object.keys(SITE_PAGE_LABELS).join(', ')}.` };
  }
  const section = String(args?.section ?? '')
    .replace(/[^\p{L}\p{N} &'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return {
    ok: true,
    page,
    label,
    ...(section ? { section } : {}),
    note: 'The website is taking the user to this page now. Do not describe the page in detail.',
  };
}

/**
 * Kept for on-screen taps (and older chats), but never offered to the model:
 * Robi sends people to the booking page instead of booking in the chat.
 */
export const MODEL_HIDDEN_TOOLS = ['book_appointment', 'propose_booking', 'execute_booking'] as const;

export const PATIENT_TOOLS = [
  'get_my_appointments',
  'get_my_bills',
  'get_my_records',
  'book_appointment',
  'reschedule_my_appointment',
  'cancel_my_appointment',
  'propose_booking',
  'execute_booking',
  'propose_cancellation',
  'execute_cancellation',
] as const;

export const MUTATING_TOOLS = [
  'book_appointment',
  'reschedule_my_appointment',
  'cancel_my_appointment',
  'submit_clinic_inquiry',
  'propose_booking',
  'execute_booking',
  'propose_cancellation',
  'execute_cancellation',
] as const;

const TOOL_ALIASES: Record<string, string> = {
  propose_booking: 'book_appointment',
  execute_booking: 'book_appointment',
  propose_cancellation: 'cancel_my_appointment',
  execute_cancellation: 'cancel_my_appointment',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const PATIENT_TOOL_SPECS: LlmToolSpec[] = [
  {
    name: 'list_services',
    description: 'List active dental services with descriptions, durations, and fees. Use this to answer "what services/treatments do you offer?".',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'list_dentists',
    description: 'List active clinic dentists and their specializations. Use this to answer who works at the clinic.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_clinic_info',
    description: 'Get clinic hours, address, phone number, and email.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'check_available_slots',
    description:
      'Check real open appointment times, only when the person asks when someone is free ("is Dr. De Guzman free Friday?"). To book, use open_booking_page instead. Give the treatment by name or id. Pass the dentist exactly as the person named them; without one, every active dentist is checked. Without a date, the next day with openings in the coming two weeks is found. Times are Asia/Manila.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Treatment name (e.g. "cleaning") or service id.' },
        dentist: { type: 'string', description: 'Dentist the person asked for, by name or id. Leave out if they did not name one.' },
        date: { type: 'string', description: 'Date to check, YYYY-MM-DD (Asia/Manila). Leave out to find the next open day.' },
      },
      required: ['service'],
    },
  },
  {
    name: 'open_booking_page',
    description:
      'Use this whenever the person wants to book an appointment. Gives a button that takes them to the booking page with the dentist (and treatment or date, if known) already picked; they choose the time and confirm there. Pass the dentist exactly as the person named them (e.g. "De Guzman"). Never book in the chat.',
    parameters: {
      type: 'object',
      properties: {
        dentist: { type: 'string', description: 'Dentist the person wants, by name or id. Leave out if they did not name one.' },
        service: { type: 'string', description: 'Treatment, if they said which (e.g. "cleaning").' },
        date: { type: 'string', description: 'Preferred date, YYYY-MM-DD (Asia/Manila), if they gave one.' },
      },
    },
  },
  {
    name: 'navigate_to_page',
    description:
      'Take the person to another page of the DentaCare website, or to a part of one. Use ONLY when they ask to go to, open, visit, see or be taken to a page or section ("take me to the services page", "I want to read your privacy policy", "show me where the FAQ is"). Never use it to answer a question about clinic data. Pages: home, services (treatment list), about (story, dentists/team, facilities), contact (address, hours, map, inquiry form, FAQ), book (booking), portal (the patient\'s appointments, records, bills, profile), login, signup, resetPassword, privacy, terms.',
    parameters: {
      type: 'object',
      properties: {
        page: { type: 'string', enum: Object.keys(SITE_PAGE_LABELS), description: 'The page to open.' },
        section: {
          type: 'string',
          description: 'Optional part of that page to scroll to, in a few words (e.g. "faq", "team", "map", "bills", "braces"). Leave out for the top of the page.',
        },
      },
      required: ['page'],
    },
  },
  {
    name: 'page_action',
    description:
      "Do something on the DentaCare website for the person, on their own screen, the way they would with a tap: open a treatment's details, close the window on top, show the dentists or one dentist, show the treatments, search or sort the treatment list, open the clinic photos, open an FAQ question, or press a button or link by its label. Use it when they ask you to show, open, close, search, filter, sort, expand or press something on the site (\"pull up the root canal details\", \"let me see Dr. Montalbo\", \"show me the clinic photos\"). The website goes to the right page by itself. It never books, confirms, sends, pays, cancels or deletes anything, and it never reads clinic data: answer questions about data in words instead.",
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: Object.keys(PAGE_ACTIONS),
          description: Object.entries(PAGE_ACTIONS)
            .map(([name, what]) => `${name}: ${what}`)
            .join('; '),
        },
        target: {
          type: 'string',
          description: 'What the action applies to, in a few words (see each action). Leave out when the action needs none.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'submit_clinic_inquiry',
    description: 'Prepare a message to the clinic staff (name, email, message) for the person to confirm on screen.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        email: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['name', 'email', 'message'],
    },
  },
  {
    name: 'get_my_appointments',
    description: 'List the signed-in patient’s appointments (upcoming and past) with dentist, treatment, status and Manila time.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_my_bills',
    description: 'List the signed-in patient’s dental bills, amounts paid and remaining balances.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_my_records',
    description: 'List the signed-in patient’s own treatment records (date, diagnosis, treatment, notes).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'book_appointment',
    description: 'Prepare a booking for the patient to confirm on screen. Use the dentistId, serviceId and startsAt from check_available_slots.',
    parameters: {
      type: 'object',
      properties: {
        dentistId: { type: 'string' },
        serviceId: { type: 'string' },
        startsAt: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['dentistId', 'serviceId', 'startsAt'],
    },
  },
  {
    name: 'reschedule_my_appointment',
    description: 'Prepare moving one of the patient’s appointments to a new open time, for the patient to confirm on screen.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        dentistId: { type: 'string' },
        startsAt: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['appointmentId', 'dentistId', 'startsAt'],
    },
  },
  {
    name: 'cancel_my_appointment',
    description: 'Prepare cancelling one of the patient’s appointments, for the patient to confirm on screen. Get the appointmentId from get_my_appointments.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
      },
      required: ['appointmentId'],
    },
  },
];

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

async function signPayload(payload: string, secret?: string): Promise<string> {
  const keyText =
    secret ??
    getEnv('INTERNAL_WEBHOOK_SECRET') ??
    getEnv('SUPABASE_ANON_KEY') ??
    'dentacare-assistant-confirm-secret';
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(keyText),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function createConfirmationToken({
  userId,
  toolName,
  args,
  secret,
}: {
  userId: string;
  toolName: string;
  args: Record<string, unknown>;
  secret?: string;
}): Promise<string> {
  const canonicalTool = TOOL_ALIASES[toolName] ?? toolName;
  const canonical = `${userId}:${canonicalTool}:${stableStringify(args)}`;
  return signPayload(canonical, secret);
}

export async function verifyConfirmationToken({
  token,
  userId,
  toolName,
  args,
  secret,
}: {
  token: string;
  userId: string;
  toolName: string;
  args: Record<string, unknown>;
  secret?: string;
}): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;
  const expected = await createConfirmationToken({ userId, toolName, args, secret });
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) {
    diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function isPublicTool(name: string): boolean {
  return (PUBLIC_TOOLS as readonly string[]).includes(name);
}

function isPatientTool(name: string): boolean {
  return (PATIENT_TOOLS as readonly string[]).includes(name);
}

function isMutatingTool(name: string): boolean {
  return (MUTATING_TOOLS as readonly string[]).includes(name);
}

export async function executePatientTool({
  toolName,
  args = {},
  userClient,
  caller,
  confirmationToken,
  secret,
}: {
  toolName: string;
  args?: Record<string, unknown>;
  userClient: any;
  caller: CallerContext;
  confirmationToken?: string | null;
  secret?: string;
}): Promise<Record<string, unknown>> {
  if (!isPublicTool(toolName) && !isPatientTool(toolName)) {
    throw new AppError('UNKNOWN_TOOL', `Tool "${toolName}" is not available in patient mode.`, 400);
  }

  if (!isPublicTool(toolName) && !caller.user) {
    throw new AppError(
      'FORBIDDEN',
      'Please sign in to access personal appointment or billing tools.',
      403
    );
  }

  const canonicalTool = TOOL_ALIASES[toolName] ?? toolName;

  if (canonicalTool === 'book_appointment' && !caller.profile?.username) {
    throw new AppError(
      'PROFILE_INCOMPLETE',
      'Please choose a username to finish setting up your profile before booking an appointment.',
      400
    );
  }

  // Enforce explicit confirmation token before any database mutation
  if (isMutatingTool(toolName)) {
    const actorKey = caller.user?.id ?? 'guest';
    if (!confirmationToken) {
      const issuedToken = await createConfirmationToken({
        userId: actorKey,
        toolName: canonicalTool,
        args,
        secret,
      });
      return {
        requiresConfirmation: true,
        toolName: canonicalTool,
        preview: args,
        details: await describePendingAction(userClient, canonicalTool, args),
        confirmationToken: issuedToken,
      };
    }

    const valid = await verifyConfirmationToken({
      token: confirmationToken,
      userId: actorKey,
      toolName: canonicalTool,
      args,
      secret,
    });
    if (!valid) {
      throw new AppError(
        'INVALID_CONFIRMATION_TOKEN',
        'Confirmation token is invalid or does not match the requested action.',
        403
      );
    }
  }

  switch (canonicalTool) {
    case 'list_services': {
      const { data, error } = await userClient
        .from('services')
        .select('id, name, description, duration_minutes, price, is_featured')
        .eq('is_active', true)
        .order('name');
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { ok: true, services: data ?? [] };
    }

    case 'list_dentists': {
      const { data, error } = await userClient
        .from('dentists')
        .select('id, full_name, specialization, bio')
        .eq('is_active', true)
        .order('full_name');
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const dentists = data ?? [];
      let schedulesByDentist: Record<string, unknown[]> = {};
      try {
        const schedRes = await userClient
          .from('dentist_schedules')
          .select('dentist_id, day_of_week, start_time, end_time, is_active')
          .eq('is_active', true);
        if (!schedRes?.error && Array.isArray(schedRes?.data)) {
          for (const row of schedRes.data) {
            const key = String(row.dentist_id ?? '');
            if (!schedulesByDentist[key]) schedulesByDentist[key] = [];
            schedulesByDentist[key].push(row);
          }
        }
      } catch {
        // Ignore if dentist_schedules is unavailable in minimal mocks
      }
      return {
        ok: true,
        dentists: dentists.map((d: any) => ({
          ...d,
          schedules: schedulesByDentist[String(d.id)] ?? [],
        })),
      };
    }

    case 'get_clinic_info': {
      const { data, error } = await userClient
        .from('clinic_info')
        .select('*')
        .eq('id', 1)
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { ok: true, clinicInfo: data };
    }

    case 'check_available_slots': {
      return checkSlots(userClient, args);
    }

    case 'open_booking_page': {
      return bookingPageLink(userClient, args);
    }

    case 'navigate_to_page': {
      return navigatePage(args);
    }

    case 'page_action': {
      return pageAction(args);
    }

    case 'submit_clinic_inquiry': {
      const name = String(args.name ?? caller.profile?.full_name ?? '').trim();
      const email = String(args.email ?? caller.profile?.email ?? '').trim().toLowerCase();
      const message = String(args.message ?? '').trim();
      if (!name) throw new AppError('VALIDATION_ERROR', 'Name is required.', 400);
      if (!EMAIL_RE.test(email)) throw new AppError('VALIDATION_ERROR', 'Valid email is required.', 400);
      if (message.length < 10) {
        throw new AppError('VALIDATION_ERROR', 'Message must be at least 10 characters.', 400);
      }
      const { data, error } = await userClient
        .from('inquiries')
        .insert({ name, email, message, status: 'new' })
        .select('id, created_at')
        .maybeSingle();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { ok: true, executed: true, inquiry: data };
    }

    case 'get_my_appointments': {
      const { data, error } = await userClient
        .from('appointments')
        .select('id, starts_at, ends_at, status, notes, dentist:dentists!appointments_dentist_id_fkey(id, full_name), service:services(id, name, duration_minutes)')
        .order('starts_at', { ascending: false })
        .limit(25);
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const nowMs = Date.now();
      const appointments = (data ?? []).map((a: any) => ({
        ...a,
        when: manilaLabel(a.starts_at),
        upcoming:
          new Date(a.starts_at).getTime() >= nowMs &&
          !['cancelled', 'completed', 'no_show'].includes(String(a.status)),
      }));
      return {
        ok: true,
        appointments,
        upcomingCount: appointments.filter((a: any) => a.upcoming).length,
      };
    }

    case 'get_my_bills': {
      const { data, error } = await userClient
        .from('billing')
        .select('id, description, total_amount, amount_paid, balance, status, created_at')
        .order('created_at', { ascending: false })
        .limit(25);
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const bills = data ?? [];
      const totalBalance = bills.reduce((sum: number, b: any) => sum + Number(b.balance ?? 0), 0);
      return { ok: true, currency: 'PHP', bills, totalBalance };
    }

    case 'get_my_records': {
      const { data, error } = await userClient
        .from('medical_records')
        .select('id, record_date, diagnosis, treatment, notes, dentist:dentists(full_name)')
        .order('record_date', { ascending: false })
        .limit(20);
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { ok: true, records: data ?? [] };
    }

    case 'book_appointment': {
      if (!args.dentistId || !args.serviceId || !args.startsAt) {
        throw new AppError('VALIDATION_ERROR', 'dentistId, serviceId, and startsAt are required.', 400);
      }
      const { data, error } = await userClient.rpc('book_appointment', {
        p_dentist_id: args.dentistId,
        p_service_id: args.serviceId,
        p_starts_at: args.startsAt,
        p_notes: args.notes ?? null,
        p_referred_from_dentist_id: args.referredFromDentistId ?? null,
      });
      if (error) throw new AppError('BOOKING_FAILED', error.message, 400);
      return { ok: true, executed: true, appointment: data };
    }

    case 'reschedule_my_appointment': {
      if (!args.appointmentId || !args.dentistId || !args.startsAt) {
        throw new AppError(
          'VALIDATION_ERROR',
          'appointmentId, dentistId, and startsAt are required.',
          400
        );
      }
      const { data, error } = await userClient.rpc('patient_reschedule_appointment', {
        p_appointment_id: args.appointmentId,
        p_dentist_id: args.dentistId,
        p_starts_at: args.startsAt,
        p_notes: args.notes ?? null,
      });
      if (error) throw new AppError('RESCHEDULE_FAILED', error.message, 400);
      return { ok: true, executed: true, appointment: data };
    }

    case 'cancel_my_appointment': {
      if (!args.appointmentId) {
        throw new AppError('VALIDATION_ERROR', 'appointmentId is required.', 400);
      }
      const { data, error } = await userClient.rpc('cancel_appointment', {
        p_appointment_id: args.appointmentId,
      });
      if (error) throw new AppError('CANCEL_FAILED', error.message, 400);
      return { ok: true, executed: true, appointment: data };
    }
  }

  throw new AppError('UNKNOWN_TOOL', `Unsupported tool "${toolName}".`, 400);
}
