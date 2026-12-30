import { isId, type Memory, type MemoryScope } from './types.ts';

function scope(data: Map<string, string>, signal?: AbortSignal): MemoryScope {
  return Object.freeze({
    get(key: string) {
      signal?.throwIfAborted();
      return data.get(key);
    },
    set(key: string, value: string) {
      signal?.throwIfAborted();
      if (typeof key !== 'string' || !key.trim() || typeof value !== 'string') {
        throw new TypeError('Memory expects a nonempty key and a string value');
      }
      data.set(key, value);
    },
  });
}

/** One store belongs to one run, including any human approval pauses. */
export class InMemoryStore {
  readonly #session = new Map<string, string>();
  readonly #tasks = new Map<string, Map<string, string>>();

  forTask(taskId: string, signal?: AbortSignal): Memory {
    if (!isId(taskId)) throw new TypeError('Invalid task ID');
    const local = this.#tasks.get(taskId) ?? new Map<string, string>();
    this.#tasks.set(taskId, local);
    return Object.freeze({
      session: scope(this.#session, signal),
      task: scope(local, signal),
    });
  }
}
