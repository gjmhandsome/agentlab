import { randomBytes } from 'node:crypto';
import { exportTrace, reviewTrace, TraceFormatError } from './trace.ts';
import type { RunResult, Task } from './types.ts';

function id(size: number) {
  let value;
  do value = randomBytes(size).toString('hex');
  while (/^0+$/.test(value));
  return value;
}

/**
 * Produce one offline OTLP JSON export. The root is the observed scheduler window.
 * Only tasks and approval waits have unambiguous start/end pairs in these logs.
 */
export function exportTiming(tasks: readonly Task[], run: RunResult) {
  const { trace, issue } = reviewTrace(exportTrace(tasks, run));
  if (issue) throw new TraceFormatError(issue.message);
  if (trace.status === 'waiting') throw new TraceFormatError('Finish the run before exporting timing.');
  let last = 0n;
  const times = run.logs.map(row => {
    const time = row.timeUnixNano;
    if (!time || !/^\d{1,20}$/.test(time) || BigInt(time) < last || BigInt(time) > 18446744073709551615n) {
      throw new TraceFormatError('Expected monotonic Unix nanoseconds for every event.');
    }
    last = BigInt(time);
    return time;
  });

  const traceId = id(16);
  const root = id(8);
  const spans = [{
    traceId, spanId: root, name: 'AgentLab run', kind: 1,
    startTimeUnixNano: times[0]!, endTimeUnixNano: times.at(-1)!,
    status: { code: trace.status === 'completed' ? 1 : 2 },
  }] as Array<{
    traceId: string; spanId: string; parentSpanId?: string; name: string; kind: number;
    startTimeUnixNano: string; endTimeUnixNano: string; status: { code: number };
  }>;
  const started = new Map<string, string>();
  for (const [index, { taskId, event }] of trace.events.entries()) {
    if (event === 'task.started' || event === 'approval.requested') {
      started.set(taskId, times[index]!);
    } else if (event === 'task.completed' || event === 'task.failed'
        || event === 'approval.granted' || event === 'approval.rejected') {
      const approval = event.startsWith('approval.');
      spans.push({
        traceId, spanId: id(8), parentSpanId: root, name: (approval ? 'Approval · ' : 'Task · ') + taskId,
        kind: 1, startTimeUnixNano: started.get(taskId)!, endTimeUnixNano: times[index]!,
        status: { code: event === 'task.failed' || event === 'approval.rejected' ? 2 : 1 },
      });
      started.delete(taskId);
    }
  }
  return { resourceSpans: [{
    resource: { attributes: [{ key: 'service.name', value: { stringValue: 'agentlab' } }] },
    scopeSpans: [{ scope: { name: 'agentlab/scheduler' }, spans }],
  }] };
}
