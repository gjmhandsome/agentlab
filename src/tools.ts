import { cancellable, ExecutionError } from './registry.ts';
import { isId, type Tool, type ToolContext } from './types.ts';

export class ToolRegistry {
  readonly #tools = new Map<string, Readonly<Tool>>();

  register(tool: Tool): this {
    if (!isId(tool?.name) || typeof tool.description !== 'string' || !tool.description.trim()
        || typeof tool.validate !== 'function' || typeof tool.run !== 'function') {
      throw new TypeError('Invalid tool definition');
    }
    if (this.#tools.has(tool.name)) throw new Error('Duplicate tool name');
    this.#tools.set(tool.name, Object.freeze({
      name: tool.name, description: tool.description, validate: tool.validate, run: tool.run,
    }));
    return this;
  }

  list(): readonly Pick<Tool, 'name' | 'description'>[] {
    return [...this.#tools.values()].map(({ name, description }) => ({ name, description }));
  }

  async invoke(name: string, input: unknown, ctx: ToolContext): Promise<unknown> {
    const { signal } = ctx;
    const fail = (code: 'tool.unknown' | 'tool.invalid' | 'tool.failed'): never => {
      ctx.log('tool.failed');
      throw new ExecutionError(signal.aborted ? 'execution.aborted' : code);
    };
    ctx.log('tool.started');
    const tool = this.#tools.get(name);
    if (!tool || signal.aborted) return fail('tool.unknown');
    let valid: boolean;
    try {
      valid = tool.validate(input);
    } catch {
      return fail('tool.invalid');
    }
    if (valid !== true) return fail('tool.invalid');
    try {
      const result = await cancellable(signal, () => tool.run(input, {
        task: ctx.task, signal, log: () => ctx.log('agent.event'),
      }));
      ctx.log('tool.completed');
      return result;
    } catch {
      return fail('tool.failed');
    }
  }
}
