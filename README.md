# AgentLab

**What does “Reject” actually stop?**

[**Find the early approval →**](https://gjmhandsome.github.io/trace-review/) · [Compare the two outcomes](https://gjmhandsome.github.io/projects/#handoff) · [Review your own run](docs/trace-review.md)

Two scripted agents read this TypeScript repository in parallel. Both lookups finish before you see the approval prompt. Select **Rejected** and open the event log. The run ends at event 14. Select **Approved** and a third agent turns the references into a reading guide by event 18.

In **Early approval**, I moved the request ahead of the second lookup’s completion. Trace Review flags event 12 and names the unfinished task. **Reordered** is a valid recording with the lookups reversed.

![Trace Review highlights the approval request at event 12. The tools task completes at 13.](qa/trace-review.png)

[Quick start](docs/quick-start.md) · [Architecture](docs/architecture.md) · [Agent design](docs/agent-design.md) · [Tools](docs/tool-system.md) · [Roadmap](docs/roadmap.md)

## Try it in a minute

Use Node.js 24.12+ with native TypeScript support. The demo has no install step, API key or network requirement.

```sh
git clone https://github.com/gjmhandsome/agentlab.git
cd agentlab
node examples/demo.ts --approve --trace
```

The first two tasks inspect [engine.ts](src/engine.ts) and [tools.ts](src/tools.ts) concurrently. Look for `waiting`, followed by `Run completed · guide completed` and two file references. Open those lines in the same checkout. Line numbers are derived at runtime.

```mermaid
flowchart LR
  plan[Validated task plan] --> scout[Scout]
  plan --> review[Reviewer]
  scout --> lookup[Read-only locate tool]
  review --> lookup
  lookup --> evidence[Two source locations]
  evidence --> gate{Approval}
  gate -->|Yes| editor[Editor]
  gate -->|No| stop[Rejected]
  editor --> guide[Reading guide]
```

Run `node examples/demo.ts --review --trace` to make the decision yourself. Answer `n` to see what the editor skips. Both lookups remain in the trace. The editor never starts. See [the two outcomes](docs/quick-start.md#check-the-two-references) or run `node examples/demo.ts --help` for the available options.

Without a decision flag the CLI prints the waiting state and exits. An application can keep the orchestrator alive and resume the same run using its ID.

## Check order and timing on the same run

```sh
node examples/capture.ts my-run
node review.ts --require-complete my-run/order.json
```

Choose a new directory. Open `order.json` in [Trace Review](https://gjmhandsome.github.io/trace-review/) and `timing.json` in [Spanfold](https://gjmhandsome.github.io/spanfold/). In [one recorded pair](experiments/paired-runs/README.md) the parallel reads overlapped by about 400 µs, yet that run took longer overall. Both runs respected the same review boundary.

Use `node examples/demo.ts --export | node review.ts -` to check a waiting run without writing files. The [format and CLI guide](docs/trace-review.md) explains valid rejection, exit codes and the limits of a recorded trace.

## Test the order that matters

Can two correct runs disagree on line seven? In a [100-run local experiment](experiments/trace-order/README.md), eight traces differed from the first trace for their decision. The lookups finished in a different order. All 100 waited for both results before requesting approval.

```sh
node experiments/trace-order/compare-runs.mjs
```

The script checks the dependency between tasks and tries an intentionally mistimed approval on a copy of each reference trace. The observed split can change from run to run. No model is involved.

## Build your own workflow

The exported API accepts trusted TypeScript callbacks. A task names its agent and its direct dependencies. A tool validates its own inputs and agents declare which tools they can call. This example combines a source reference with a message.

```ts
import { AgentEngine, AgentRegistry, Orchestrator, ToolRegistry } from './src/index.ts';

const agents = new AgentRegistry()
  .register({
    id: 'reader', description: 'Find the starting file',
    run(ctx) {
      ctx.send('answer', 'Read the registration first.');
      return 'src/registry.ts';
    },
  })
  .register({
    id: 'writer', description: 'Explain where to begin',
    run: ctx => ctx.dependencies.start + ' — ' + ctx.messages[0]?.text,
  });

const app = new Orchestrator(new AgentEngine(agents, new ToolRegistry()));
const run = await app.run([
  { id: 'start', agent: 'reader', input: 'Where are agents registered?' },
  { id: 'answer', agent: 'writer', input: 'Explain the reference', dependsOn: ['start'] },
]);
console.log(run.outputs.answer);
```

See [the working example](examples/demo.ts) for runtime argument checks, parallel branches, separate memory scopes, human review and an optional model step.

## Verify

```sh
npm ci --ignore-scripts
npm run verify
```

This runs strict type checking, automated tests and the approved local workflow. The [QA notes](docs/qa.md) describe the checks. Tests use doubles for external model responses. There is no claim about model accuracy.

## What this demonstrates

- The offline agents use explicit policies and source lookups. Planning validates and orders a supplied graph. It does not infer a plan from arbitrary text.
- The optional model adds commentary only after explicit confirmation. See [setup and data flow](docs/quick-start.md). Never commit credentials or include secrets in task IDs, inputs, messages or examples.
- Memory and waiting runs live in one process. Callbacks share that process and must be trusted. Cancellation is cooperative. A timeout cannot reverse a completed external action.
- Structured events are separate from returned outputs and messages. Treat the latter as potentially sensitive.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
