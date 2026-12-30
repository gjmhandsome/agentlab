# Two valid traces can disagree on line seven

In [AgentLab](https://github.com/gjmhandsome/agentlab/tree/2d6ab235bc87506e7b72eff051b49136e78d1176), two agents read different source files in parallel. An editor needs both results and a human decision before it can write a guide. If I reject the handoff, I still expect to see both file reads.

I wanted to know which differences between two runs should fail a test. I ran the offline example 50 times with approval and 50 times with rejection. For each decision, I saved the first run as a reference. I compared only the task ID and event name, leaving out timestamps and run IDs.

**Eight of the 100 runs differed from their reference. All 100 followed the approval rules.**

| Decision | Runs | Engine lookup finished first | Registry lookup finished first | Matched the first sequence in that group |
| --- | ---: | ---: | ---: | ---: |
| Approve | 50 | 45 | 5 | 45 |
| Reject | 50 | 47 | 3 | 47 |

In this sample, both reference runs finished the engine lookup first. The first difference in the other runs appeared at event 7.

| Event | Engine first | Registry first |
| ---: | --- | --- |
| 7 | `engine · tool.completed` | `tools · tool.completed` |
| 10 | `tools · tool.completed` | `engine · tool.completed` |
| 13 | `guide · approval.requested` | `guide · approval.requested` |

Neither lookup consumes the other’s result. An exact sequence comparison would flag these eight runs even though both prerequisites were complete before the decision.

## A test that catches the wrong change

I checked each task’s events in order. Then I checked the [dependency between tasks](https://github.com/gjmhandsome/agentlab/blob/2d6ab235bc87506e7b72eff051b49136e78d1176/src/orchestrator.ts#L151-L168). Both lookups have to reach `task.completed` before `guide` requests approval. After a rejection, the trace must end immediately. After approval, the editor must start and finish.

To test the check itself, I made a copy of one log per decision and moved the approval request one event earlier. Every task still had the right events in the right order when viewed alone. The dependency check caught both altered copies. Those two examples were deliberately constructed and are excluded from the 100 runs.

The [regression test](../../tests/trace-order.test.mjs) makes each lookup finish first in turn and checks both decisions. It can exercise both orderings even if all 100 file reads happen to finish in the same order.

## Reproduce it

[Run script](compare-runs.mjs) · [Observed sequences and counts](results.json) · [Compare the public recordings](https://gjmhandsome.github.io/projects/#handoff)

Use Node.js 26.15.1 and Git. From the repository root, run `node experiments/trace-order/compare-runs.mjs` to test your current checkout. To test the exact source revision used for the table, make a separate worktree. The script stays in the current checkout.

```sh
git worktree add --detach ../agentlab-sample 2d6ab235bc87506e7b72eff051b49136e78d1176
node experiments/trace-order/compare-runs.mjs ../agentlab-sample
```

The sample used macOS on Apple silicon, one Node process, and a fresh orchestrator for every run. The script simulates the decisions and uses the local file lookups. It runs without a model or an API key. A repeat can produce a different split, including a single ordering. These counts describe one sample of the walkthrough. They tell us nothing about model quality or the frequency of failures in deployed agents.
