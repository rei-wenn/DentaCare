// Server-side speech for Dr. Quack: speech-to-text and text-to-speech through
// the same model provider (and key) as the chat.
//
// Why on the server: the browser's built-in recogniser (Web Speech API) only
// works in some browsers. Brave, Opera, Electron apps and Chromium builds
// without Google's keys fail with a "network" error, and built-in voices vary
// from device to device. These routes give every browser the same mic and
// the same voice. The browser still uses its own engines when these are not
// configured (no key), so voice never breaks outright.
//
// Audio is processed in memory and never stored.
import { LlmUnavailableError } from './llm.ts';
import { getEnv } from './supabase.ts';

export type SpeechStyle = 'cheerful' | 'briefing';

/** Recorded clips the browser may send (MediaRecorder output varies by browser). */
export const TRANSCRIBE_MIME_TYPES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/flac',
] as const;

/** ~60 s of Opus; anything longer is almost certainly an open mic. */
export const MAX_AUDIO_BASE64_CHARS = 2_800_000;
export const MAX_TTS_CHARS = 700;

const DEFAULT_TIMEOUT_MS = 25_000;

/**
 * The assistant's voice: a refined AI butler. Male, received-pronunciation
 * British accent, slightly lower pitch, measured, formal and sophisticated,
 * with a dry, understated wit. The same voice for patients and staff; staff
 * just get a brisker briefing pace.
 */
export const VOICE_PERSONA_STYLE: Record<SpeechStyle, string> = {
  cheerful:
    'A refined, highly capable AI butler. Male voice with a polished British accent (received pronunciation), pitched slightly low. Measured, unhurried pace with deliberate pauses; formal, sophisticated and impeccably courteous; calm and quietly confident, with a dry, understated wit. Crisp consonants, never bubbly or excitable.',
  briefing:
    'A refined, highly capable AI butler giving a concise status briefing. Male voice with a polished British accent (received pronunciation), pitched slightly low. Crisp, efficient and composed; formal and precise, brisk but never rushed, with a dry, understated wit.',
};

export type SpeechConfig = {
  provider: 'gemini' | 'openai' | null;
  key: string | null;
};

export function getSpeechConfig(): SpeechConfig {
  const key = getEnv('LLM_API_KEY') ?? getEnv('GEMINI_API_KEY') ?? getEnv('OPENAI_API_KEY') ?? null;
  if (!key) return { provider: null, key: null };
  const openai =
    getEnv('LLM_PROVIDER') === 'openai' ||
    /^gpt-|^o[134]-?/i.test(getEnv('LLM_MODEL') ?? '') ||
    (!getEnv('GEMINI_API_KEY') && !getEnv('LLM_API_KEY') && !!getEnv('OPENAI_API_KEY'));
  return { provider: openai ? 'openai' : 'gemini', key };
}

/** Accepts "audio/webm;codecs=opus" and friends; returns the bare type or null. */
export function normalizeAudioMime(raw: unknown): string | null {
  const base = String(raw ?? '').split(';')[0].trim().toLowerCase();
  return (TRANSCRIBE_MIME_TYPES as readonly string[]).includes(base) ? base : null;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

/** Wraps headerless 16-bit little-endian mono PCM in a WAV header so any browser can play it. */
export function pcm16ToWav(pcm: Uint8Array, sampleRate = 24000): Uint8Array {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const ascii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(header), 0);
  out.set(pcm, 44);
  return out;
}

async function request(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  label: string
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[speech] ${label} failed (${res.status}): ${detail.slice(0, 500)}`);
      throw new LlmUnavailableError(`${label} failed (${res.status})`, res.status);
    }
    return res;
  } catch (err) {
    if (err instanceof LlmUnavailableError) throw err;
    const aborted = (err as Error)?.name === 'AbortError';
    console.error(`[speech] ${label} ${aborted ? 'timed out' : 'unreachable'}:`, err);
    throw new LlmUnavailableError(`${label} ${aborted ? 'timed out' : 'unreachable'}`);
  } finally {
    clearTimeout(timer);
  }
}

const TRANSCRIBE_PROMPT =
  'Transcribe this short voice message to a dental clinic assistant exactly as spoken. ' +
  'It is usually English, sometimes Filipino or Taglish; keep the language used. ' +
  'The assistant is called Dr. Quack: write "doctor quack" (or anything close, like "doc quack") as "Dr. Quack". ' +
  'Write the spoken title "doctor" before a name as "Dr." (Dr. Casalme, Dr. De Guzman) and the plain word as "doctor". ' +
  'Expect dental words: dentist, appointment, cleaning, braces, root canal, extraction, filling, whitening, check-up. ' +
  'Use normal capitalisation and punctuation. ' +
  'Return only the transcript text, with no quotes, labels or commentary. ' +
  'If there is no intelligible speech, return an empty response.';

/**
 * The clinic's own words (dentist and treatment names) for the transcriber,
 * so "Casalme" or "Montalbo" is written as said, not guessed at.
 */
export function vocabularyHint(terms: unknown[] = []): string {
  const words = [...new Set(terms.map((t) => String(t ?? '').trim()).filter(Boolean))].slice(0, 40);
  return words.length ? `Names and terms that may be said: ${words.join(', ')}.` : '';
}

/** Speech-to-text. Returns '' when nothing intelligible was said. */
export async function transcribeAudio({
  audioBase64,
  mimeType,
  lang = 'en-PH',
  vocabulary = [],
  config = getSpeechConfig(),
  fetchImpl = fetch,
}: {
  audioBase64: string;
  mimeType: string;
  lang?: string;
  /** Dentist and treatment names likely to be said. */
  vocabulary?: string[];
  config?: SpeechConfig;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const hint = vocabularyHint(vocabulary);
  if (!config.provider || !config.key) throw new LlmUnavailableError('No speech provider configured');

  if (config.provider === 'openai') {
    const base = (getEnv('LLM_BASE_URL') ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    const ext = mimeType.split('/')[1]?.replace('mpeg', 'mp3') || 'webm';
    const form = new FormData();
    form.append('file', new Blob([base64ToBytes(audioBase64)], { type: mimeType }), `voice.${ext}`);
    form.append('model', getEnv('DR_QUACK_STT_MODEL') ?? 'gpt-4o-mini-transcribe');
    const language = String(lang).slice(0, 2).toLowerCase();
    if (/^[a-z]{2}$/.test(language)) form.append('language', language);
    if (hint) form.append('prompt', hint);
    const res = await request(
      fetchImpl,
      `${base}/audio/transcriptions`,
      { method: 'POST', headers: { Authorization: `Bearer ${config.key}` }, body: form },
      'OpenAI transcription'
    );
    const data = await res.json().catch(() => ({}));
    return cleanTranscript(data?.text);
  }

  const model = getEnv('DR_QUACK_STT_MODEL') ?? getEnv('LLM_MODEL') ?? 'gemini-3.8-flash';
  const res = await request(
    fetchImpl,
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.key },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: hint ? `${TRANSCRIBE_PROMPT} ${hint} Spell these exactly when they are said.` : TRANSCRIBE_PROMPT },
              { inlineData: { mimeType, data: audioBase64 } },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      }),
    },
    'Gemini transcription'
  );
  const data = await res.json().catch(() => ({}));
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  return cleanTranscript(parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join(' '));
}

export function cleanTranscript(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^(transcript|transcription)\s*:\s*/i, '')
    .trim()
    .replace(/^["“]|["”]$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

type SpokenAudio = { audioBase64: string; mimeType: string };

/**
 * Finds the base64 audio in a provider response. Gemini has returned audio
 * in a few shapes across API versions (Interactions steps, output_audio,
 * generateContent inlineData), so look for any audio-typed data field.
 */
export function findAudioPayload(data: unknown): SpokenAudio | null {
  const seen = new Set<unknown>();
  const walk = (node: any): SpokenAudio | null => {
    if (!node || typeof node !== 'object' || seen.has(node)) return null;
    seen.add(node);
    const mime = String(node.mime_type ?? node.mimeType ?? '').toLowerCase();
    if (typeof node.data === 'string' && node.data.length > 64 && (node.type === 'audio' || mime.startsWith('audio'))) {
      return { audioBase64: node.data, mimeType: mime || 'audio/wav' };
    }
    for (const value of Array.isArray(node) ? node : Object.values(node)) {
      const hit = walk(value);
      if (hit) return hit;
    }
    return null;
  };
  return walk(data);
}

/** Raw PCM (audio/l16, audio/L16;rate=24000, audio/pcm) becomes WAV; WAV/MP3 pass through. */
export function toPlayableAudio(audio: SpokenAudio): SpokenAudio {
  const mime = audio.mimeType.toLowerCase();
  if (/audio\/(l16|pcm)/.test(mime)) {
    const rate = Number(mime.match(/rate=(\d+)/)?.[1]) || 24000;
    return { audioBase64: bytesToBase64(pcm16ToWav(base64ToBytes(audio.audioBase64), rate)), mimeType: 'audio/wav' };
  }
  return { audioBase64: audio.audioBase64, mimeType: mime.split(';')[0] || 'audio/wav' };
}

/** Text-to-speech in the assistant's voice. */
export async function synthesizeSpeech({
  text,
  style = 'cheerful',
  config = getSpeechConfig(),
  fetchImpl = fetch,
}: {
  text: string;
  style?: SpeechStyle;
  config?: SpeechConfig;
  fetchImpl?: typeof fetch;
}): Promise<SpokenAudio> {
  if (!config.provider || !config.key) throw new LlmUnavailableError('No speech provider configured');
  const delivery = VOICE_PERSONA_STYLE[style] ?? VOICE_PERSONA_STYLE.cheerful;

  if (config.provider === 'openai') {
    const base = (getEnv('LLM_BASE_URL') ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    const res = await request(
      fetchImpl,
      `${base}/audio/speech`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: getEnv('DR_QUACK_TTS_MODEL') ?? 'gpt-4o-mini-tts',
          voice: getEnv('DR_QUACK_TTS_VOICE') ?? 'onyx',
          input: text,
          instructions: delivery,
          response_format: 'mp3',
        }),
      },
      'OpenAI speech'
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { audioBase64: bytesToBase64(bytes), mimeType: 'audio/mpeg' };
  }

  const model = getEnv('DR_QUACK_TTS_MODEL') ?? 'gemini-3.8-flash-tts';
  const voice = getEnv('DR_QUACK_TTS_VOICE') ?? 'Charon';
  const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': config.key };

  let data: unknown;
  try {
    // Current Gemini TTS: the Interactions API. Style goes in speech metadata
    // so the transcript is read verbatim.
    const res = await request(
      fetchImpl,
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          input: [
            {
              type: 'user_input',
              content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: delivery }] }],
            },
          ],
          response_format: { type: 'audio', mime_type: 'audio/wav' },
          generation_config: { speech_config: [{ voice }] },
        }),
      },
      'Gemini speech'
    );
    data = await res.json();
  } catch (err) {
    if (!(err instanceof LlmUnavailableError) || ![400, 404].includes(err.status)) throw err;
    // Older TTS models only speak generateContent.
    const res = await request(
      fetchImpl,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `Say in this voice (${delivery}): ${text}` }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
          },
        }),
      },
      'Gemini speech (generateContent)'
    );
    data = await res.json();
  }

  const audio = findAudioPayload(data);
  if (!audio) throw new LlmUnavailableError('Speech provider returned no audio');
  return toPlayableAudio(audio);
}
