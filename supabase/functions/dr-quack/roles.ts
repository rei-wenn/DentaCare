// Role registry for Dr. Quack, DentaCare's single AI assistant.
//
// One endpoint, one chat interface, three server-resolved roles. The caller's
// role always comes from Supabase (the JWT's user + profiles.role, which
// patients cannot update); anything the client says about its role is only a
// hint that is checked against the real one, never trusted.
//
//   guest   -> patient mode, public clinic tools only
//   patient -> patient mode, public + the caller's own appointments and bills
//   admin   -> staff mode, clinic operations (plan -> approve -> audit)
import type { CallerContext } from '../_shared/auth.ts';
import { AppError } from '../_shared/errors.ts';
import { DR_QUACK_TOOL_NAMES } from './admin/tools.ts';
import { PATIENT_TOOLS, PUBLIC_TOOLS } from './patient/tools.ts';
import { ASSISTANT_CHANNELS, type AssistantChannel } from './voice.ts';

export type AssistantRole = 'guest' | 'patient' | 'admin';
export type AssistantAction = 'session' | 'chat' | 'plan' | 'approve' | 'runs' | 'transcribe' | 'speak';

export type AssistantPersona = {
  role: AssistantRole;
  mode: 'patient' | 'staff';
  name: string;
  audience: string;
  actions: readonly AssistantAction[];
  tools: readonly string[];
  /** Messages allowed per minute (RATE_WINDOW_MS). Over it, replies come from the offline answers. */
  ratePerMinute: number;
  /** How this role may talk to the assistant. Voice is input/output only: it never adds tools. */
  channels: readonly AssistantChannel[];
  /** Speaking style for this role: same voice, patients get a calm pace, staff a brisk briefing. */
  voiceStyle: 'cheerful' | 'briefing';
};

/** Everything a role handler needs; built once per request by index.ts. */
export type AssistantContext = {
  req: Request;
  url: URL;
  body: Record<string, any>;
  action: AssistantAction;
  caller: CallerContext;
  role: AssistantRole;
  persona: AssistantPersona;
  /** 'voice' when the message was spoken and the reply will be read aloud. */
  channel: AssistantChannel;
  userClient: any;
  serviceClient: any;
  now: Date;
  confirmationSecret?: string;
  llmCompletion?: typeof import('../_shared/llm.ts').runLlmCompletion;
  onStreamDelta?: (chunk: string) => void;
  onStreamStatus?: (label: string) => void;
};

/** Role handlers return data; index.ts turns it into JSON or SSE uniformly. */
export type AssistantResult = {
  payload: Record<string, unknown>;
  status?: number;
};

export const ASSISTANT_ACTIONS: readonly AssistantAction[] = [
  'session',
  'chat',
  'plan',
  'approve',
  'runs',
  'transcribe',
  'speak',
];

/** Rate limits count messages per minute, so a busy minute never locks anyone out for an hour. */
export const RATE_WINDOW_MS = 60_000;

export const ASSISTANT_PERSONAS: Readonly<Record<AssistantRole, AssistantPersona>> = Object.freeze({
  guest: {
    role: 'guest',
    mode: 'patient',
    name: 'Dr. Quack',
    audience: 'Website visitors',
    actions: ['session', 'chat', 'transcribe', 'speak'],
    tools: [...PUBLIC_TOOLS],
    ratePerMinute: 20,
    channels: ASSISTANT_CHANNELS,
    voiceStyle: 'cheerful',
  },
  patient: {
    role: 'patient',
    mode: 'patient',
    name: 'Dr. Quack',
    audience: 'Signed-in patients',
    actions: ['session', 'chat', 'transcribe', 'speak'],
    tools: [...PUBLIC_TOOLS, ...PATIENT_TOOLS],
    ratePerMinute: 20,
    channels: ASSISTANT_CHANNELS,
    voiceStyle: 'cheerful',
  },
  admin: {
    role: 'admin',
    mode: 'staff',
    name: 'Dr. Quack',
    audience: 'Clinic staff',
    actions: ['session', 'chat', 'plan', 'approve', 'runs', 'transcribe', 'speak'],
    tools: [...DR_QUACK_TOOL_NAMES],
    ratePerMinute: 30,
    channels: ASSISTANT_CHANNELS,
    voiceStyle: 'briefing',
  },
});

/** The role is derived only from the verified Supabase user and their profile row. */
export function resolveAssistantRole(caller: CallerContext): AssistantRole {
  if (!caller.user) return 'guest';
  return caller.isAdmin && caller.profile?.role === 'admin' ? 'admin' : 'patient';
}

export function getPersona(role: AssistantRole): AssistantPersona {
  return ASSISTANT_PERSONAS[role];
}

/** Public description sent to the browser so the shared UI can configure itself. */
export function describePersona(role: AssistantRole) {
  const persona = getPersona(role);
  return {
    role: persona.role,
    mode: persona.mode,
    name: persona.name,
    audience: persona.audience,
    actions: [...persona.actions],
    tools: [...persona.tools],
    channels: [...persona.channels],
    voiceStyle: persona.voiceStyle,
  };
}

export function resolveAction(
  req: Request,
  url: URL,
  body: Record<string, unknown>
): AssistantAction {
  const requested =
    typeof body?.action === 'string'
      ? body.action
      : url.pathname.replace(/\/+$/, '').split('/').pop() ?? '';
  if ((ASSISTANT_ACTIONS as readonly string[]).includes(requested)) {
    return requested as AssistantAction;
  }
  return req.method === 'GET' ? 'session' : 'chat';
}

/**
 * The browser may say which assistant it thinks it is talking to. Asking for
 * a role you do not hold is refused; a stale hint (for example the user signed
 * out in another tab) gets 409 so the UI can switch persona and start a fresh,
 * separate conversation instead of carrying context across roles.
 */
export function assertRoleHint(hint: unknown, role: AssistantRole): void {
  if (hint === undefined || hint === null || hint === '') return;
  const claimed = String(hint);
  if (claimed === role) return;
  if (claimed === 'admin') {
    throw new AppError('FORBIDDEN', 'Staff mode requires an admin account.', 403);
  }
  throw new AppError(
    'ROLE_CHANGED',
    'Your account role changed. Starting a new conversation.',
    409,
    { role, persona: describePersona(role) }
  );
}

export function assertActionAllowed(role: AssistantRole, action: AssistantAction): void {
  if (getPersona(role).actions.includes(action)) return;
  throw new AppError(
    'FORBIDDEN',
    role === 'guest'
      ? 'Please sign in to use this assistant feature.'
      : 'This assistant feature is not available for your account.',
    role === 'guest' ? 401 : 403
  );
}
