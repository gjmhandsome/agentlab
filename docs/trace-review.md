# Review a run

[Open Trace Review](https://gjmhandsome.github.io/trace-review/) and select **Early approval**. The editor requests approval at event 12. The tools task finishes at event 13. Select **Compare valid run** and the request moves behind both lookups. Select **Reordered** to see why comparing entire logs line by line would produce a false alarm.

**Approved** and **Serial** link to timing diagrams in [Spanfold](https://gjmhandsome.github.io/spanfold/#agentlab-parallel). The diagrams use two [local recordings](../experiments/paired-runs/README.md). Reordered and Rejected come from the [earlier study](../experiments/trace-order/results.json). Early approval swaps two events in a copy of the approved recording. It is an artificial negative control.

## From the terminal

Run from the AgentLab root on Node.js 24.12 or later. These commands need no packages or API key.

```sh
node examples/demo.ts --approve --export > order.json
node review.ts order.json
node review.ts --require-complete --json order.json
node examples/demo.ts --export | node review.ts -
```

The first recording is complete. The last command checks a valid pause at the approval step. On Windows use PowerShell 7 or a shell that writes UTF-8. The demo's `--export` emits one JSON object. It cannot be combined with `--model` or the human-readable `--trace` mode. With `--reject` it still writes the trace and exits with 1.

| Reviewer exit | Meaning |
| --- | --- |
| 0 | Valid order. A rejected or waiting workflow also qualifies unless you requested completion. |
| 1 | Invalid order, inconsistent run status or an unmet `--require-complete` condition. |
| 2 | Invalid arguments, unreadable file or malformed trace. |

The JSON report includes `valid` for order, `status` for the declared outcome and `pass` for the selected CLI policy. The first issue contains a one-based event position. A null position means the final states or declared outcome are inconsistent. States stop immediately before the first violation. A bad file produces a diagnostic on stderr.

## Your own workflow

Keep the same plan you passed to the orchestrator. Both functions below work on a complete snapshot in memory, including the logs before any resume.

```ts
import { writeFile } from 'node:fs/promises';
import { exportTrace, reviewTrace } from './src/index.ts';

const trace = exportTrace(tasks, run);
const { valid, issue } = reviewTrace(trace);
if (!valid) console.log(issue);
await writeFile('order.json', JSON.stringify(trace), { flag: 'wx' });
```

For a different scheduler, translate your own records to this small contract. The reviewer runs no code from the file. It does not infer a plan from the events.

```json
{
  "schema": "agentlab.trace.v1",
  "status": "completed",
  "tasks": [
    { "id": "read", "dependsOn": [], "approval": false },
    { "id": "write", "dependsOn": ["read"], "approval": true }
  ],
  "events": [
    { "taskId": "read", "event": "task.started" },
    { "taskId": "read", "event": "task.completed" },
    { "taskId": "write", "event": "approval.requested" },
    { "taskId": "write", "event": "approval.granted" },
    { "taskId": "write", "event": "task.started" },
    { "taskId": "write", "event": "task.completed" }
  ]
}
```

Try exchanging events two and three. The reviewer should name `read` as the missing dependency. Use **Open trace** to paste the object or select a local file. The arrow keys move between events, and Home and End jump to the boundaries. The task and approval filters apply to the log. **Save trace** keeps the plan and events. **Save report** keeps only the verdict, task states, declared outcome, event count and first issue.

## What the reviewer checks

- A plan has 1–256 distinct tasks, at most 2,048 dependency edges and no cycles. Each ID starts with an ASCII letter followed by at most 63 letters, digits, underscores or hyphens. A file is one UTF-8 JSON object up to 1 MiB with at most 10,000 events. Unknown fields are rejected.
- Dependencies must complete before `task.started` or `approval.requested`. A task requiring approval must receive a grant before starting. Decisions can be batched once runnable work has paused. An independent parallel branch can finish in either order.
- A running task ends with `task.completed` or `task.failed`. A rejection ends the task at `approval.rejected`. A failed, rejected or skipped parent requires `task.skipped` on a dependent. A waiting task can defer a chain of dependents.
- An unresolved review yields `waiting`. Otherwise a failure, skip or rejection yields `failed`. All successful tasks yield `completed`.
- Optional `tool.started`, `tool.completed`, `tool.failed`, `agent.started`, `agent.completed`, `agent.failed` and `agent.event` records must occur inside their running task. They have no call IDs, so the reviewer cannot pair individual tool calls or establish which actions occurred outside the trace.

The checker verifies the supplied plan against recorded events. It cannot prove the plan is complete, identify the reviewer, verify returned content or prevent side effects. The portable order export omits run IDs, timestamps, messages, tool arguments and outputs. **Task IDs remain visible.** Use public labels before sharing. The optional timing file retains timestamps and uses fresh identifiers.

## Run the web app locally

```sh
npm ci --ignore-scripts
npm run build:web
npm start
```

Open [the loopback preview](http://127.0.0.1:4173/). Once loaded, the viewer processes inputs in this tab without posting them to a server or using browser storage. The CLI and the web app share [the reviewer](../src/trace.ts). For browser checks with an installed Chrome, run `npm ci --ignore-scripts --prefix qa` and `npm test --prefix qa`.
