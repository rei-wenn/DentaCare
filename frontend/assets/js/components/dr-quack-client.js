// Dr. Quack — the one network client for the assistant.
// Every mode talks to the same Edge Function (`dr-quack`). The browser sends
// its JWT and, as a hint only, the role it is rendering for; the server
// resolves the real role from Supabase and answers 403 (asked for a role you
// do not hold) or 409 ROLE_CHANGED (stale hint) when they disagree.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession } from '../core/auth.js';

const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/dr-quack`;
const TIMEOUT_MS = 8000;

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
    if (roleHint) headers['x-assistant-role'] = roleHint;

    const res = await fetch(`${FUNCTION_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, stream: true }),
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
