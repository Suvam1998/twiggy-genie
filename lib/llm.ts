/** Minimal streaming client for any OpenAI-compatible endpoint (Gemini, Groq, OpenRouter). */
import { AppError } from './errors';

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; [extra: string]: unknown }
export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
export interface Usage { input: number; output: number }

export async function complete(
  messages: Message[],
  tools: object[],
  onText: (delta: string) => void,
): Promise<{ message: Message; usage: Usage }> {
  const base = (process.env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, '');
  const key = process.env.LLM_API_KEY;
  if (!key) throw new AppError('LLM_NOT_CONFIGURED', 'LLM_API_KEY is not set on the server', 500);

  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || 'gemini-3.8-flash',
        messages, tools, stream: true, stream_options: { include_usage: true },
      }),
    });
    if (res.ok || attempt >= 2 || (res.status !== 429 && res.status < 500)) break;
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1) ** 2));
  }
  if (!res.ok || !res.body) {
    console.error('LLM error', res.status, (await res.text()).slice(0, 500));
    throw new AppError('LLM_ERROR', res.status === 429 ? 'The AI model is rate limited. Try again in a minute.' : 'The AI model request failed.', 502);
  }

  let content = '';
  const calls: ToolCall[] = [];
  const usage = { input: 0, output: 0 };
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      const data = line.match(/^data:\s*(.*?)\r?$/)?.[1];
      if (!data || data === '[DONE]') continue;
      const json = JSON.parse(data);
      if (json.usage) {
        usage.input = json.usage.prompt_tokens ?? 0;
        usage.output = json.usage.completion_tokens ?? 0;
      }
      const delta = json.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        content += delta.content;
        onText(delta.content);
      }
      for (const [i, part] of (delta.tool_calls ?? []).entries()) {
        // Some providers omit `index` and send one whole call per entry, each with its own id.
        const index = part.index ?? (part.id ? calls.length : Math.max(calls.length - 1, i));
        const call = (calls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        const { index: _, function: fn, id, type: __, ...extra } = part;
        if (id) call.id = id;
        if (fn?.name) call.function.name = fn.name;
        if (fn?.arguments) call.function.arguments += fn.arguments;
        Object.assign(call, extra); // Gemini needs its thought signature sent back unchanged.
      }
    }
  }
  const toolCalls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
  return {
    message: { role: 'assistant', content: content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
    usage,
  };
}
