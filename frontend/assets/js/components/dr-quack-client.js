// Dr. Quack — the one network client for the assistant.
// Every mode talks to the same Edge Function (`dr-quack`) over real-time SSE
// (`event: status`, `event: delta`, `event: message`, `event: done`), firing
// live callbacks as Gemini streams tokens and executes clinic tools.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession } from '../core/auth.js';

const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/dr-quack`;
const TIMEOUT_MS = 35000;

export function getGuestSessionToken() {
  const key = 'dentacare:dr-quack-guest-token';
  try {
    let tok = sessionStorage.getItem(key);
    if (!tok) {
      tok = crypto.randomUUID?.() ?? `guest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(key, tok);
    }
    return tok;
  } catch {
    return 'guest-ephemeral';
  }
}

function parseSseBlock(block) {
  const lines = String(block || '').split(/\r?\n/);
  const eventLine = lines.find((line) => line.startsWith('event:'));
  const dataLines = lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim());
  if (!dataLines.length) return null;
  const event = eventLine ? eventLine.slice(6).trim() : 'message';
  try {
    const parsed = JSON.parse(dataLines.join('\n'));
    return parsed && typeof parsed === 'object' ? { event, data: parsed } : null;
  } catch {
    return null;
  }
}

export function parseSsePayload(sseText) {
  const blocks = String(sseText || '').split(/\r?\n\r?\n/);
  let latest = null;
  for (const block of blocks) {
    const item = parseSseBlock(block);
    if (!item) continue;
    if (item.event === 'message' || ('ok' in item.data && item.event !== 'error')) {
      latest = item.data;
    }
  }
  return latest;
}

async function consumeSseStream(res, { onDelta, onStatus }) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    return { latest: parseSsePayload(await res.text()), streamError: null };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let latest = null;
  let streamError = null;

  const handleBlock = (block) => {
    const item = parseSseBlock(block);
    if (!item) return;
    if (item.event === 'status' && typeof item.data.label === 'string') {
      onStatus?.(item.data.label);
    } else if (item.event === 'delta' && typeof item.data.text === 'string') {
      onDelta?.(item.data.text);
    } else if (item.event === 'error') {
      streamError = item.data.error ?? { code: 'STREAM_ERROR', message: 'Assistant stream interrupted.' };
    } else if (item.event === 'message' || 'ok' in item.data) {
      latest = item.data;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        handleBlock(block);
      }
    }
    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim()) {
      for (const block of buffer.split('\n\n')) handleBlock(block);
    }
  } finally {
    reader.releaseLock?.();
  }
  return { latest, streamError };
}

/**
 * Calls the assistant. Resolves to one of:
 *   { ok: true, data }                    success payload (includes role & persona)
 *   { ok: false, status, error }          the server refused (error.code, error.message)
 *   { ok: false, status: 0, error: null } network failure or timeout
 */
export async function callDrQuack(
  payload = {},
  { path = '', roleHint = null, onDelta = null, onStatus = null } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const session = await getSession().catch(() => null);
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`,
      'x-session-token': getGuestSessionToken(),
    };
    const isVoiceBinaryRoute = path === '/transcribe' || path === '/speak';
    const body = isVoiceBinaryRoute ? { ...payload } : { ...payload, stream: true };
    if (roleHint) body.role = roleHint;

    const res = await fetch(`${FUNCTION_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const { latest, streamError } = await consumeSseStream(res, { onDelta, onStatus });
      if (res.ok && latest?.ok) return { ok: true, data: latest };
      return { ok: false, status: res.status || 502, error: streamError ?? latest?.error ?? null };
    }

    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) return { ok: true, data };
    return { ok: false, status: res.status, error: data?.error ?? null };
  } catch {
    return { ok: false, status: 0, error: null };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Voice (server speech) ----------

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function voiceUnavailable(res) {
  const code = res?.error?.code;
  return (
    code === 'VOICE_UNAVAILABLE' ||
    res?.status === 404 ||
    (code === 'VALIDATION_ERROR' && /message or toolCall/i.test(res?.error?.message || ''))
  );
}

/** Recorded clip -> { ok, text } | { ok: false, unavailable } */
export async function transcribeSpeech(blob, mimeType, { lang } = {}) {
  let audio;
  try {
    audio = await blobToBase64(blob);
  } catch {
    return { ok: false };
  }
  const res = await callDrQuack({ audio, mimeType, lang }, { path: '/transcribe' });
  if (res.ok) return { ok: true, text: String(res.data.text || '') };
  return { ok: false, unavailable: voiceUnavailable(res) };
}

/** Reply text -> { ok, blob } (playable audio) | { ok: false, unavailable } */
export async function synthesizeSpeech(text, style) {
  const res = await callDrQuack({ text, style }, { path: '/speak' });
  if (res.ok && typeof res.data.audio === 'string' && res.data.audio) {
    try {
      return { ok: true, blob: base64ToBlob(res.data.audio, res.data.mimeType || 'audio/wav') };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false, unavailable: voiceUnavailable(res) };
}
