// Dr. Quack — the one network client for the assistant.
// Every mode talks to the same Edge Function (`dr-quack`). The browser sends
// its JWT and, as a hint only, the role it is rendering for; the server
// resolves the real role from Supabase and answers 403 (asked for a role you
// do not hold) or 409 ROLE_CHANGED (stale hint) when they disagree.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession } from '../core/auth.js';

const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/dr-quack`;
// A reply can take several model + database round trips (look up a patient,
// then their record), so allow well beyond a single request's latency.
const TIMEOUT_MS = 45000;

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

export function parseSsePayload(sseText) {
  const blocks = String(sseText || '').split(/\r?\n\r?\n/);
  let latest = null;
  for (const block of blocks) {
    const dataLine = block.split(/\r?\n/).find((line) => line.startsWith('data:'));
    if (!dataLine) continue;
    try {
      const parsed = JSON.parse(dataLine.slice(5).trim());
      if (parsed && typeof parsed === 'object' && 'ok' in parsed) latest = parsed;
    } catch {
      // Ignore partial chunks / empty done payload
    }
  }
  return latest;
}

/**
 * Calls the assistant. Resolves to one of:
 *   { ok: true, data }                    success payload (includes role & persona)
 *   { ok: false, status, error }          the server refused (error.code, error.message)
 *   { ok: false, status: 0, error: null } network failure or timeout
 */
export async function callDrQuack(payload = {}, { path = '', roleHint = null } = {}) {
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
    // The role hint travels in the body: a custom header would need its own
    // CORS allowance, and older deployments did not grant one, so the browser
    // blocked every chat message before it reached the server.
    const body = { ...payload, stream: true };
    if (roleHint) body.role = roleHint;

    const res = await fetch(`${FUNCTION_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('text/event-stream')
      ? parseSsePayload(await res.text())
      : await res.json().catch(() => null);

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

/**
 * Server voice is optional: without a model key (503 VOICE_UNAVAILABLE), or
 * on a deployment that predates these routes, the browser's own engines are
 * used. `unavailable` tells the voice module to stop trying for this page.
 */
function voiceUnavailable(res) {
  const code = res?.error?.code;
  return (
    code === 'VOICE_UNAVAILABLE' ||
    res?.status === 404 ||
    // An older deployment treats /speak as a chat message with no text.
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
