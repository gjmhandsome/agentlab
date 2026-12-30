import { type AgentRegistry, cancellable, executionCode, ExecutionError } from './registry.ts';
import type { ToolRegistry } from './tools.ts';
import type { ExecutionContext, Task } from './types.ts';

export class AgentEngine {
  readonly #agents: AgentRegistry;
  readonly #tools: ToolRegistry;

  constructor(agents: AgentRegistry, tools: ToolRegistry) {
    this.#agents = agents;
    this.#tools = tools;
  }

  async execute(task: Task, ctx: ExecutionContext): Promise<string> {
    const scope = new AbortController();
    const signal = AbortSignal.any([ctx.signal, scope.signal]);
    ctx.log('agent.started');
    try {
      const agent = this.#agents.get(task.agent);
      const output = await cancellable(signal, () => agent.run({
        ...ctx, task, signal,
        log: () => ctx.log('agent.event'),
        callTool: async (name, input) => {
          if (signal.aborted) throw new ExecutionError('execution.aborted');
          if (!agent.tools?.includes(name)) {
            ctx.log('tool.failed');
            throw new ExecutionError('tool.denied');
          }
          return this.#tools.invoke(name, input, { task, log: event => ctx.log(event), signal });
        },
      }));
      if (typeof output !== 'string' || !output.trim()) throw new ExecutionError('agent.failed');
      ctx.log('agent.completed');
      return output;
    } catch (error) {
      ctx.log('agent.failed');
      throw new ExecutionError(executionCode(error) ?? 'agent.failed');
    } finally {
      // Prevent a saved callTool reference from starting work once the run has ended.
      scope.abort();
    }
  }
}
