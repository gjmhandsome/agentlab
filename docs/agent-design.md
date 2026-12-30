# Designing an agent

An agent is a registered policy for one kind of work. A task selects that policy and supplies a specific input. Several tasks can use the same agent. Give each task its own ID so its result, memory and messages remain distinguishable.

## Two agents and a handoff

This offline example extracts a name, sends a hint to a second task and formats a greeting. Run it in the repository root.

```sh
node --input-type=module <<'JS'
import { AgentEngine, AgentRegistry, Orchestrator, ToolRegistry } from './src/index.ts';

const agents = new AgentRegistry()
  .register({
    id: 'reader',
    description: 'Extract the first name.',
    run(ctx) {
      const name = ctx.task.input.trim().split(' ')[0];
      ctx.memory.task.set('first', name);
      ctx.memory.session.set('language', 'en');
      ctx.send('reply', 'Use a short greeting.');
      return name;
    },
  })
  .register({
    id: 'writer',
    description: 'Greet the reader in English.',
    run(ctx) {
      if (ctx.memory.session.get('language') !== 'en') throw new Error('Unsupported language');
      if (ctx.memory.task.get('first') !== undefined) throw new Error('Unexpected local value');
      if (ctx.messages[0]?.from !== 'extract') throw new Error('Missing handoff');
      return 'Hello, ' + ctx.dependencies.extract + '!';
    },
  });

const app = new Orchestrator(new AgentEngine(agents, new ToolRegistry()));
const result = await app.run([
  { id: 'extract', agent: 'reader', input: 'Ada Example' },
  { id: 'reply', agent: 'writer', input: 'Greet the reader', dependsOn: ['extract'] },
]);
console.log(result.outputs.reply);
JS
```

Expected output is `Hello, Ada!`. Remove the dependency edge to see the sender fail. The orchestrator accepts messages only for direct downstream tasks.

## Pick a channel

| Channel | Scope | Good use |
| --- | --- | --- |
| `ctx.task.input` | Current task | The caller's question or a short work item |
| `ctx.dependencies` | Successful direct parents, keyed by task ID | Evidence a downstream task requires |
| `ctx.send(to, text)` and `ctx.messages` | Direct downstream recipient, addressed by task ID | A hint or explanation for one consumer |
| `ctx.memory.task` | One task | Scratch values shared by helpers in a callback |
| `ctx.memory.session` | Every task in the same run, including resumed tasks | An agreed setting or shared label |

The orchestrator publishes a sender's messages only after it succeeds. Messages from concurrent parents can arrive in either order. When order matters, select by `from` or use named dependency outputs. A task sees only messages addressed to its own ID.

[Memory](../src/memory.ts) stores strings. Missing keys return `undefined`. Writes are immediate and survive a later callback failure within that run. Avoid competing writes to one session key. Use dependency outputs for values that require successful completion. A new run creates an empty store.

## Lifecycle and failure

- Register a unique ID, a description, an optional list of allowed tools and a `run` callback. IDs start with a letter and contain up to 64 letters, digits, underscores or hyphens in the ASCII range.
- Inspect `agents.list()` and use `agents.setEnabled('reader', false)` to disable future lookups. Pass `true` to re-enable. Existing invocations finish under the policy they started with.
- Return a nonempty string or a promise resolving to one. Throw on failure. The engine reports a fixed error code and the orchestrator skips dependent work.
- Await tool calls and pass `ctx.signal` to long operations. After completion or timeout the scoped memory and messaging handles are closed. Avoid detached background work.
- Use only trusted callbacks. They run inside the host application and can access its process resources. The tool list controls calls routed through `ctx.callTool`.

See the [public types](../src/types.ts), [tool examples](tool-system.md) and [execution diagram](architecture.md).
