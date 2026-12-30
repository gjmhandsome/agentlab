import { randomUUID } from 'node:crypto';
import { InMemoryStore } from './memory.ts';
import { executionCode } from './registry.ts';
import {
  isId, type ExecutionContext, type LogEntry, type Message, type RunResult,
  type Task, type TaskExecutor, type TaskResult,
} from './types.ts';

export interface OrchestratorOptions {
  readonly concurrency?: number;
  readonly timeoutMs?: number;
}

interface Job {
  task: Task;
  approved: boolean;
  result: TaskResult;
}

const runtimeEvents = new Set([
  'agent.started', 'agent.completed', 'agent.failed',
  'tool.started', 'tool.completed', 'tool.failed',
]);

class Session {
  readonly id = randomUUID();
  readonly #epoch = BigInt(Date.now()) * 1_000_000n - process.hrtime.bigint();
  readonly memory = new InMemoryStore();
  readonly jobs = new Map<string, Job>();
  readonly messages: Message[] = [];
  readonly logs: LogEntry[] = [];

  constructor(plan: readonly Task[]) {
    for (const task of plan) {
      this.jobs.set(task.id, { task, approved: !task.approval, result: { status: 'pending' } });
    }
  }

  log(task: Task, event: string, errorCode?: string): void {
    const time = this.#epoch + process.hrtime.bigint();
    this.logs.push({
      timestamp: new Date(Number(time / 1_000_000n)).toISOString(), timeUnixNano: time.toString(),
      runId: this.id, taskId: task.id, agentId: task.agent, event,
      ...(errorCode ? { errorCode } : {}),
    });
  }

  snapshot(): RunResult {
    const jobs = [...this.jobs.values()];
    const waiting = jobs.some(job => job.result.status === 'waiting');
    const completed = jobs.every(job => job.result.status === 'completed');
    return structuredClone({
      id: this.id,
      status: waiting ? 'waiting' : completed ? 'completed' : 'failed',
      tasks: Object.fromEntries(jobs.map(({ task, result }) => [task.id, result])),
      outputs: Object.fromEntries(jobs.filter(job => job.result.status === 'completed')
        .map(({ task, result }) => [task.id, result.output!])),
      messages: this.messages,
      logs: this.logs,
    });
  }
}

export class Orchestrator {
  readonly #engine: TaskExecutor;
  readonly #concurrency: number;
  readonly #timeoutMs: number;
  readonly #paused = new Map<string, Session>();

  constructor(engine: TaskExecutor, options: OrchestratorOptions = {}) {
    this.#engine = engine;
    this.#concurrency = options.concurrency ?? 4;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isSafeInteger(this.#concurrency) || this.#concurrency < 1) {
      throw new RangeError('concurrency must be a positive integer');
    }
    if (!Number.isInteger(this.#timeoutMs) || this.#timeoutMs < 1 || this.#timeoutMs > 2_147_483_647) {
      throw new RangeError('timeoutMs must be a valid positive timer interval');
    }
  }

  /** Validate the complete graph and detach it from the caller before dispatch. */
  plan(tasks: readonly Task[]): readonly Task[] {
    if (!Array.isArray(tasks) || !tasks.length) throw new Error('A plan needs at least one task');
    const remaining = new Map<string, number>();
    const followers = new Map<string, Task[]>();
    const ordered: Task[] = [];
    for (const task of tasks) {
      if (!task) throw new TypeError('Invalid task definition');
      // Read each field once, including accessors on class instances.
      const { id, agent, input, approval, dependsOn = [] } = task;
      if (!isId(id) || !isId(agent) || typeof input !== 'string'
          || (approval !== undefined && typeof approval !== 'boolean')) {
        throw new TypeError('Invalid task definition');
      }
      if (remaining.has(id)) throw new Error(`Duplicate task ID: ${id}`);
      if (!Array.isArray(dependsOn)) throw new Error(`Invalid dependencies on ${id}`);
      const edges: readonly string[] = Object.freeze([...dependsOn]);
      if (new Set(edges).size !== edges.length) {
        throw new Error(`Duplicate dependencies on ${id}`);
      }
      const copy = Object.freeze({ id, agent, input, approval, dependsOn: edges });
      remaining.set(id, edges.length);
      if (!edges.length) ordered.push(copy);
      for (const parent of edges) {
        if (!isId(parent)) throw new Error(`Invalid dependency on ${id}`);
        const list = followers.get(parent) ?? [];
        list.push(copy);
        followers.set(parent, list);
      }
    }
    for (const parent of followers.keys()) {
      if (!remaining.has(parent)) throw new Error(`Unknown dependency: ${parent}`);
    }
    // The growing queue also becomes the stable topological order.
    for (const task of ordered) {
      for (const next of followers.get(task.id) ?? []) {
        const count = remaining.get(next.id)! - 1;
        remaining.set(next.id, count);
        if (count === 0) ordered.push(next);
      }
    }
    if (ordered.length !== tasks.length) throw new Error('Dependency cycle in task plan');
    return Object.freeze(ordered);
  }

  async run(tasks: readonly Task[]): Promise<RunResult> {
    return this.#dispatch(new Session(this.plan(tasks)));
  }

  async resume(runId: string, approvals: Readonly<Record<string, boolean>>): Promise<RunResult> {
    const run = this.#paused.get(runId);
    if (!run) throw new Error('Unknown run or run is not waiting for approval');
    const decisions = Object.entries(approvals);
    if (!decisions.length || decisions.some(([id, decision]) =>
      typeof decision !== 'boolean' || run.jobs.get(id)?.result.status !== 'waiting')) {
      throw new Error('Provide a boolean decision for one or more waiting tasks');
    }
    // Validate every decision before consuming the checkpoint. A second caller
    // cannot start the same work while this dispatch is in flight.
    this.#paused.delete(runId);
    for (const [id, approve] of decisions) {
      const job = run.jobs.get(id)!;
      job.approved = approve;
      job.result = approve ? { status: 'pending' }
        : { status: 'rejected', error: 'Approval rejected', errorCode: 'approval.rejected' };
      run.log(job.task, approve ? 'approval.granted' : 'approval.rejected', job.result.errorCode);
    }
    return this.#dispatch(run);
  }

  async #dispatch(run: Session): Promise<RunResult> {
    const active = new Set<Promise<void>>();
    for (;;) {
      for (const job of run.jobs.values()) {
        if (active.size >= this.#concurrency) break;
        if (job.result.status !== 'pending') continue;
        const parents = (job.task.dependsOn ?? []).map(id => run.jobs.get(id)!);
        if (parents.some(parent => ['failed', 'rejected', 'skipped'].includes(parent.result.status))) {
          job.result = { status: 'skipped', error: 'Dependency failed', errorCode: 'dependency.failed' };
          run.log(job.task, 'task.skipped', job.result.errorCode);
          continue;
        }
        if (parents.some(parent => parent.result.status !== 'completed')) continue;
        if (!job.approved) {
          job.result = { status: 'waiting' };
          run.log(job.task, 'approval.requested');
          continue;
        }
        const pending = this.#execute(run, job, parents).finally(() => active.delete(pending));
        active.add(pending);
      }
      if (!active.size) break;
      await Promise.race(active);
    }
    const result = run.snapshot();
    if (result.status === 'waiting') this.#paused.set(run.id, run);
    return result;
  }

  async #execute(run: Session, job: Job, parents: Job[]): Promise<void> {
    const { task } = job;
    const controller = new AbortController();
    const { signal } = controller;
    const outbox: Message[] = [];
    const context: ExecutionContext = {
      signal,
      memory: run.memory.forTask(task.id, signal),
      dependencies: Object.freeze(Object.fromEntries(parents.map(p => [p.task.id, p.result.output!]))),
      messages: Object.freeze(run.messages.filter(message => message.to === task.id)),
      send(to, text) {
        signal.throwIfAborted();
        if (!run.jobs.get(to)?.task.dependsOn?.includes(task.id) || typeof text !== 'string') {
          throw new Error('Messages require a direct downstream task and string content');
        }
        outbox.push(Object.freeze({ from: task.id, to, text }));
      },
      log(event) {
        if (!signal.aborted) run.log(task, runtimeEvents.has(event) ? event : 'agent.event');
      },
    };
    job.result = { status: 'running' };
    run.log(task, 'task.started');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expiresAt = performance.now() + this.#timeoutMs;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Task timed out'));
      }, this.#timeoutMs);
    });
    try {
      const output = await Promise.race([this.#engine.execute(task, context), deadline]);
      // Synchronous callbacks can delay the timer until after this continuation.
      if (performance.now() >= expiresAt) controller.abort();
      signal.throwIfAborted();
      if (typeof output !== 'string') throw new TypeError('Task output must be a string');
      job.result = { status: 'completed', output };
      for (const message of outbox) run.messages.push(message);
      run.log(task, 'task.completed');
    } catch (error) {
      const errorCode = signal.aborted ? 'task.timeout' : executionCode(error) ?? 'task.failed';
      job.result = { status: 'failed', error: signal.aborted ? 'Task timed out' : 'Task execution failed', errorCode };
      run.log(task, 'task.failed', errorCode);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}
