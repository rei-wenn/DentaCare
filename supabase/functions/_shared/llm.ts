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

export function resetLlmQuotaMemory(): void {
  quotaPausedUntil.clear();
}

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
 * which was most of each reply's wait. A front-desk chat needs little of it.
 * LLM_THINKING: minimal | low (default) | medium | high | default (send nothing).
 */
export function geminiThinkingConfig(model: string, level = getEnv('LLM_THINKING') ?? 'low') {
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
  timeoutMs: number
): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
  // Models that refused the thinking setting are asked again without it.
  const noThinking = new Set<string>();
  const initFor = (m: string): RequestInit => {
    const thinkingConfig = noThinking.has(m) ? undefined : geminiThinkingConfig(m, thinking);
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

  let data: any;
  let usedModel = model;
  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const pausedUntil = quotaPausedUntil.get(attempt.model) ?? 0;
    if (pausedUntil > Date.now()) {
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
    try {
      data = await postJson(fetchImpl, geminiUrl(attempt.model), initFor(attempt.model), 'Gemini', Math.min(timeoutMs, remaining));
      usedModel = attempt.model;
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      const status = (err as LlmUnavailableError).status;
      const detail = (err as LlmUnavailableError).detail ?? '';
      if (status === 400 && /thinking/i.test(detail) && !noThinking.has(attempt.model)) {
        // This model doesn't take that thinking setting: same model again, without it.
        noThinking.add(attempt.model);
        i--;
        continue;
      }
      const quotaPause = quotaPauseMs(status, detail);
      if (quotaPause) {
        // A spent quota won't come back in 700 ms: pause this model and go straight to a backup.
        quotaPausedUntil.set(attempt.model, Date.now() + quotaPause);
        while (attempts[i + 1]?.model === attempt.model) i++;
        continue;
      }
      // Only a busy main model is worth retrying; anything else skips to the backups.
      const busy = status === 429 || status === 500 || status === 503;
      if (attempt.primary && !busy) {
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
