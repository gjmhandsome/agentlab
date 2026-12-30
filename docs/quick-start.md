# Run the source walkthrough

Two agents look up source locations. You decide whether a third agent may assemble them into a guide. Use Node.js 24.12+ or 26. The local example needs no packages or API key.

```sh
git clone https://github.com/gjmhandsome/agentlab.git
cd agentlab
node --version
node examples/demo.ts --review --trace
```

If your Node version is too old, run `nvm install` and `nvm use` in the repository with nvm installed. Run the last command again. Use `node examples/demo.ts --help` for the available options.

## Check the two references

Look for `Source checks: waiting`. Open both locations in your checkout before answering. Line numbers follow the class declarations and may change between versions.

| Starting point | What to look for |
| --- | --- |
| [AgentEngine](../src/engine.ts) | Inside `callTool`, find the permission check before `this.#tools.invoke`. |
| [ToolRegistry](../src/tools.ts) | Inside `invoke`, find `tool.validate(input)` and the later call to `tool.run`. |

The prompt asks whether to assemble the local guide. Both read-only lookups have already finished.

| Your input | Last decision | Result | Exit status |
| --- | --- | --- | ---: |
| `y` then Enter | `approval.granted` | `Run completed · guide completed` and two numbered references | 0 |
| `n`, an empty line or closed input | `approval.rejected` | `Run failed · guide rejected` and no guide | 1 |

Run the last command again to try the other answer. Each invocation creates a fresh run. Only the current process can resume its own waiting run.

## Read a trace

To check the order automatically, use `node examples/demo.ts --approve --export | node review.ts -`. To follow the same run in two tools, use [the paired capture](../experiments/paired-runs/README.md). See the [reviewer guide](trace-review.md) for your own task graphs.

Without a decision flag the CLI stops at `approval.requested` and exits successfully. For repeatable local comparisons, try these commands separately. The rejection command deliberately exits with status 1.

```sh
node examples/demo.ts --trace
node examples/demo.ts --approve --trace
node examples/demo.ts --reject --trace
```

In this example there are 13 events at the checkpoint, 18 in the approved run and 14 in the rejected run. Filter by `taskId` to compare them. Concurrent lookups may finish in either order. Both paths include two `tool.completed` events. Only approval starts the editor.

With `--trace`, standard output contains a human-readable summary and one JSON object per event on lines beginning with `{`. Prompts and diagnostics go to standard error. On macOS or Linux you can isolate events with `node examples/demo.ts --approve --trace | grep '^{'`. Inspect the CLI exit status directly when testing rejection, since the pipeline may report the status of grep.

### Inspect the guide in PowerShell 7

From the repository root, capture Node's exit code before filtering the output. Parse each event separately so the summary stays out of the JSON parser.

```powershell
$lines = node examples/demo.ts --approve --trace
$exitCode = $LASTEXITCODE
$events = @($lines | Where-Object { $_ -like '{*' } |
    ForEach-Object { ConvertFrom-Json -InputObject $_ })
$guide = @($events | Where-Object { $_.taskId -eq 'guide' })
[pscustomobject]@{
    ExitCode = $exitCode
    EventCount = $events.Count
    GuideEventCount = $guide.Count
    LastGuideEvent = if ($guide.Count) { $guide[-1].event } else { $null }
}
```

Change the decision flags on the first line and rerun the whole block. The counts distinguish a rejected guide from an invalid command, even though both exit with code 1.

| Decision flags | ExitCode | EventCount | GuideEventCount | LastGuideEvent |
| --- | ---: | ---: | ---: | --- |
| None (keep `--trace`) | 0 | 13 | 1 | `approval.requested` |
| `--approve` | 0 | 18 | 6 | `task.completed` |
| `--reject` | 1 | 14 | 2 | `approval.rejected` |
| `--approve --reject` | 1 | 0 | 0 | `$null` |

The last row deliberately passes conflicting flags. Node prints usage to standard error before the workflow starts. PowerShell displays the missing event as a blank field. Pipe the summary object to `ConvertTo-Json` to see the explicit `null`.

## Check the project

Install the locked development tools with `npm ci --ignore-scripts`, then run `npm run verify`. To isolate a test, use `node --test tests/workflow.test.mjs`. If Node reports unsupported syntax, check `node --version` and the repository's .nvmrc.

## Optional model commentary

The offline guide works on its own. For live commentary, configure `OPENAI_API_KEY` and `OPENAI_MODEL` in your local process environment with a secrets manager. Use a model you can access that supports the [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create/). No .env file is read. Do not put a key in source, a command argument, an issue or a trace.

Run `node examples/demo.ts --review --model`. Only an affirmative response permits the final agent to send the generated reading hints and file locations to OpenAI. Network access and API charges may apply. The model has no permission to execute a tool. The CLI marks commentary as unverified. The public automated suite uses injected responses and never needs a service account.

A missing setting or provider failure leaves the guide in the failed state. Look for `Task guide failed (agent.failed).` on standard error. A task deadline instead produces `task.timeout`. The CLI omits raw provider responses. To retry locally, run `node examples/demo.ts --review` without the model flag.
