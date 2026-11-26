// Provider-neutral LLM client used by the Dr. Quack assistant.
//
// Uses the Gemini Interactions API (`POST /v1/interactions`) by default with
// real-time SSE token streaming (`step.delta`) and multi-turn function calling,
// plus OpenAI-compatible chat completions when configured.
import { getEnv } from './supabase.ts';

export type LlmToolCall = {
  /** Provider call id so function_result steps pair with function_call steps. */
  id?: string;
  name: string;
  args: Record<string, unknown>;
};

export type LlmMessage = {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  /** assistant turns that asked for tools */
  toolCalls?: LlmToolCall[];
  /** Raw provider steps/parts for an assistant turn (Gemini thought signatures & function_call steps). */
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

export const DEFAULT_PATIENT_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_ADMIN_MODEL = 'gemini-4-hydrogen';

const DEFAULT_TIMEOUT_MS = 20_000;
/** Ceiling for one completion across retries and backup models, so a bad minute can't hang a chat. */
const DEFAULT_TOTAL_BUDGET_MS = 25_000;
const DEFAULT_GEMINI_FALLBACKS = 'gemini-3.5-flash-lite,gemini-4-hydrogen';
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const GEMINI_API_REVISION = '2026-05-20';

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
 * After this long without a first byte/answer from the main model, a backup
 * model is asked too and the first answer wins.
 * LLM_HEDGE_MS overrides it; 0 turns it off.
 */
const DEFAULT_HEDGE_MS = 2500;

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
 * Reasoning depth for Gemini Interactions API (`generation_config.thinking_level`).
 * - `gemini-3.5-flash-lite` / `gemini-3.6-flash` / `gemini-3.1-flash-lite` support `minimal | low | medium | high`.
 * - `gemini-4-*` (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`) and
 *   `gemini-3.8-flash` do NOT support `minimal`; asking for `minimal` maps straight to `low` so
 *   we never waste a 400 round trip stepping down.
 */
export function geminiThinkingConfig(
  model: string,
  level = getEnv('LLM_THINKING') ?? 'minimal'
): { thinking_level: string } | undefined {
  const wanted = level.trim().toLowerCase();
  if (!wanted || wanted === 'default') return undefined;
  if (!['minimal', 'low', 'medium', 'high', 'xhigh'].includes(wanted)) return undefined;

  const noMinimal = /^gemini-4-|^gemini-3\.8-|^gemini-3\.1-pro/i.test(model);
  const noXhigh = !/^gemini-4-(hydrogen|neon)/i.test(model);

  let effective = wanted;
  if (effective === 'minimal' && noMinimal) effective = 'low';
  if (effective === 'xhigh' && noXhigh) effective = 'high';
  return { thinking_level: effective };
}

function hasProperties(schema: Record<string, unknown> | undefined): boolean {
  const props = schema?.properties;
  return !!props && typeof props === 'object' && Object.keys(props as object).length > 0;
}

/** Legacy declaration helper kept for schema-shape callers; omits empty `properties`. */
export function toGeminiFunctionDeclarations(tools: LlmToolSpec[]) {
  return tools.map((t) => {
    const decl: Record<string, unknown> = { name: t.name, description: t.description };
    if (hasProperties(t.parameters)) decl.parameters = t.parameters;
    return decl;
  });
}

/** Interactions API tool declarations (`type: "function"`, omitting empty `properties`). */
export function toGeminiInteractionTools(tools: LlmToolSpec[]) {
  return tools.map((t) => {
    const decl: Record<string, unknown> = {
      type: 'function',
      name: t.name,
      description: t.description,
    };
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

/** Converts conversation history and tool turns into Gemini Interactions API `input` steps. */
export function toGeminiInteractionInput(messages: LlmMessage[]): Record<string, unknown>[] {
  const steps: Record<string, unknown>[] = [];
  for (const m of tidyConversation(messages)) {
    if (m.role === 'tool') {
      const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? {});
      steps.push({
        type: 'function_result',
        call_id: m.toolCallId ?? m.name ?? 'call_0',
        name: m.name ?? 'tool',
        result: [{ type: 'text', text }],
      });
      continue;
    }
    if (m.role === 'assistant') {
      if (Array.isArray(m.providerParts) && m.providerParts.length) {
        for (const rawStep of m.providerParts) {
          if (rawStep && typeof rawStep === 'object') {
            steps.push(rawStep as Record<string, unknown>);
          }
        }
        continue;
      }
      if (m.content) {
        steps.push({
          type: 'model_output',
          content: [{ type: 'text', text: m.content }],
        });
      }
      for (const [i, tc] of (m.toolCalls ?? []).entries()) {
        steps.push({
          type: 'function_call',
          id: tc.id ?? `call_${i}`,
          name: tc.name,
          arguments: tc.args ?? {},
        });
      }
      continue;
    }
    steps.push({
      type: 'user_input',
      content: [{ type: 'text', text: m.content }],
    });
  }
  return steps;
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

type ParsedGeminiTurn = {
  text: string | null;
  toolCalls: LlmToolCall[];
  steps: unknown[];
  finishReason?: string;
};

function parseInteractionSteps(steps: any[]): ParsedGeminiTurn {
  const textParts: string[] = [];
  const toolCalls: LlmToolCall[] = [];
  for (const [idx, step] of steps.entries()) {
    if (!step || typeof step !== 'object') continue;
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
          textParts.push(part.text);
        }
      }
    } else if (step.type === 'function_call' && typeof step.name === 'string') {
      let args: Record<string, unknown> = {};
      if (step.arguments && typeof step.arguments === 'object' && !Array.isArray(step.arguments)) {
        args = step.arguments as Record<string, unknown>;
      } else if (typeof step.arguments === 'string') {
        try {
          args = JSON.parse(step.arguments || '{}');
        } catch {
          args = {};
        }
      }
      toolCalls.push({
        id: typeof step.id === 'string' && step.id ? step.id : `call_${idx}`,
        name: step.name,
        args,
      });
    }
  }
  const joined = textParts.join('').trim();
  return { text: joined || null, toolCalls, steps };
}

function parseGeminiJsonPayload(data: any): ParsedGeminiTurn {
  if (Array.isArray(data?.steps)) {
    return parseInteractionSteps(data.steps);
  }
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    const text = data.output_text.trim();
    return {
      text,
      toolCalls: [],
      steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
    };
  }
  // Compatibility fallback if a test stub returns generateContent candidates shape.
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const textParts = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text);
  const toolCalls: LlmToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p, i) => ({
      id: `call_${i}`,
      name: p.functionCall.name,
      args: p.functionCall.args ?? {},
    }));
  const steps: unknown[] = [];
  const text = textParts.join('').trim();
  if (text) steps.push({ type: 'model_output', content: [{ type: 'text', text }] });
  for (const tc of toolCalls) {
    steps.push({ type: 'function_call', id: tc.id, name: tc.name, arguments: tc.args });
  }
  return {
    text: text || null,
    toolCalls,
    steps,
    finishReason: data?.candidates?.[0]?.finishReason ?? data?.status,
  };
}

/** Reads a Gemini Interactions SSE stream (`step.start`, `step.delta`, `step.stop`, `error`). */
async function readGeminiSseStream(
  res: Response,
  onFirstActivity?: () => void,
  onDelta?: (chunk: string) => void
): Promise<ParsedGeminiTurn> {
  if (!res.body) {
    const json = await res.json().catch(() => ({}));
    onFirstActivity?.();
    const parsed = parseGeminiJsonPayload(json);
    if (parsed.text) onDelta?.(parsed.text);
    return parsed;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const stepMap = new Map<number, Record<string, any>>();
  const argBuffers = new Map<number, string>();
  let activityMarked = false;

  // "Started answering" means real output: the first words or a tool call.
  // Stream housekeeping and thinking arrive at once even from a model that
  // then takes seconds to answer, and must not stop the backup model being asked.
  const markActivity = () => {
    if (!activityMarked) {
      activityMarked = true;
      onFirstActivity?.();
    }
  };

  const handleEventData = (rawData: string) => {
    const trimmed = rawData.trim();
    if (!trimmed || trimmed === '[DONE]') return;
    let payload: any;
    try {
      payload = JSON.parse(trimmed);
    } catch {
      return;
    }
    const eventType = payload?.event_type;
    if (eventType === 'error' || payload?.error) {
      const msg = payload?.error?.message ?? 'Gemini stream error';
      throw new LlmUnavailableError(msg, 502, JSON.stringify(payload.error ?? payload).slice(0, 500));
    }
    if (eventType === 'step.start' && typeof payload.index === 'number' && payload.step) {
      const step = { ...payload.step };
      if (step.type === 'model_output' && !Array.isArray(step.content)) step.content = [];
      if (step.type === 'function_call') markActivity();
      if (step.type === 'model_output' && step.content.some((c: any) => c?.type === 'text' && c.text)) markActivity();
      stepMap.set(payload.index, step);
      return;
    }
    if (eventType === 'step.delta' && typeof payload.index === 'number' && payload.delta) {
      const idx = payload.index;
      const delta = payload.delta;
      let step = stepMap.get(idx);
      if (!step) {
        step = { type: delta.type === 'arguments_delta' ? 'function_call' : delta.type?.startsWith('thought') ? 'thought' : 'model_output' };
        if (step.type === 'model_output') step.content = [];
        stepMap.set(idx, step);
      }
      if (delta.type === 'text' && typeof delta.text === 'string') {
        if (!Array.isArray(step.content)) step.content = [];
        const last = step.content[step.content.length - 1];
        if (last?.type === 'text') last.text += delta.text;
        else step.content.push({ type: 'text', text: delta.text });
        if (delta.text) {
          markActivity();
          onDelta?.(delta.text);
        }
      } else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') {
        markActivity();
        argBuffers.set(idx, (argBuffers.get(idx) ?? '') + delta.arguments);
      } else if (delta.type === 'thought_signature' && typeof delta.signature === 'string') {
        step.signature = (step.signature ?? '') + delta.signature;
      } else if (delta.type === 'thought_summary') {
        const chunk = typeof delta.content?.text === 'string' ? delta.content.text : typeof delta.summary === 'string' ? delta.summary : '';
        if (chunk) step.summary = (step.summary ?? '') + chunk;
      }
      return;
    }
    if (eventType === 'step.stop' && typeof payload.index === 'number') {
      const idx = payload.index;
      const rawArgs = argBuffers.get(idx);
      const step = stepMap.get(idx);
      if (step && rawArgs !== undefined) {
        try {
          step.arguments = JSON.parse(rawArgs);
        } catch {
          step.arguments = {};
        }
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const normalizedBlock = block.replace(/\r\n/g, '\n');
        const dataLines = normalizedBlock
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length) handleEventData(dataLines.join('\n'));
      }
      // Also support CRLF double-newline blocks if a server sends \r\n\r\n
      while ((boundary = buffer.indexOf('\r\n\r\n')) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 4);
        const dataLines = block
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length) handleEventData(dataLines.join('\n'));
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const block of buffer.split(/\r?\n\r?\n/)) {
        const dataLines = block
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length) handleEventData(dataLines.join('\n'));
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  // Finalize any buffered arguments if stream ended without step.stop
  for (const [idx, rawArgs] of argBuffers.entries()) {
    const step = stepMap.get(idx);
    if (step && (!step.arguments || Object.keys(step.arguments).length === 0)) {
      try {
        step.arguments = JSON.parse(rawArgs);
      } catch {
        step.arguments = {};
      }
    }
  }

  const orderedSteps = [...stepMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, step]) => step);
  return parseInteractionSteps(orderedSteps);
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

async function postGeminiInteraction({
  fetchImpl,
  url,
  init,
  timeoutMs,
  cancel,
  onFirstActivity,
  onDelta,
}: {
  fetchImpl: typeof fetch;
  url: string;
  init: RequestInit;
  timeoutMs: number;
  cancel?: AbortSignal;
  onFirstActivity?: () => void;
  onDelta?: (chunk: string) => void;
}): Promise<ParsedGeminiTurn> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCancel = () => controller.abort();
  cancel?.addEventListener('abort', onCancel);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(`[llm] Gemini request failed (${res.status}): ${detail.slice(0, 500)}`);
      throw new LlmUnavailableError(`Gemini request failed (${res.status})`, res.status, detail.slice(0, 500));
    }
    const contentType = (res.headers?.get?.('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/event-stream')) {
      return await readGeminiSseStream(res, onFirstActivity, onDelta);
    }
    const json = await res.json();
    onFirstActivity?.();
    const parsed = parseGeminiJsonPayload(json);
    if (parsed.text && !parsed.toolCalls.length) onDelta?.(parsed.text);
    return parsed;
  } catch (err) {
    if (err instanceof LlmUnavailableError) throw err;
    const aborted = (err as Error)?.name === 'AbortError';
    console.error(`[llm] Gemini ${aborted ? 'timed out' : 'unreachable'}:`, err);
    throw new LlmUnavailableError(`Gemini ${aborted ? 'timed out' : 'unreachable'}`);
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
  timeoutMs = DEFAULT_TIMEOUT_MS,
  totalBudgetMs = DEFAULT_TOTAL_BUDGET_MS,
  retryDelayMs = 600,
  hedgeAfterMs = Number(getEnv('LLM_HEDGE_MS') ?? DEFAULT_HEDGE_MS),
  thinking,
  onDelta,
}: {
  model: string;
  systemPrompt: string;
  messages: LlmMessage[];
  tools?: LlmToolSpec[];
  apiKey?: string;
  fetchImpl?: typeof fetch;
  /** @deprecated Ignored by Gemini 3.5+ / Gemini 4 Interactions API; retained only for OpenAI compatibility. */
  temperature?: number;
  timeoutMs?: number;
  totalBudgetMs?: number;
  retryDelayMs?: number;
  /** Ask a backup model too when the main one is this slow (ms); 0 = never. */
  hedgeAfterMs?: number;
  /** Overrides LLM_THINKING for this call (voice replies ask for 'minimal'). */
  thinking?: string;
  /** Optional incremental text callback; enables Gemini SSE (`stream: true`) when provided. */
  onDelta?: (chunk: string) => void;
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
    if (text && !toolCalls.length) onDelta?.(text);
    return { text, toolCalls, provider: 'openai', model };
  }

  // Gemini Interactions API (`POST /v1/interactions`).
  const wantStream = typeof onDelta === 'function';
  const inputSteps = toGeminiInteractionInput(messages);
  const declaredTools = tools.length ? toGeminiInteractionTools(tools) : undefined;
  const thinkingLevel = (m: string) => thinkingOverride.get(m) ?? thinking ?? getEnv('LLM_THINKING') ?? 'minimal';

  const initFor = (m: string): RequestInit => {
    const generationConfig = geminiThinkingConfig(m, thinkingLevel(m));
    const payload: Record<string, unknown> = {
      model: m,
      store: false,
      ...(wantStream ? { stream: true } : {}),
      system_instruction: systemPrompt,
      input: inputSteps,
      ...(declaredTools ? { tools: declaredTools } : {}),
      ...(generationConfig ? { generation_config: generationConfig } : {}),
    };
    return {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
        'Api-Revision': GEMINI_API_REVISION,
        ...(wantStream ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify(payload),
    };
  };

  const deadline = Date.now() + totalBudgetMs;
  const send = (
    m: string,
    cancel?: AbortSignal,
    onFirstActivity?: () => void,
    deltaHandler?: (chunk: string) => void
  ) =>
    postGeminiInteraction({
      fetchImpl,
      url: GEMINI_INTERACTIONS_URL,
      init: initFor(m),
      timeoutMs: Math.max(1, Math.min(timeoutMs, deadline - Date.now())),
      cancel,
      onFirstActivity,
      onDelta: deltaHandler,
    });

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
      quotaPausedUntil.set(m, Date.now() + quotaPause);
      return 'quota';
    }
    return status === 429 || status === 500 || status === 503 ? 'busy' : 'other';
  };

  const spent = new Set<string>();

  /**
   * Asks `m`; if it hasn't started answering after hedgeAfterMs, asks `backup`
   * too and takes whichever responds first, cancelling the other so streams never
   * interleave.
   */
  const sendHedged = (m: string, backup: string) =>
    new Promise<{ parsed: ParsedGeminiTurn; model: string }>((resolve, reject) => {
      const mainCancel = new AbortController();
      const backupCancel = new AbortController();
      let settled = false;
      let streamOwner: string | null = null;
      let mainError: unknown;
      let mainDone = false;
      let backupState: 'idle' | 'running' | 'failed' = 'idle';

      const claimStream = (candidate: string) => {
        if (settled || streamOwner) return;
        streamOwner = candidate;
        clearTimeout(timer);
        if (candidate === m) backupCancel.abort();
        else mainCancel.abort();
      };

      const deltaFor = (candidate: string) =>
        onDelta
          ? (chunk: string) => {
              claimStream(candidate);
              if (streamOwner === candidate) onDelta(chunk);
            }
          : undefined;

      const win = (parsed: ParsedGeminiTurn, winner: string) => {
        if (settled) return;
        if (streamOwner && streamOwner !== winner) return;
        settled = true;
        clearTimeout(timer);
        (winner === m ? backupCancel : mainCancel).abort();
        resolve({ parsed, model: winner });
      };

      const loseIfAllFailed = () => {
        if (settled || !mainDone || backupState === 'running') return;
        settled = true;
        clearTimeout(timer);
        reject(mainError);
      };

      const timer = setTimeout(() => {
        if (settled || mainDone || streamOwner || isPaused(backup) || deadline - Date.now() <= 0) return;
        backupState = 'running';
        console.warn(`[llm] ${m} slow after ${hedgeAfterMs} ms, also asking ${backup}`);
        send(backup, backupCancel.signal, () => claimStream(backup), deltaFor(backup)).then(
          (parsed) => win(parsed, backup),
          (err) => {
            if (settled) return;
            backupState = 'failed';
            if (learn(backup, err) !== 'thinking') spent.add(backup);
            loseIfAllFailed();
          }
        );
      }, hedgeAfterMs);

      send(m, mainCancel.signal, () => claimStream(m), deltaFor(m)).then(
        (parsed) => win(parsed, m),
        (err) => {
          if (settled) return;
          mainDone = true;
          mainError = err;
          if (backupState === 'idle') clearTimeout(timer);
          loseIfAllFailed();
        }
      );
    });

  let parsed: ParsedGeminiTurn | undefined;
  let usedModel = model;
  let lastError: unknown;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (spent.has(attempt.model)) continue;
    if (isPaused(attempt.model)) {
      lastError ??= new LlmUnavailableError(`Gemini quota exhausted for ${attempt.model}`, 429);
      continue;
    }
    if (attempt.delayMs) await new Promise((r) => setTimeout(r, attempt.delayMs));
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      lastError ??= new LlmUnavailableError('Gemini timed out');
      break;
    }
    const backup =
      i === 0 && hedgeAfterMs > 0 && hedgeAfterMs < remaining
        ? fallbacks.find((m) => !isPaused(m) && !spent.has(m))
        : undefined;
    try {
      if (backup) {
        ({ parsed, model: usedModel } = await sendHedged(attempt.model, backup));
      } else {
        parsed = await send(attempt.model, undefined, undefined, onDelta);
        usedModel = attempt.model;
      }
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      const kind = learn(attempt.model, err);
      if (kind === 'thinking') {
        i--;
        continue;
      }
      if (kind === 'quota') {
        while (attempts[i + 1]?.model === attempt.model) i++;
        continue;
      }
      if (attempt.primary && kind !== 'busy') {
        while (attempts[i + 1]?.primary) i++;
      }
    }
  }
  if (lastError || !parsed) throw lastError ?? new LlmUnavailableError('Gemini returned no response');

  if (!parsed.text && !parsed.toolCalls.length) {
    console.warn(`[llm] ${usedModel} returned no text (status: ${parsed.finishReason ?? 'unknown'})`);
  }

  return {
    text: parsed.text,
    toolCalls: parsed.toolCalls,
    provider: 'gemini',
    model: usedModel,
    providerParts: parsed.steps.length ? parsed.steps : undefined,
  };
}
