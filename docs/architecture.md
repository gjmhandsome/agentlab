# How a run moves through AgentLab

AgentLab runs a small graph of trusted TypeScript callbacks in one Node.js process. The caller chooses the tasks, their dependencies and the agent for each task. The [orchestrator](../src/orchestrator.ts) checks the graph, schedules work and returns a snapshot. The offline path needs no model.

```mermaid
flowchart TD
  caller[Application or CLI] -->|Task array| planner[Validate and order graph]
  planner --> dispatch[Orchestrator]
  dispatch -->|Ready task| gate{Approval required?}
  gate -->|Yes| paused[In-memory checkpoint]
  paused -->|Snapshot| caller
  caller -->|Resume with decisions| dispatch
  gate -->|No or approved| engine[AgentEngine]
  engine --> registry[AgentRegistry]
  registry --> handler[Agent callback]
  handler -->|Allowed call| tools[ToolRegistry]
  tools -->|Validated input| tool[Tool callback]
  tool -->|Result| handler
  handler <-->|Session and task scopes| memory[InMemoryStore]
  handler -->|Output and addressed messages| dispatch
  dispatch --> result[Task statuses, outputs and event log]
  result --> caller
```

## Planning and execution

1. **Plan.** `plan(tasks)` builds a topological order with a queue of tasks that have no outstanding dependencies. Empty graphs, malformed tasks, duplicate IDs or edges, unknown dependencies and cycles fail before any callback runs. The orchestrator copies the input tasks and dependency arrays. Calling `run(tasks)` always repeats validation.
2. **Assign.** The task's `agent` field identifies the callback. [AgentEngine](../src/engine.ts) checks the registry when a task starts, so disabling a registered agent affects the next lookup. An unknown or disabled agent fails its own task.
3. **Execute.** Ready tasks run concurrently up to `concurrency` per run, four by default. A free slot can take another ready task while other branches continue. These are asynchronous operations on the same event loop. CPU-bound callbacks block other tasks.
4. **Aggregate.** Each successful task contributes a string to `outputs[taskId]`. A downstream agent can combine direct dependencies and messages into a new result. In the [walkthrough](../examples/demo.ts), the editor reads the two source locations in a fixed order even when the searches finish in the opposite order.

## Approval checkpoints

A task with `approval: true` requests a decision once its dependencies succeed. Other ready branches keep running. When they finish, `run()` returns a snapshot with status `waiting`. The same orchestrator retains the session and memory. The following example approves only the editor after checking that both references exist. Run it in the repository root.

```sh
node --input-type=module <<'JS'
import { createWalkthrough } from './examples/demo.ts';
const { orchestrator, tasks } = createWalkthrough();
const pending = await orchestrator.run(tasks);
if (pending.tasks.guide?.status !== 'waiting') throw new Error('Expected approval');
const approve = Boolean(pending.outputs.engine && pending.outputs.tools);
const result = await orchestrator.resume(pending.id, { guide: approve });
console.log(result.status, result.outputs.guide);
JS
```

Use `node examples/demo.ts --review` for an actual human decision. Applications should show the reviewer what the next task can do and authenticate the reviewer themselves. A run ID is a lookup key.

| Decision or event | Effect |
| --- | --- |
| Approve | The task returns to the ready queue. Completed tasks keep their outputs and do not run again. |
| Reject | The task becomes `rejected`. Its descendants become `skipped`. Independent outputs remain available. |
| Decide only some waiting tasks | The others remain `waiting`. A later call may resolve them. |
| Empty decisions, invalid targets or non-boolean values | The call rejects before changing the checkpoint. |
| Unknown ID, active run or completed run | The call rejects. A checkpoint can be consumed only once. |

A run stays `waiting` while any decision is outstanding. After the last decision it finishes as `completed` if every task succeeded, or `failed` otherwise. Waiting runs stay in memory until resolved or the orchestrator is discarded. Process exit loses the checkpoint.

## Timeouts and tracing

The per-task timer starts on dispatch, with a default of 30,000 ms. Set `timeoutMs` on the orchestrator to change it. Approval time is excluded. A timeout aborts the task signal, discards late output and records `task.timeout`. Callbacks must honor cancellation for external work to stop. A timer cannot interrupt synchronous code or undo an external action.

Each event contains a UTC timestamp, run ID, task ID, agent ID, event name and optionally a fixed error code. The log records lifecycle events for tasks, agents, tools and approvals. Callback log content becomes `agent.event`. Use public identifiers because IDs are logged verbatim. Inputs, tool arguments, exception messages, outputs and message text stay out of the event log. The returned `tasks`, `outputs` and `messages` can contain sensitive data.

Inspect `result.tasks[id].errorCode` to distinguish registration failures, denied tools, invalid tool input, callback errors, timeouts, rejected approvals and blocked dependencies. The [workflow tests](../tests/workflow.test.mjs) exercise these boundaries alongside the [engine tests](../tests/engine.test.mjs).

See [agent design](agent-design.md) for message routing and memory, and [tool design](tool-system.md) for handler contracts.
