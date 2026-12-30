/** Public IDs appear in execution logs. Use short labels, never user input. */
export function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value);
}

export interface Task {
  readonly id: string;
  readonly agent: string;
  readonly input: string;
  readonly dependsOn?: readonly string[];
  readonly approval?: boolean;
}

export interface Message {
  readonly from: string;
  readonly to: string;
  readonly text: string;
}

export interface MemoryScope {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

export interface Memory {
  readonly session: MemoryScope;
  readonly task: MemoryScope;
}

export interface ExecutionContext {
  readonly dependencies: Readonly<Record<string, string>>;
  readonly messages: readonly Message[];
  readonly memory: Memory;
  readonly signal: AbortSignal;
  send(to: string, text: string): void;
  log(event: string): void;
}

export interface AgentContext extends ExecutionContext {
  readonly task: Task;
  callTool(name: string, input: unknown): Promise<unknown>;
}

export interface ToolContext {
  readonly task: Task;
  readonly signal: AbortSignal;
  log(event: string): void;
}

export interface Agent {
  readonly id: string;
  readonly description: string;
  readonly tools?: readonly string[];
  run(context: AgentContext): string | Promise<string>;
}

export interface Tool {
  readonly name: string;
  readonly description: string;
  validate(input: unknown): boolean;
  run(input: unknown, context: ToolContext): unknown;
}

export interface TaskExecutor {
  execute(task: Task, context: ExecutionContext): Promise<string>;
}

export type TaskStatus = 'pending' | 'waiting' | 'running' | 'completed' | 'failed' | 'rejected' | 'skipped';

export interface TaskResult {
  readonly status: TaskStatus;
  readonly output?: string;
  readonly error?: string;
  readonly errorCode?: string;
}

export interface LogEntry {
  readonly timestamp: string;
  /** Monotonic event offset anchored once to the run's wall clock. */
  readonly timeUnixNano?: string;
  readonly runId: string;
  readonly event: string;
  readonly taskId: string;
  readonly agentId: string;
  readonly errorCode?: string;
}

export interface RunResult {
  readonly id: string;
  readonly status: 'completed' | 'failed' | 'waiting';
  readonly tasks: Readonly<Record<string, TaskResult>>;
  readonly outputs: Readonly<Record<string, string>>;
  readonly messages: readonly Message[];
  readonly logs: readonly LogEntry[];
}
