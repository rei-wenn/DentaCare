// The conversational tool loop shared by patient and staff mode.
//
//   user message -> model -> (tool calls -> run them -> results back to the model)* -> answer
//
// The model sees real tool results and answers in its own words, so a
// question like "do I owe anything?" gets "Yes, 1,200 pesos for your cleaning on
// Nov 3" instead of a canned "Here is what I found". Each role decides what a
// tool call means (run it, ask for a confirmation tap, queue it for approval);
// this loop only carries messages back and forth.
import {
  LlmUnavailableError,
  runLlmCompletion,
  type LlmMessage,
  type LlmToolCall,
  type LlmToolSpec,
} from '../_shared/llm.ts';

/** Rounds of tool use per user message before the loop asks for a final answer. */
export const MAX_AGENT_ROUNDS = 5;
const MAX_TOOL_RESULT_CHARS = 7000;

export type ToolOutcome = {
  /** What the model sees. Errors go here too, so the model can explain them. */
  result: Record<string, unknown>;
};

export type ToolRun = {
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
};

export type AgentLoopResult = {
  /** The model's final answer, or null when it gave none (no key, outage, round cap). */
  text: string | null;
  toolRuns: ToolRun[];
  /** 'fallback' when no model is configured. */
  provider: string;
  /** True when the provider failed (network, quota, bad request). */
  llmFailed: boolean;
};

/** Compact JSON for the model; long lists are cut with a note so it knows. */
export function serializeToolResult(result: unknown): string {
  let json: string;
  try {
    json = JSON.stringify(result ?? {});
  } catch {
    json = JSON.stringify({ error: 'Result could not be serialized.' });
  }
  if (json.length <= MAX_TOOL_RESULT_CHARS) return json;
  return JSON.stringify({
    truncated: true,
    note: 'Result was long and has been cut. Summarize what is shown and offer to narrow the search.',
    partial: json.slice(0, MAX_TOOL_RESULT_CHARS),
  });
}

export async function runAgentLoop({
  complete = runLlmCompletion,
  model,
  systemPrompt,
  messages,
  tools,
  executeTool,
  maxRounds = MAX_AGENT_ROUNDS,
  parallelTools = false,
  stopAfterRound,
  onDelta,
  onToolStart,
}: {
  complete?: typeof runLlmCompletion;
  model: string;
  systemPrompt: string;
  messages: LlmMessage[];
  tools: LlmToolSpec[];
  /** Runs one tool call. Throw only to abort the whole request (e.g. a forbidden tool). */
  executeTool: (call: LlmToolCall) => Promise<ToolOutcome>;
  maxRounds?: number;
  /**
   * Run one round's tool calls concurrently. Only for an executeTool that is
   * safe to call in parallel (results are still reported in call order).
   */
  parallelTools?: boolean;
  /**
   * Checked after each round's tools ran, with that round's runs. True ends the
   * loop without another model call: for results whose reply the caller can
   * write itself (a booking button, a Confirm card), each skipped round is a
   * full model round trip saved. The loop then returns text: null.
   */
  stopAfterRound?: (runs: ToolRun[]) => boolean;
  /** Live text token callback streamed from Gemini Interactions SSE. */
  onDelta?: (chunk: string) => void;
  /** Fired right before a round's tools run so the UI can show what is being checked. */
  onToolStart?: (toolNames: string[]) => void;
}): Promise<AgentLoopResult> {
  const transcript: LlmMessage[] = [...messages];
  const toolRuns: ToolRun[] = [];
  let provider = 'fallback';
  let lastText: string | null = null;
  let emptyRetried = false;

  for (let round = 0; round < maxRounds; round++) {
    let res;
    try {
      res = await complete({ model, systemPrompt, messages: transcript, tools, onDelta });
    } catch (err) {
      if (!(err instanceof LlmUnavailableError) && !(err instanceof Error)) throw err;
      console.error('[dr-quack] model call failed:', err);
      return { text: null, toolRuns, provider, llmFailed: true };
    }
    provider = res.provider;
    const calls = (res.toolCalls ?? []).filter((c) => c && typeof c.name === 'string' && c.name);
    if (res.provider === 'fallback' && !calls.length && !res.text) {
      // No model configured.
      return { text: null, toolRuns, provider, llmFailed: false };
    }

    if (!calls.length) {
      if (!res.text && !emptyRetried) {
        // Gemini sometimes ends a turn with no words (only thoughts). Ask once
        // more rather than falling back to a canned summary of the last tool.
        emptyRetried = true;
        round--;
        continue;
      }
      return { text: res.text, toolRuns, provider, llmFailed: false };
    }
    lastText = res.text ?? lastText;

    const withIds = calls.map((c, i) => ({ ...c, id: c.id ?? `call_${round}_${i}` }));
    transcript.push({
      role: 'assistant',
      content: res.text ?? '',
      toolCalls: withIds,
      providerParts: res.providerParts,
    });

    const prepared = withIds.map((call) => ({
      ...call,
      args: call.args && typeof call.args === 'object' ? call.args : {},
    }));
    onToolStart?.(prepared.map((c) => c.name));
    // Independent lookups ("my bills and my next visit") run side by side when the role allows it.
    let outcomes: ToolOutcome[];
    if (parallelTools) {
      outcomes = await Promise.all(prepared.map((call) => executeTool(call)));
    } else {
      outcomes = [];
      for (const call of prepared) outcomes.push(await executeTool(call));
    }
    const roundRuns: ToolRun[] = prepared.map((call, i) => ({
      name: call.name,
      args: call.args,
      result: outcomes[i].result,
    }));
    prepared.forEach((call, i) => {
      toolRuns.push(roundRuns[i]);
      transcript.push({
        role: 'tool',
        name: call.name,
        toolCallId: call.id,
        content: serializeToolResult(outcomes[i].result),
      });
    });
    if (stopAfterRound?.(roundRuns)) {
      // Whatever the model said before seeing the results is not an answer; the caller words it from the runs.
      return { text: null, toolRuns, provider, llmFailed: false };
    }
  }

  // Still calling tools after the round cap: the handler summarizes from the data.
  return { text: lastText, toolRuns, provider, llmFailed: false };
}

/** Today's date and time in the clinic's timezone, for relative dates like "tomorrow". */
export function describeNow(now: Date): string {
  const date = now.toLocaleDateString('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const time = now.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
  });
  const iso = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  return `Right now it is ${date}, ${time} in Manila (ISO date ${iso}, timezone Asia/Manila, UTC+8).`;
}
