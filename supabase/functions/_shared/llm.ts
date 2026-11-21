import { getEnv } from './supabase.ts';

export type LlmMessage = {
  role: 'user' | 'assistant' | 'tool';
  content: string;
};

export type LlmToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LlmToolCall = {
  name: string;
  args: Record<string, unknown>;
};

export type LlmCompletionResult = {
  text: string | null;
  toolCalls: LlmToolCall[];
  provider: 'gemini' | 'openai' | 'fallback';
  model: string;
};

export async function runLlmCompletion({
  model,
  systemPrompt,
  messages,
  tools = [],
  apiKey,
  fetchImpl = fetch,
}: {
  model: string;
  systemPrompt: string;
  messages: LlmMessage[];
  tools?: LlmToolSpec[];
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<LlmCompletionResult> {
  const key = apiKey ?? getEnv('LLM_API_KEY');
  if (!key) {
    return { text: null, toolCalls: [], provider: 'fallback', model };
  }

  const isOpenAi = /^gpt-|^o[134]-/i.test(model) || getEnv('LLM_PROVIDER') === 'openai';

  if (isOpenAi) {
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.map((m) => ({
            role: m.role === 'tool' ? 'assistant' : m.role,
            content: m.content,
          })),
        ],
        ...(tools.length
          ? {
              tools: tools.map((t) => ({
                type: 'function',
                function: {
                  name: t.name,
                  description: t.description,
                  parameters: t.parameters,
                },
              })),
            }
          : {}),
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI request failed (${res.status})`);
    }

    const data = await res.json();
    const choice = data?.choices?.[0]?.message;
    const toolCalls: LlmToolCall[] = (choice?.tool_calls ?? []).map((tc: any) => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        parsed = {};
      }
      return {
        name: tc.function?.name,
        args: parsed,
      };
    });

    return {
      text: choice?.content ?? null,
      toolCalls,
      provider: 'openai',
      model,
    };
  }

  // Gemini REST API
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(key)}`;

  const payload: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
  };

  if (tools.length) {
    payload.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Gemini request failed (${res.status})`);
  }

  const data = await res.json();
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const textParts = parts.filter((p) => typeof p.text === 'string').map((p) => p.text);
  const toolCalls: LlmToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p) => ({
      name: p.functionCall.name,
      args: p.functionCall.args ?? {},
    }));

  return {
    text: textParts.length ? textParts.join('\n').trim() : null,
    toolCalls,
    provider: 'gemini',
    model,
  };
}
