// Provider-neutral LLM client used by the Dr. Quack assistant.
//
// Supports Gemini (default) and OpenAI-compatible chat completions with real,
// multi-turn function calling: the model asks for a tool, the server runs it
// and sends the result back as a native tool-result message, and the model
// then answers in its own words. Earlier versions sent one request and never
// returned tool results, so the model could not answer from clinic data.
import { getEnv } from './supabase.ts';

export type LlmToolCall = {
  /** Provider call id (OpenAI); generated for Gemini so results can be paired. */
  id?: string;
  name: string;
  args: Record<string, unknown>;
};

export type LlmMessage = {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /** assistant turns that asked for tools */
  toolCalls?: LlmToolCall[];
  /** Raw provider parts for an assistant turn (Gemini thought signatures must be echoed back). */
  providerParts?: unknown[];
  /** tool turns: which call this answers */
  toolCallId?: string;
  name?: string;
};

export type LlmToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LlmCompletionResult = {
  text: string | null;
  toolCalls: LlmToolCall[];
  provider: 'gemini' | 'openai' | 'fallback';
  model: string;
  providerParts?: unknown[];
};

/** Raised when the model provider cannot be reached or refuses the request. */
export class LlmUnavailableError extends Error {
  status: number;
  /** Start of the provider's error body, when it sent one. */
  detail: string;
  constructor(message: string, status = 0, detail = '') {
    super(message);
    this.name = 'LlmUnavailableError';
    this.status = status;
    this.detail = detail;
  }
}

const DEFAULT_TIMEOUT_MS = 25_000;
/** Ceiling for one completion across retries and backup models, so a bad minute can't hang a chat. */
const DEFAULT_TOTAL_BUDGET_MS = 30_000;
const DEFAULT_GEMINI_FALLBACKS = 'gemini-flash-lite-latest,gemini-flash-latest';

/**
 * Models whose quota ran out, and until when to leave them alone. Per
 * function instance; a fresh instance simply finds out again with one request.
 */
const quotaPausedUntil = new Map<string, number>();

/**
 * Models that refused a thinking setting, and the level that works for them.
 * Remembered per instance so the refusal costs one round trip, not one per message.
 */
const thinkingOverride = new Map<string, string>();

export function resetLlmQuotaMemory(): void {
  quotaPausedUntil.clear();
  thinkingOverride.clear();
}

/** Next thinking level to try after a model refused one: minimal -> low -> no setting at all. */
function lowerThinking(level: string): string {
  return level === 'minimal' ? 'low' : 'default';
}

/**
 * After this long without an answer from the main model, a backup model is
 * asked too and the first answer wins. A stalled free-tier request used to
 * hold a reply for up to the full 25 s timeout before anything else was tried.
 * LLM_HEDGE_MS overrides it; 0 turns it off.
 */
const DEFAULT_HEDGE_MS = 6000;

/**
 * How long to skip a model after a 429. A daily cap (the free tier's
 * "requests per day") lasts until Google resets it, so the model is skipped
 * for an hour; a per-minute cap for a minute. 0 = a plain "busy", worth a retry.
 */
export function quotaPauseMs(status: number, detail = ''): number {
  if (status !== 429) return 0;
  if (/per ?day|PerDay|daily/i.test(detail)) return 60 * 60_000;
  if (/quota|RESOURCE_EXHAUSTED|per ?minute|PerMinute/i.test(detail)) return 60_000;
  return 0;
}

/**
 * Reasoning depth for Gemini. Flash models "think" before answering by default,
 * which was most of each reply's wait. A front-desk chat needs almost none:
 * the clinic facts are in the prompt and the tools do the lookups.
 * LLM_THINKING: minimal (default) | low | medium | high | default (send nothing).
 * A model that refuses "minimal" is stepped down to "low", then to no setting.
 */
export function geminiThinkingConfig(model: string, level = getEnv('LLM_THINKING') ?? 'minimal') {
  const wanted = level.trim().toLowerCase();
  if (!wanted || wanted === 'default') return undefined;
  // Gemini 2.x takes a token budget; Flash/Flash-Lite can switch thinking off, Pro cannot.
  const v2 = /gemini-2\.\d/i.exec(model);
  if (v2) {
    if (/pro/i.test(model)) return undefined;
    const budgets: Record<string, number> = { minimal: 0, low: 0, medium: 1024, high: -1 };
    const budget = budgets[wanted];
    return budget === undefined ? undefined : { thinkingBudget: budget };
  }
  // Gemini 3+ (and the -latest aliases) take a named level.
  if (!['minimal', 'low', 'medium', 'high'].includes(wanted)) return undefined;
  return { thinkingLevel: wanted };
}

function hasProperties(schema: Record<string, unknown> | undefined): boolean {
  const props = schema?.properties;
  return !!props && typeof props === 'object' && Object.keys(props as object).length > 0;
}

/**
 * Gemini rejects an OBJECT schema with an empty `properties` map
 * ("properties: should be non-empty for OBJECT type"), which made every
 * request that carried a no-argument tool fail. Such tools are declared
 * without `parameters` instead.
 */
export function toGeminiFunctionDeclarations(tools: LlmToolSpec[]) {
  return tools.map((t) => {
    const decl: Record<string, unknown> = { name: t.name, description: t.description };
    if (hasProperties(t.parameters)) decl.parameters = t.parameters;
    return decl;
  });
}

/**
 * Providers want a conversation that starts with the user and alternates
 * cleanly. History from the browser can start mid-conversation or contain two
 * user turns in a row (a reply that failed to arrive), so tidy it up here.
 */
function tidyConversation(messages: LlmMessage[]): LlmMessage[] {
  const out: LlmMessage[] = [];
  for (const m of messages) {
    if (!out.length && m.role !== 'user') continue;
    const prev = out[out.length - 1];
    const plain = (x: LlmMessage) => x.role !== 'tool' && !x.toolCalls?.length;
    if (prev && prev.role === m.role && plain(prev) && plain(m)) {
      prev.content = `${prev.content}\n\n${m.content}`.trim();
      continue;
    }
    out.push({ ...m });
  }
  return out;
}

function toGeminiContents(messages: LlmMessage[]) {
  const contents: Array<{ role: 'user' | 'model'; parts: unknown[] }> = [];
  for (const m of tidyConversation(messages)) {
    if (m.role === 'tool') {
      let response: unknown;
      try {
        response = JSON.parse(m.content);
      } catch {
        response = { result: m.content };
      }
      if (!response || typeof response !== 'object' || Array.isArray(response)) {
        response = { result: response };
      }
      const part = { functionResponse: { name: m.name ?? 'tool', response } };
      const prev = contents[contents.length - 1];
      // All results for one model turn travel together in one user turn.
      if (prev && prev.role === 'user' && prev.parts.every((p: any) => p.functionResponse)) {
        prev.parts.push(part);
      } else {
        contents.push({ role: 'user', parts: [part] });
      }
      continue;
    }
    if (m.role === 'assistant') {
      if (Array.isArray(m.providerParts) && m.providerParts.length) {
        contents.push({ role: 'model', parts: m.providerParts });
        continue;
      }
      const parts: unknown[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls ?? []) parts.push({ functionCall: { name: tc.name, args: tc.args ?? {} } });
      if (parts.length) contents.push({ role: 'model', parts });
      continue;
    }
    contents.push({ role: 'user', parts: [{ text: m.content }] });
  }
  return contents;
}

function toOpenAiMessages(systemPrompt: string, messages: LlmMessage[]) {
  const out: unknown[] = [{ role: 'system', content: systemPrompt }];
  for (const m of tidyConversation(messages)) {
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.toolCallId ?? m.name ?? 'call', content: m.content });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc, i) => ({
          id: tc.id ?? `call_${i}`,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.args ?? {}) },
        })),
      });
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }
  return out;
}

async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  label: string,
  timeoutMs: number,
  cancel?: AbortSignal
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCancel = () => controller.abort();
  cancel?.addEventListener('abort', onCancel);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[llm] ${label} request failed (${res.status}): ${detail.slice(0, 500)}`);
      throw new LlmUnavailableError(`${label} request failed (${res.status})`, res.status, detail.slice(0, 500));
    }
    return await res.json();
  } catch (err) {
    if (err instanceof LlmUnavailableError) throw err;
    const aborted = (err as Error)?.name === 'AbortError';
    console.error(`[llm] ${label} ${aborted ? 'timed out' : 'unreachable'}:`, err);
    throw new LlmUnavailableError(`${label} ${aborted ? 'timed out' : 'unreachable'}`);
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', onCancel);
  }
}

export async function runLlmCompletion({
  model,
  systemPrompt,
  messages,
  tools = [],
  apiKey,
  fetchImpl = fetch,
  temperature = 0.5,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  totalBudgetMs = DEFAULT_TOTAL_BUDGET_MS,
  retryDelayMs = 700,
  hedgeAfterMs = Number(getEnv('LLM_HEDGE_MS') ?? DEFAULT_HEDGE_MS),
  thinking,
}: {
  model: string;
  systemPrompt: string;
  messages: LlmMessage[];
  tools?: LlmToolSpec[];
  apiKey?: string;
  fetchImpl?: typeof fetch;
  temperature?: number;
  timeoutMs?: number;
  totalBudgetMs?: number;
  retryDelayMs?: number;
  /** Ask a backup model too when the main one is this slow (ms); 0 = never. */
  hedgeAfterMs?: number;
  /** Overrides LLM_THINKING for this call (voice replies ask for 'minimal'). */
  thinking?: string;
}): Promise<LlmCompletionResult> {
  const key = apiKey ?? getEnv('LLM_API_KEY') ?? getEnv('GEMINI_API_KEY') ?? getEnv('OPENAI_API_KEY');
  if (!key) {
    return { text: null, toolCalls: [], provider: 'fallback', model };
  }

  const isOpenAi = /^gpt-|^o[134]-?/i.test(model) || getEnv('LLM_PROVIDER') === 'openai';

  if (isOpenAi) {
    const base = (getEnv('LLM_BASE_URL') ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    const data = await postJson(
      fetchImpl,
      `${base}/chat/completions`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature,
          messages: toOpenAiMessages(systemPrompt, messages),
          ...(tools.length
            ? {
                tools: tools.map((t) => ({
                  type: 'function',
                  function: { name: t.name, description: t.description, parameters: t.parameters },
                })),
              }
            : {}),
        }),
      },
      'OpenAI',
      timeoutMs
    );

    const choice = data?.choices?.[0]?.message;
    const toolCalls: LlmToolCall[] = (choice?.tool_calls ?? []).map((tc: any, i: number) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        parsed = {};
      }
      return { id: tc.id ?? `call_${i}`, name: tc.function?.name, args: parsed };
    });
    const text = typeof choice?.content === 'string' && choice.content.trim() ? choice.content.trim() : null;
    return { text, toolCalls, provider: 'openai', model };
  }

  // Gemini REST API. Busy/overloaded answers (429/500/503) are retried briefly,
  // then LLM_FALLBACK_MODEL (if set) gets one try before giving up.
  const geminiUrl = (m: string) =>
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;

  const basePayload: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: toGeminiContents(messages),
  };
  if (tools.length) {
    basePayload.tools = [{ functionDeclarations: toGeminiFunctionDeclarations(tools) }];
  }
  // A model that refused a thinking level is asked again one level lower (remembered per model).
  const thinkingLevel = (m: string) => thinkingOverride.get(m) ?? thinking ?? getEnv('LLM_THINKING') ?? 'minimal';
  const initFor = (m: string): RequestInit => {
    const thinkingConfig = geminiThinkingConfig(m, thinkingLevel(m));
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        ...basePayload,
        generationConfig: { temperature, ...(thinkingConfig ? { thinkingConfig } : {}) },
      }),
    };
  };
  const deadline = Date.now() + totalBudgetMs;
  const send = (m: string, cancel?: AbortSignal) =>
    postJson(fetchImpl, geminiUrl(m), initFor(m), 'Gemini', Math.max(1, Math.min(timeoutMs, deadline - Date.now())), cancel);
  // Backups: LLM_FALLBACK_MODEL (comma-separated; "none" turns them off), else
  // Google's own aliases for its current Flash-Lite and Flash models.
  const fallbackSetting = getEnv('LLM_FALLBACK_MODEL') ?? DEFAULT_GEMINI_FALLBACKS;
  const fallbacks =
    fallbackSetting.trim().toLowerCase() === 'none'
      ? []
      : [...new Set(fallbackSetting.split(',').map((m) => m.trim()).filter((m) => m && m !== model))];
  const attempts: Array<{ model: string; delayMs: number; primary: boolean }> = [
    { model, delayMs: 0, primary: true },
    { model, delayMs: retryDelayMs, primary: true },
    ...fallbacks.map((m) => ({ model: m, delayMs: 0, primary: false })),
  ];
  const isPaused = (m: string) => (quotaPausedUntil.get(m) ?? 0) > Date.now();

  /** Learns from a failed request. Returns 'thinking' when the same model should be asked again lower. */
  const learn = (m: string, err: unknown): 'thinking' | 'quota' | 'busy' | 'other' => {
    const status = (err as LlmUnavailableError)?.status;
    const detail = (err as LlmUnavailableError)?.detail ?? '';
    const level = thinkingLevel(m);
    if (status === 400 && /thinking/i.test(detail) && level !== 'default') {
      thinkingOverride.set(m, lowerThinking(level));
      return 'thinking';
    }
    const quotaPause = quotaPauseMs(status, detail);
    if (quotaPause) {
      // A spent quota won't come back in 700 ms: pause this model and go straight to a backup.
      quotaPausedUntil.set(m, Date.now() + quotaPause);
      return 'quota';
    }
    return status === 429 || status === 500 || status === 503 ? 'busy' : 'other';
  };

  // Backups already asked alongside the main model (and failed), not worth a second try.
  const spent = new Set<string>();

  /**
   * Asks `m`; if it hasn't answered after hedgeAfterMs, asks `backup` too and
   * takes whichever answers first, cancelling the other. Rejects with the main
   * model's error when neither answers, so the usual retry rules apply.
   */
  const sendHedged = (m: string, backup: string) =>
    new Promise<{ data: any; model: string }>((resolve, reject) => {
      const mainCancel = new AbortController();
      const backupCancel = new AbortController();
      let settled = false;
      let mainError: unknown;
      let mainDone = false;
      let backupState: 'idle' | 'running' | 'failed' = 'idle';
      const win = (data: any, winner: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        (winner === m ? backupCancel : mainCancel).abort();
        resolve({ data, model: winner });
      };
      const loseIfAllFailed = () => {
        if (settled || !mainDone || backupState === 'running') return;
        settled = true;
        clearTimeout(timer);
        reject(mainError);
      };
      const timer = setTimeout(() => {
        if (settled || mainDone || isPaused(backup) || deadline - Date.now() <= 0) return;
        backupState = 'running';
        console.warn(`[llm] ${m} slow after ${hedgeAfterMs} ms, also asking ${backup}`);
        send(backup, backupCancel.signal).then(
          (data) => win(data, backup),
          (err) => {
            if (settled) return;
            backupState = 'failed';
            if (learn(backup, err) !== 'thinking') spent.add(backup);
            loseIfAllFailed();
          }
        );
      }, hedgeAfterMs);
      send(m, mainCancel.signal).then(
        (data) => win(data, m),
        (err) => {
          if (settled) return;
          mainDone = true;
          mainError = err;
          // Failed fast, before the backup was asked: normal retry rules decide what's next.
          if (backupState === 'idle') clearTimeout(timer);
          loseIfAllFailed();
        }
      );
    });

  let data: any;
  let usedModel = model;
  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (spent.has(attempt.model)) continue;
    if (isPaused(attempt.model)) {
      // Out of quota a moment ago: don't spend a round trip finding out again.
      lastError ??= new LlmUnavailableError(`Gemini quota exhausted for ${attempt.model}`, 429);
      continue;
    }
    if (attempt.delayMs) await new Promise((r) => setTimeout(r, attempt.delayMs));
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError ??= new LlmUnavailableError('Gemini timed out');
      break;
    }
    // Only the first ask of the main model is hedged; retries are already short.
    const backup =
      i === 0 && hedgeAfterMs > 0 && hedgeAfterMs < remaining
        ? fallbacks.find((m) => !isPaused(m) && !spent.has(m))
        : undefined;
    try {
      if (backup) {
        ({ data, model: usedModel } = await sendHedged(attempt.model, backup));
      } else {
        data = await send(attempt.model);
        usedModel = attempt.model;
      }
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      const kind = learn(attempt.model, err);
      if (kind === 'thinking') {
        // This model doesn't take that thinking setting: same model again, one level lower.
        i--;
        continue;
      }
      if (kind === 'quota') {
        while (attempts[i + 1]?.model === attempt.model) i++;
        continue;
      }
      // Only a busy main model is worth retrying; anything else skips to the backups.
      if (attempt.primary && kind !== 'busy') {
        while (attempts[i + 1]?.primary) i++;
      }
    }
  }
  if (lastError) throw lastError;

  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const textParts = parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text);
  const toolCalls: LlmToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p, i) => ({
      id: `call_${i}`,
      name: p.functionCall.name,
      args: p.functionCall.args ?? {},
    }));
  // Gemini splits one answer across parts mid-sentence; they join back seamlessly.
  const text = textParts.join('').trim();
  if (!text && !toolCalls.length) {
    // Visible in the function logs when a reply comes back empty.
    console.warn(`[llm] ${usedModel} returned no text (finishReason: ${data?.candidates?.[0]?.finishReason ?? 'unknown'})`);
  }

  return {
    text: text || null,
    toolCalls,
    provider: 'gemini',
    model: usedModel,
    providerParts: parts.length ? parts : undefined,
  };
}
