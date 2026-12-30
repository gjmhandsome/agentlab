# Agents and tools

An agent receives a task and returns a nonempty string. It can call only the tools named in its registration. A tool accepts an unknown value, validates it, then runs a handler. The agent checks the returned value before using it.

Run this example from the repository root with Node.js 24.12 or later. It needs no network access.

```sh
node --input-type=module <<'JS'
import { AgentEngine, AgentRegistry, Orchestrator, ToolRegistry } from './src/index.ts';

const tools = new ToolRegistry().register({
  name: 'count',
  description: 'Count whitespace-separated words in a short string.',
  validate: input => typeof input === 'string' && input.length <= 200,
  run: input => input.match(/\S+/gu)?.length ?? 0,
});

const agents = new AgentRegistry().register({
  id: 'reader',
  description: 'Report a word count.',
  tools: ['count'],
  async run({ task, callTool }) {
    const count = await callTool('count', task.input);
    if (!Number.isInteger(count)) throw new Error('Expected a count');
    return String(count);
  },
});

const workflow = new Orchestrator(new AgentEngine(agents, tools));
const result = await workflow.run([{ id: 'read', agent: 'reader', input: 'one two three' }]);
console.log(result.outputs.read);
JS
```

The example prints `3`. The [source walkthrough](../examples/demo.ts) shows two agents sharing a lookup tool and handing their results to a third agent.

## Registration and lifecycle

- Give each agent and tool a unique ID within its registry. Start with an ASCII letter and use up to 63 more letters, digits, underscores or hyphens. Descriptions must contain text.
- Use `agents.list()` and `tools.list()` to inspect metadata. `agents.get(id)` returns the enabled definition or throws. `agents.setEnabled(id, false)` blocks future executions. Passing `true` enables the same definition again. In-flight executions keep their existing permissions.
- The registry copies the permission list during registration. Omitting `tools` grants no calls. `callTool` checks the list before looking up a registered tool. Always await calls. A saved `callTool` reference expires when the execution ends.
- Register only trusted code. Callbacks run inside the application process with its permissions. Host code can use `tools.invoke(name, input, context)` directly, which validates arguments but has no agent permission check. Keep the registry private to the host.

## Inputs, errors and cancellation

Use a synchronous validator that returns exactly `true` for acceptable inputs. Check lengths, value ranges and supported keys. In TypeScript, narrow `unknown` inside the handler as well. For example, the walkthrough uses a type guard to map two known symbol names to fixed files. A user cannot choose an arbitrary file through that tool.

| Code | Meaning |
| --- | --- |
| `agent.unknown`, `agent.disabled` | The requested agent is unavailable. |
| `tool.denied` | The agent lacks permission to call the tool. |
| `tool.unknown` | The permitted name is missing from the tool registry. |
| `tool.invalid` | Validation failed or threw. The handler did not run. |
| `tool.failed` | The handler threw or its promise rejected. |
| `agent.failed` | The agent threw an unclassified error or returned invalid output. |
| `execution.aborted`, `task.timeout` | The execution was cancelled or the orchestrator reached its deadline. |

Use the supplied `signal` in cancellable I/O. Cancellation stops waiting for a result. It cannot interrupt synchronous code, stop an operation that ignores the signal, or undo an external effect.

## Trace and model boundaries

The engine checks the agent's permissions before dispatch. The registry records `tool.started` when it begins handling a request, before it checks the arguments. To tell whether the handler ran, compare three cases in [the workflow test](../tests/workflow.test.mjs).

```sh
node --test --test-name-pattern="tool events distinguish" tests/workflow.test.mjs
```

| Case | Tool events in order | Validator calls | Handler calls | Task error |
| --- | --- | ---: | ---: | --- |
| No permission | `tool.failed` | 0 | 0 | `tool.denied` |
| Unknown symbol | `tool.started`, `tool.failed` | 1 | 0 | `tool.invalid` |
| Accepted symbol | `tool.started`, `tool.completed` | 1 | 1 | None |

The test counts calls inside the validator and handler. A handler that throws can produce the same two tool events as an invalid input. Inspect the failed task's code for the difference when the agent lets the error propagate.

The engine emits fixed lifecycle events such as `tool.started` and `agent.completed`. Callback calls to `log` produce a generic `agent.event`. The trace omits arguments, outputs and raw exception text. Task and agent IDs are public trace fields. Keep private data out of IDs. Returned messages, outputs and application console logs must be reviewed separately before sharing.

The optional [model adapter](../src/model.ts) reads configuration when the application calls `createOpenAIModel()`. It sends the supplied prompt as a single text request, sets `store: false`, rejects redirects and applies a 15-second default timeout. It provides no model-controlled tools. [Quick start](quick-start.md) describes the separate approval step in the demo. In tests, pass both a dummy `env` and a replacement `fetch` as shown in [the mock tests](../tests/model.test.mjs).
