# Verifying AgentLab

Run the checks from the repository root with Node.js 24.12+ and npm. Installing the two development packages requires access to the package registry or a populated npm cache. The demo and tests run offline.

```sh
npm ci --ignore-scripts
npm run verify
```

The verification command checks strict TypeScript, runs the automated suite and executes the approved walkthrough. To run just the tests, use `npm test`. To inspect the handoff directly, see the [quick start](quick-start.md).

## Local verification

If `pwsh` is missing from your local PATH, only the PowerShell check is skipped. The GitHub Actions matrix requires it on Ubuntu and Windows. To run it separately, use `node --test --test-name-pattern=PowerShell tests/demo.test.mjs`.

| Suite | Tests | What the checks establish |
| --- | ---: | --- |
| [Completion order](../tests/trace-order.test.mjs) | 2 | Force each lookup to finish first and check both approval outcomes. |
| [Review](../tests/review.test.mjs) | 8 | Check 120 permutations, approvals, skipped work, malformed files, minimal exports and reviewer exits. |
| [Timing](../tests/timing.test.mjs) | 3 | Link recorded timestamps with scheduler milestones. Check serial and parallel intervals, rejected runs and file handling. |
| [Workflow](../tests/workflow.test.mjs) | 14 | Two agents exchange a message and a tool result. Tests cover graph ordering, concurrent work, aggregation, scoped memory, approval including class accessors, resumption, synchronous and asynchronous timeouts, failed dependencies, event logs and the [permission and validation checks](tool-system.md#trace-and-model-boundaries). |
| [Execution engine](../tests/engine.test.mjs) | 5 | Agents can be disabled and enabled. Duplicate registrations, invalid arguments, unauthorized calls, expired handles and cancelled memory writes fail. |
| [Model adapter](../tests/model.test.mjs) | 5 | An injected transport checks request construction, text extraction, missing configuration, malformed or failed replies, timeout and cancellation. |
| [CLI](../tests/demo.test.mjs) | 6 | Child processes with empty environments exercise the default pause, trace, review, approval, rejection, help, piped input, EOF and missing model configuration. The guide's two references match the actual class declarations. |
| [PowerShell 7](../tests/demo.test.mjs) | 1 | The [quick start snippet](quick-start.md#inspect-the-guide-in-powershell-7) runs with no decision, approval, rejection and conflicting flags. The test checks the Node exit code, event counts and final guide event. Conflicting flags must preserve the usage diagnostic and yield a null final event. |

The concurrency test uses a barrier. The first worker waits for the second to enter, and a third worker must stay queued until a slot opens. The test verifies a peak of two active workers and checks that the final agent uses all three outputs. This measures overlap without making a speed claim.

The examples in the [README](../README.md), [agent design](agent-design.md), [tool system](tool-system.md) and [architecture](architecture.md) also ran locally. Their outputs included the registration hint, `Hello, Ada!`, a word count of `3` and the completed reading guide.

## Reproduce a handoff and a failure

1. Run `node examples/demo.ts --trace`. Look for two `tool.completed` events and one `approval.requested`. The editor stays paused. Exiting discards this run's checkpoint.
2. Run `node examples/demo.ts --review --trace` and enter `y`. This starts a fresh run and approves it in the same process. The editor prints two references after `approval.granted`. In the tested checkout they pointed to `src/engine.ts` line 5 and `src/tools.ts` line 4. The CLI computes both positions at runtime.
3. Run `node examples/demo.ts --reject`. Expect `Run failed · guide rejected`, no assembled guide and exit status 1. An empty answer or closed standard input during review also rejects the task.
4. Run `node --test tests/workflow.test.mjs` to exercise invalid decisions, a double resume, rejection and a slow agent that gets cancelled. Failed dependencies skip their descendants while independent completed tasks retain their outputs.

## Limits

The model tests supply synthetic configuration and a mock HTTP transport. They establish adapter behavior only. No API key, real inference, provider availability, model quality or cost was tested. The trace checks use distinctive sample values to detect accidental disclosure of inputs and exception text. Task and agent IDs are public event fields. Returned outputs and messages may contain user data.

The scheduler uses one process and trusted callbacks. This suite does not measure throughput, guarantee rollback of external effects or demonstrate recovery after a process restart.
