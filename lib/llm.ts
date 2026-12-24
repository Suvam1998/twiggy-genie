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

/** One retry if the model stays silent, but never after text has already reached the user. */
export async function complete(messages: Message[], tools: object[], onText: (delta: string) => void) {
  let sent = false;
  const track = (delta: string) => {
    sent = true;
    onText(delta);
  };
  try {
    return await request(messages, tools, track);
  } catch (e) {
    if (sent || !(e instanceof AppError) || e.code !== 'LLM_TIMEOUT') throw e;
    return request(messages, tools, track);
  }
}

async function request(
  messages: Message[],
  tools: object[],
  onText: (delta: string) => void,
): Promise<{ message: Message; usage: Usage }> {
  const base = (process.env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, '');
  const key = process.env.LLM_API_KEY;
  if (!key) throw new AppError('LLM_NOT_CONFIGURED', 'LLM_API_KEY is not set on the server', 500);

  const model = process.env.LLM_MODEL || 'gemini-3.5-flash-lite';
  const idleMs = Number(process.env.LLM_TIMEOUT_MS) || 20_000;
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  // Gives up if the model sends nothing for a while, instead of hanging until the platform kills us.
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), idleMs);
  };
  const timedOut = () => new AppError('LLM_TIMEOUT', `The AI model (${model}) did not respond within ${idleMs / 1000} seconds.`, 504);
  const started = Date.now();

  let res: Response;
  for (let attempt = 0; ; attempt++) {
    alive();
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: abort.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        // Less thinking means faster replies; only sent to Gemini, as other providers may reject it.
        ...(base.includes('googleapis') ? { reasoning_effort: 'low' } : {}),
        messages, tools, stream: true, stream_options: { include_usage: true },
      }),
    }).catch((e) => {
      console.error('LLM request failed', model, Date.now() - started, 'ms', e.cause?.code ?? e.name);
      throw abort.signal.aborted ? timedOut() : new AppError('LLM_ERROR', 'Could not reach the AI model. Check LLM_BASE_URL.', 502);
    });
    if (res.ok || attempt >= 2 || (res.status !== 429 && res.status < 500)) break;
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1) ** 2));
  }
  if (!res.ok || !res.body) {
    clearTimeout(timer);
    console.error('LLM error', model, res.status, (await res.text()).slice(0, 500));
    throw new AppError('LLM_ERROR', res.status === 429 ? 'The AI model is rate limited. Try again in a minute.' : `The AI model request failed (HTTP ${res.status}, model ${model}).`, 502);
  }

  let content = '';
  const calls: ToolCall[] = [];
  const usage = { input: 0, output: 0 };
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      alive();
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
  } catch (e) {
    if (abort.signal.aborted) throw timedOut();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  console.log('LLM ok', model, Date.now() - started, 'ms');
  const toolCalls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
  return {
    message: { role: 'assistant', content: content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
    usage,
  };
}
