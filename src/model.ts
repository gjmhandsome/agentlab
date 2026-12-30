import { cancellable } from './registry.ts';

export interface OpenAIOptions {
  readonly env?: { OPENAI_API_KEY?: string; OPENAI_MODEL?: string };
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

export type Model = (prompt: string, signal?: AbortSignal) => Promise<string>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function responseText(data: unknown): string {
  if (!record(data) || !Array.isArray(data.output) || data.error
      || (data.status !== undefined && data.status !== 'completed')) {
    throw new Error('Missing completed response');
  }
  const parts: string[] = [];
  for (const item of data.output) {
    if (!record(item) || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (record(part) && part.type === 'output_text' && typeof part.text === 'string') {
        parts.push(part.text);
      }
    }
  }
  const text = parts.join('\n').trim();
  if (!text) throw new Error('Missing response text');
  return text;
}

/** Environment access is opt-in. Importing the module and offline runs do no I/O. */
export function createOpenAIModel(options: OpenAIOptions = {}): Model {
  const env = options.env ?? process.env;
  const key = env.OPENAI_API_KEY?.trim();
  const model = env.OPENAI_MODEL?.trim();
  if (!key || !model) throw new Error('Set OPENAI_API_KEY and OPENAI_MODEL to enable model calls');
  const send = options.fetch ?? globalThis.fetch;
  const timeout = options.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) {
    throw new RangeError('Invalid model timeout');
  }

  return async (prompt, parent) => {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new TypeError('A prompt is required');
    const controller = new AbortController();
    const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      return await cancellable(signal, async () => {
        const response = await send('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, input: prompt, store: false }),
          redirect: 'error',
          signal,
        });
        if (!response.ok) throw new Error('Provider error');
        return responseText(await response.json());
      });
    } catch {
      // Never forward a provider body, transport exception, prompt or abort reason.
      if (parent?.aborted) throw new Error('Model request aborted');
      if (controller.signal.aborted) throw new Error('Model request timed out');
      throw new Error('Model request failed');
    } finally {
      clearTimeout(timer);
    }
  };
}
