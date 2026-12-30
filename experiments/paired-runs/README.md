# Same task graph, two clocks

**Did the two reads overlap? Did the approval wait for both?** A timestamp alone cannot establish that a task needed another task's output. A list of events alone cannot measure elapsed time. The files below record both views of each run.

| Capture | Event order | Timing | Shared time | Whole observed run |
| --- | --- | --- | ---: | ---: |
| Two workers | [18 events](parallel/order.json) · [Inspect](https://gjmhandsome.github.io/trace-review/#approved) | [OTLP](parallel/timing.json) · [Waterfall](https://gjmhandsome.github.io/spanfold/#agentlab-parallel) | 399,792 ns | 2,996,500 ns |
| One worker | [18 events](serial/order.json) · [Inspect](https://gjmhandsome.github.io/trace-review/#serial) | [OTLP](serial/timing.json) · [Waterfall](https://gjmhandsome.github.io/spanfold/#agentlab-serial) | 0 ns | 2,635,917 ns |

Both runs requested approval at event 13. The parallel reads overlapped for about 400 µs. **The parallel run still took longer in this pair.** Each recording came from a separate local Node.js 26.15.1 invocation on macOS arm64, parallel first. Filesystem caching, scheduling, startup within the tasks and logging overhead can dominate two small reads. These captures illustrate an ordering rule and an interval calculation. Two observations cannot establish a speedup or a slowdown.

## Reproduce

From the AgentLab root, choose a new directory for each capture.

```sh
node examples/capture.ts trial-parallel
node examples/capture.ts --serial trial-serial
node review.ts --require-complete trial-parallel/order.json
node review.ts --require-complete trial-serial/order.json
```

Open each `timing.json` with [Spanfold](https://gjmhandsome.github.io/spanfold/) and select **AgentLab run**. To read the same files with a sibling clone of [Spanfold](https://github.com/gjmhandsome/spanfold), run the following commands.

```sh
node ../spanfold/cli.mjs trial-parallel/timing.json
node ../spanfold/cli.mjs trial-serial/timing.json
```

The capture command uses the offline walkthrough, automatically grants approval and writes two files from one completed snapshot. Add `--reject` to record a refusal instead. A successful capture exits with zero in either case. Run the reviewer with `--require-complete` when a refusal should fail your check. Replays can have different elapsed times, IDs and completion orders.

## How to read the timestamps

Each event uses the same monotonic process clock, anchored to Unix wall time once at session creation. Nanoseconds specify the unit. Absolute timestamps have only the precision of the wall-clock anchor. The root starts at the first scheduler event and ends at the last one. It excludes Node startup, plan creation, file export and any activity outside that window.

[The exporter](../../src/otlp.ts) uses [OTLP JSON](https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding). It creates a child span per task that actually ran and one for each approval wait. The approval here is automatic, so that interval does not measure human response time. There are no unambiguous identifiers for concurrent tool calls within a task. The exporter leaves them out. A rejected run and its rejected approval receive error status to match AgentLab’s failed run. The ordering check can still pass.

[Tests](../../tests/timing.test.mjs) compare every task and approval milestone with its counterpart in timestamp order and independently compute the intersection of the read intervals. The portable order file omits timestamps. Both files retain task labels. Review labels before sharing.
