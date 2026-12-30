# Roadmap

The first release targets a single application process and a small graph of trusted callbacks. See [architecture](architecture.md) and [tests](qa.md) for the implemented boundary.

| Next question | Experiment | Evidence required before expanding |
| --- | --- | --- |
| Can an operator resume after a crash? | Persist a versioned checkpoint and replay only safe tasks | A restart test with an approval and one non-repeatable effect |
| Does an agent find more useful sources than search alone? | Freeze a public fixture, query set and baseline | Evidence coverage, missing-source cases, timings and model version |
| When does parallel work help? | Replay a fixed graph with different concurrency limits | Compare omissions, latency and cost under the same total budget |

Persistent storage, a hosted dashboard, untrusted-code isolation and autonomous task generation remain outside this release.
