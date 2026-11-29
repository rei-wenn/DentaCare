// Robi — what Robi says when its server turns a request down.
// The server's error text is written for developers ("Invalid or expired
// authentication token."), so Robi never reads it out as it is: each refusal
// gets plain words, and the server's own message passes through only when it
// was written for people ("That recording is too long...").
import { MSG } from '../core/errors.js';
import { ROUTES, route } from '../core/routes.js';

/** callRobi's code for a sign-in that has ended: turned down, and renewing it failed. */
export const SESSION_EXPIRED = 'SESSION_EXPIRED';

const SIGNED_OUT = {
  patient: 'Your sign-in has expired, so I can’t open your account right now. Please sign in again, then ask me once more.',
  staff: 'Your sign-in has expired, so I can’t reach the clinic’s records right now. Please sign in again, then ask me once more.',
};
const SIGN_IN_FIRST = 'Please sign in first, then I can help with that.';
const NOT_FOR_ACCOUNT = 'Sorry, that isn’t something I can do with your account.';
const BUSY = 'I’m getting a lot of questions right now. Give me a few seconds, then ask again.';
const UNCLEAR = 'I couldn’t work that request out. Could you say it another way?';
const CONFIRM_EXPIRED = 'That confirmation timed out. Ask me again and I’ll set it up fresh.';
const TOO_MANY_STEPS = 'That’s too many changes for one go. Let’s do it in smaller steps.';
export const GENERIC_TROUBLE = 'Sorry, something went wrong on my side. Please try again in a moment.';

const SIGNED_OUT_CODES = new Set([SESSION_EXPIRED, 'UNAUTHORIZED', 'NOT_AUTHENTICATED']);
const CODE_TEXT = {
  RATE_LIMITED: BUSY,
  INVALID_CONFIRMATION_TOKEN: CONFIRM_EXPIRED,
  MAX_STEPS_EXCEEDED: TOO_MANY_STEPS,
  ROLE_CHANGED: 'Your account changed, so let’s start again. Please ask me once more.',
};
// Words people don't use with a receptionist: a message with any of them is the server talking to developers.
const TECH_WORDS =
  /\b(?:tokens?|jwt|authenticat\w*|authoriz\w*|base64|mime\s?type|schema|config\w*|supabase|postgres\w*|pgrst\w*|rpc|rls|row[- ]level|null|undefined|exception|stack|origin|headers?|payload|webhook|endpoint|status code|json|sse|stream|tool\s?call|uuid|requests? body|caller|role)\b/i;
// camelCase names, CONSTANT_CODES and code punctuation.
const CODE_LIKE = /\b[a-z]+[A-Z]\w*\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|[{}<>`_=|\\[\]]/;

/** True when a server message reads as plain words for a person, not for a developer. */
export function isReadable(message) {
  const text = String(message ?? '').trim();
  if (!text || text.length > 280) return false;
  // A sentence for people starts with a capital or a number; "appointmentId is required." does not.
  if (!/^[A-Z0-9“"‘'(]/.test(text)) return false;
  return !TECH_WORDS.test(text) && !CODE_LIKE.test(text);
}

/** The sign-in page, coming back to the page the person is on. */
export function signInHref() {
  let next = '';
  try {
    const path = location.pathname.replace(/^\/+/, '');
    const here = Object.values(ROUTES).find((p) => path === p || path.endsWith(`/${p}`)) || (path === '' || path.endsWith('/') ? ROUTES.home : '');
    next = here ? `${here}${location.search}` : '';
  } catch {
    // no page address (tests): the sign-in page picks the person's usual first page
  }
  return route(ROUTES.login, { next });
}

const signInCard = () => ({ type: 'cta', label: 'Sign in again', href: signInHref() });

/**
 * Robi's words for a call that didn't go through: `{ text, cards, signIn }`.
 * `res` is callRobi's result ({ ok: false, status, error }); `fallback` is said
 * when nothing more specific fits (it is also what an unreachable server gets).
 */
export function robiErrorReply(res, { staff = false, fallback = GENERIC_TROUBLE } = {}) {
  const error = res?.error ?? null;
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  const asksToSignIn = /\bsign in\b/i.test(message);

  if (SIGNED_OUT_CODES.has(code) || (res?.status === 401 && !asksToSignIn)) {
    return { text: staff ? SIGNED_OUT.staff : SIGNED_OUT.patient, cards: [signInCard()], signIn: true };
  }
  if (asksToSignIn && (code === 'FORBIDDEN' || res?.status === 401)) {
    return { text: SIGN_IN_FIRST, cards: [signInCard()], signIn: true };
  }
  if (CODE_TEXT[code]) return { text: CODE_TEXT[code], cards: [], signIn: false };
  if (code === 'FORBIDDEN' || res?.status === 403) return { text: NOT_FOR_ACCOUNT, cards: [], signIn: false };
  // Database refusals ("DENTIST_UNAVAILABLE") read as the site says them everywhere else.
  const dbCode = message.match(/\b[A-Z][A-Z_]{4,}\b/)?.[0];
  if (dbCode && MSG[dbCode]) return { text: MSG[dbCode], cards: [], signIn: false };
  if (isReadable(message)) return { text: message, cards: [], signIn: false };
  if (code === 'VALIDATION_ERROR') return { text: UNCLEAR, cards: [], signIn: false };
  return { text: fallback, cards: [], signIn: false };
}

/** Just the words of robiErrorReply. */
export const robiErrorText = (res, opts) => robiErrorReply(res, opts).text;
