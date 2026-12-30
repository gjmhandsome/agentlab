import { isId, type Agent } from './types.ts';

const messages = {
  'agent.unknown': 'Unknown agent',
  'agent.disabled': 'Agent is disabled',
  'agent.failed': 'Agent execution failed',
  'tool.unknown': 'Unknown tool',
  'tool.denied': 'Tool not allowed',
  'tool.invalid': 'Invalid tool input',
  'tool.failed': 'Tool execution failed',
  'execution.aborted': 'Execution aborted',
} as const;

type FailureCode = keyof typeof messages;

/** Only fixed codes cross the boundary from callbacks to the task log. */
export class ExecutionError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(messages[code]);
    this.name = 'ExecutionError';
    this.code = code;
  }
}

export function executionCode(error: unknown): FailureCode | undefined {
  if (error instanceof ExecutionError && typeof error.code === 'string'
      && Object.hasOwn(messages, error.code)) return error.code;
  return undefined;
}

/** Stop awaiting on cancellation. The callback must also honor the supplied signal. */
export async function cancellable<T>(signal: AbortSignal, run: () => T | Promise<T>): Promise<T> {
  if (signal.aborted) throw new ExecutionError('execution.aborted');
  let cancel!: () => void;
  try {
    return await new Promise<T>((resolve, reject) => {
      cancel = () => reject(new ExecutionError('execution.aborted'));
      signal.addEventListener('abort', cancel, { once: true });
      Promise.resolve(run()).then(resolve, reject);
    });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

type RegisteredAgent = Readonly<Agent & { enabled: boolean }>;

export class AgentRegistry {
  readonly #agents = new Map<string, RegisteredAgent>();

  register(agent: Agent): this {
    if (!isId(agent?.id) || typeof agent.description !== 'string' || !agent.description.trim()
        || typeof agent.run !== 'function') {
      throw new TypeError('Invalid agent definition');
    }
    if (this.#agents.has(agent.id)) throw new Error('Duplicate agent ID');
    if (agent.tools !== undefined && !Array.isArray(agent.tools)) {
      throw new TypeError('Invalid agent tool list');
    }
    // Snapshot permissions so mutating a caller-owned array cannot grant new tools.
    const tools = [...(agent.tools ?? [])];
    if (!tools.every(isId) || new Set(tools).size !== tools.length) {
      throw new TypeError('Invalid agent tool list');
    }
    this.#agents.set(agent.id, Object.freeze({
      id: agent.id, description: agent.description, tools: Object.freeze(tools),
      run: agent.run, enabled: true,
    }));
    return this;
  }

  get(id: string): RegisteredAgent {
    const agent = this.#agents.get(id);
    if (!agent) throw new ExecutionError('agent.unknown');
    if (!agent.enabled) throw new ExecutionError('agent.disabled');
    return agent;
  }

  list(): readonly Omit<RegisteredAgent, 'run'>[] {
    return [...this.#agents.values()].map(({id, description, tools, enabled}) =>
      ({id, description, tools, enabled}));
  }

  setEnabled(id: string, enabled: boolean): this {
    const agent = this.#agents.get(id);
    if (!agent) throw new ExecutionError('agent.unknown');
    if (typeof enabled !== 'boolean') throw new TypeError('Expected an enabled flag');
    this.#agents.set(id, Object.freeze({ ...agent, enabled }));
    return this;
  }
}
