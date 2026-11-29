// Hybrid voice + text for Robi.
//
// Chat messages are always text. What the server adds for voice:
//   - `channel`: 'text' | 'voice', validated here and stored with each message
//   - a role-aware prompt addendum so spoken replies are short and natural
//   - `speech`: a speakable copy of the reply (no markdown, links or symbols)
//   - POST /robi/transcribe { audio, mimeType }  -> { text }
//     for browsers whose built-in recogniser fails (Brave, Opera, Electron…)
//   - POST /robi/speak { text, style }           -> { audio, mimeType }
//     the assistant's own voice, the same on every device
// Audio is transcribed or synthesized in memory and never stored. Without a
// model key both routes answer 503 VOICE_UNAVAILABLE and the browser falls
// back to its built-in speech engines.
// Voice never widens what a role can do. A patient's booking still needs the
// on-screen Confirm tap (the confirmation token). Staff changes still wait in a
// plan: Robi asks "Shall I go ahead?", and the admin's browser runs the plan
// on their own yes (said or tapped), through the same /approve route.
import { AppError } from '../_shared/errors.ts';
import { LlmUnavailableError } from '../_shared/llm.ts';
import { checkRateLimit, hashIdentifier } from '../_shared/rate-limit.ts';
import {
  MAX_AUDIO_BASE64_CHARS,
  MAX_TTS_CHARS,
  getSpeechConfig,
  normalizeAudioMime,
  synthesizeSpeech,
  transcribeAudio,
  type SpeechConfig,
} from '../_shared/speech.ts';
import { RATE_WINDOW_MS } from './roles.ts';
import type { AssistantContext, AssistantRole } from './roles.ts';

export type AssistantChannel = 'text' | 'voice';

export const ASSISTANT_CHANNELS: readonly AssistantChannel[] = ['text', 'voice'];

/** Spoken transcripts are shorter than typed messages; long ones are usually mis-hears. */
export const MAX_VOICE_TRANSCRIPT_CHARS = 500;
export const MAX_SPEECH_CHARS = 600;
export const MAX_ADMIN_SPEECH_CHARS = 900;

/** Missing means text. Anything other than 'text' or 'voice' is refused. */
export function resolveChannel(body: Record<string, unknown> | null | undefined): AssistantChannel {
  const raw = body?.channel;
  if (raw === undefined || raw === null || raw === '') return 'text';
  if (raw === 'text' || raw === 'voice') return raw;
  throw new AppError('VALIDATION_ERROR', 'channel must be "text" or "voice".', 400);
}

const VOICE_STYLE: Record<'patient' | 'staff', string> = {
  patient: `

Voice mode: the patient is speaking to you and will HEAR your reply read aloud.
- Sound like a real person talking, with the poise of a refined British AI butler: crisp, brisk and quietly confident, courteous, with a dry, understated wit now and then. Polished phrasing used sparingly ("Certainly.", "Right away.", "I'm afraid...", "Shall I...?"), never slang, gushing or stiff. Use contractions and an easy spoken rhythm. Never call the patient "sir" or "ma'am".
- Say the exact answer first, in plain words that are easy to follow by ear; add a next step only when the patient needs one.
- Keep it to one or two short sentences, about 30 words at most, so the patient hears the answer right away. If there is more, offer to continue.
- Plain sentences only: no markdown, bullet points, tables, emoji or URLs. Numbers stay as digits, never words: "500 pesos" (not "five hundred pesos", no ₱ sign) and "9:30 AM" (not "nine thirty in the morning"). The voice reads digits aloud correctly.
- Booking, rescheduling or cancelling still needs the patient to tap Confirm on screen. Never treat a spoken "yes" as confirmation.
- Transcripts may contain mis-heard words. If a request is unclear, ask one short clarifying question.`,
  staff: `

Voice mode: the staff member is speaking and will HEAR your reply read aloud, even if the chat window is closed.
- Crisp, brisk and composed, like a refined British AI butler giving a status briefing, natural and human, with contractions. Never chatty or stiff, and never "sir" or "ma'am".
- For quick lookups or confirmations, keep it to one or two short sentences (about 30 words). For analytical, diagnostic, forecast, or recommendation questions ("why...", "what factors...", "analyze...", "forecast..."), give a complete spoken explanation in 3 to 5 clear sentences: lead with the direct answer, explain the key numbers or contributing factors, and give the top recommendation. Never cut yourself off with "the rest is in the chat".
- Plain sentences only: no markdown, lists, IDs, tables or URLs. Numbers stay as digits, never words: "12,000 pesos" (not "twelve thousand pesos", no ₱ sign).
- Changes go through the plan: say in one short sentence exactly what you prepared, then ask "Shall I go ahead?". The app runs it when they say yes; never say a change is done before then.`,
};

export function voicePromptAddendum(role: AssistantRole, channel: AssistantChannel): string {
  if (channel !== 'voice') return '';
  return VOICE_STYLE[role === 'admin' ? 'staff' : 'patient'];
}

const DAY_NAMES: Record<string, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const sayDigits = (digits: string) => [...digits].map((d) => DIGIT_WORDS[Number(d)]).join(' ');

/**
 * Speech engines, British voices most of all, read a 0 as the letter "oh"
 * wherever they say digits one at a time. Each of those zeros is written as
 * the word "zero" so it can't be heard as O:
 * - phone numbers (10 or more digits), digit by digit, group by group;
 * - digits after a decimal point: "1.05" is "1 point zero five", "0.5" is "zero point five";
 * - minutes after the hour: "10:05" is "10 zero 5";
 * - digits joined to letters, as in codes and emails: "B205", "clinic01@gmail.com";
 * - any other number that starts with 0: "0", "0917".
 * Whole amounts, times on the hour and dates ("800 pesos", "9:00 AM",
 * "2026-01-05") are left as they are.
 */
export function speakZeros(input: unknown): string {
  return String(input ?? '')
    .replace(/(?<![\w+])(\+?\(?\d[\d ()-]{8,}\d)(?!\w)/g, (match: string) => {
      const groups = match.split(/\D+/).filter(Boolean);
      if (groups.join('').length < 10) return match;
      return `${match.startsWith('+') ? 'plus ' : ''}${groups.map(sayDigits).join(', ')}`;
    })
    // Decimals, but not dates or versions with more than one dot ("29.11.2026", "1.2.3").
    .replace(/(?<![\d.])(\d+)\.(\d+)(?!\.?\d)/g, (match: string, whole: string, fraction: string) =>
      whole.startsWith('0') || fraction.includes('0')
        ? `${whole.startsWith('0') ? sayDigits(whole) : whole} point ${sayDigits(fraction)}`
        : match
    )
    .replace(/(?<![\d:])(\d{1,2}):0([1-9])(?![\d:])/g, (_m: string, hour: string, minute: string) => `${hour} zero ${minute}`)
    .replace(/(?<=\p{L})\d+/gu, (digits: string, at: number, text: string) =>
      digits.includes('0') ? ` ${sayDigits(digits)}${/\p{L}/u.test(text[at + digits.length] ?? '') ? ' ' : ''}` : digits
    )
    .replace(/(?<![\d.:,/-])0\d*(?![\d:/]|[.-]\d)/g, (digits: string) => sayDigits(digits));
}

/**
 * Turns a chat reply into something a speech engine reads naturally: drops
 * markdown, links and bullet glyphs, spells out the peso sign and joins lines
 * into sentences. Never adds content of its own.
 */
export function toSpeechText(input: unknown, maxChars = MAX_SPEECH_CHARS): string {
  let text = String(input ?? '');
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_`#>~|]+/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/₱\s?([\d,]+(?:\.\d+)?)/g, (_m, n) => `${n} pesos`)
    .replace(/\bP(?:HP|hp)\s?([\d,]+(?:\.\d+)?)/g, (_m, n) => `${n} pesos`)
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/(\d|[AP]M)\s*–\s*(\d)/g, '$1 to $2')
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*[–-]\s*(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, '$1 to $2')
    .replace(/\s+[–—]\s+/g, ', ')
    .replace(/\bAsia\/Manila\b/g, 'Manila time')
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, (d) => DAY_NAMES[d])
    .replace(/\s+·\s+/g, '. ');
  text = speakZeros(text);

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[•\-–·]\s*|\d+[.)]\s+)/, '').trim())
    .filter(Boolean)
    .map((line) => (/[.!?:,;]$/.test(line) ? line : `${line}.`));

  let spoken = lines.join(' ').replace(/\s{2,}/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
  if (spoken.length > maxChars) {
    const cut = spoken.slice(0, maxChars);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    spoken = `${(lastStop > 80 ? cut.slice(0, lastStop + 1) : cut).trim()} The rest is on your screen.`;
  }
  return spoken;
}

/**
 * Robi doesn't quack, and his name is Robi. Saved conversations from when the
 * assistant had its old name can still hold that name ("I'm Dr. Quack") or a
 * "Quack!" the model may copy: the name becomes Robi, and a standalone quack goes.
 */
export function removeDuckNoises(text: string): string {
  return text
    .replace(/\b(?:Dr|Doctor)\.?\s?Quack\b/gi, 'Robi')
    .replace(/\bquack\b[!.,]*[ \t]*/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

/** The speakable reply plus, when something waits on the user, what to do next. */
export function buildSpeech(
  payload: Record<string, unknown>,
  role: AssistantRole
): string {
  const limit = role === 'admin' ? MAX_ADMIN_SPEECH_CHARS : MAX_SPEECH_CHARS;
  const base = toSpeechText(payload.reply ?? '', limit);
  const run = payload.run as { status?: string } | undefined;
  if (role === 'admin' && run?.status === 'awaiting_approval') {
    // Staff answer out loud: the question is asked unless the reply already asks it.
    return /\?\s*$/.test(base) ? base : `${base} Shall I go ahead?`.trim();
  }
  if (payload.requiresConfirmation) {
    return `${base} Please tap Confirm on screen to go ahead.`.trim();
  }
  return base;
}

// ---------- Server speech routes ----------

/**
 * Active dentist and treatment names, for the transcriber's spelling.
 * Best effort: a failed lookup just means no hints.
 */
export async function clinicVocabulary(db: any): Promise<string[]> {
  if (typeof db?.from !== 'function') return [];
  const names = async (table: string, column: string) => {
    try {
      const { data, error } = await db.from(table).select(column).eq('is_active', true);
      return error || !Array.isArray(data) ? [] : data.map((row: any) => String(row?.[column] ?? '')).filter(Boolean);
    } catch {
      return [];
    }
  };
  const [dentists, services] = await Promise.all([names('dentists', 'full_name'), names('services', 'name')]);
  return [...dentists, ...services];
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Each spoken message costs one transcription and one reply voice. */
const VOICE_RATE_MULTIPLIER = 3;

export async function handleVoiceRequest(
  ctx: AssistantContext,
  deps: { speechConfig?: SpeechConfig; fetchImpl?: typeof fetch } = {}
): Promise<Record<string, unknown>> {
  const { action, body, caller, role, persona, req } = ctx;
  const config = deps.speechConfig ?? getSpeechConfig();
  if (!config.provider) {
    throw new AppError(
      'VOICE_UNAVAILABLE',
      'Server voice is not configured. The browser’s own speech engine is used instead.',
      503
    );
  }

  const identity = caller.user
    ? caller.user.id
    : await hashIdentifier(req.headers.get('x-session-token') ?? req.headers.get('x-forwarded-for') ?? 'guest-anonymous');
  const rate = await checkRateLimit({
    serviceClient: ctx.serviceClient,
    bucketKey: `assistant-voice:${role}:${identity}`,
    maxRequests: persona.ratePerMinute * VOICE_RATE_MULTIPLIER,
    windowMs: RATE_WINDOW_MS,
    now: ctx.now,
  });

  try {
    if (action === 'transcribe') {
      const audio = typeof body?.audio === 'string' ? body.audio.replace(/^data:[^,]*,/, '').trim() : '';
      const mimeType = normalizeAudioMime(body?.mimeType);
      if (!audio || !mimeType) {
        throw new AppError('VALIDATION_ERROR', 'audio (base64) and a supported mimeType are required.', 400);
      }
      if (audio.length > MAX_AUDIO_BASE64_CHARS) {
        throw new AppError('VALIDATION_ERROR', 'That recording is too long. Keep voice messages under a minute.', 413);
      }
      if (!BASE64_RE.test(audio)) {
        throw new AppError('VALIDATION_ERROR', 'audio must be base64.', 400);
      }
      const lang = typeof body?.lang === 'string' && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(body.lang) ? body.lang : 'en-PH';
      const vocabulary = await clinicVocabulary(ctx.userClient);
      const text = await transcribeAudio({
        audioBase64: audio,
        mimeType,
        lang,
        vocabulary,
        config,
        fetchImpl: deps.fetchImpl,
      });
      return { ok: true, text: text.slice(0, MAX_VOICE_TRANSCRIPT_CHARS), rateRemaining: rate.remaining };
    }

    const text = toSpeechText(body?.text ?? '', MAX_TTS_CHARS);
    if (!text) throw new AppError('VALIDATION_ERROR', 'text is required.', 400);
    const style = body?.style === 'briefing' || body?.style === 'cheerful' ? body.style : persona.voiceStyle;
    const audio = await synthesizeSpeech({ text, style, config, fetchImpl: deps.fetchImpl });
    return { ok: true, audio: audio.audioBase64, mimeType: audio.mimeType, rateRemaining: rate.remaining };
  } catch (err) {
    if (err instanceof LlmUnavailableError) {
      throw new AppError('VOICE_PROVIDER_ERROR', 'The voice service did not respond. Please try again.', 502);
    }
    throw err;
  }
}
