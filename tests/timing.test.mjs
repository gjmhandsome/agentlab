import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createWalkthrough } from '../examples/demo.ts';
import { exportTiming, readTrace, TraceFormatError } from '../src/index.ts';

function inspect(value) {
  const [{ resource, scopeSpans }] = value.resourceSpans;
  assert.equal(resource.attributes[0].value.stringValue, 'agentlab');
  const { spans } = scopeSpans[0];
  const [root, ...children] = spans;
  assert.equal(root.name, 'AgentLab run');
  assert.equal(new Set(spans.map(s => s.spanId)).size, spans.length);
  assert.match(root.traceId, /^[0-9a-f]{32}$/);
  for (const child of children) {
    assert.match(child.spanId, /^[0-9a-f]{16}$/);
    assert.equal(child.traceId, root.traceId);
    assert.equal(child.parentSpanId, root.spanId);
    assert.equal(typeof child.startTimeUnixNano, 'string');
    assert(BigInt(child.startTimeUnixNano) >= BigInt(root.startTimeUnixNano));
    assert(BigInt(child.endTimeUnixNano) <= BigInt(root.endTimeUnixNano));
    assert(BigInt(child.startTimeUnixNano) <= BigInt(child.endTimeUnixNano));
  }
  return spans;
}

test('one measured run yields timings for tasks and approval, without messages or task inputs', async () => {
  for (const grant of [true, false]) {
    const { tasks, orchestrator } = createWalkthrough();
    const paused = await orchestrator.run(tasks);
    assert.throws(() => exportTiming(tasks, paused), /Finish the run/);
    const run = await orchestrator.resume(paused.id, { guide: grant });
    const timing = exportTiming(tasks, run);
    assert.doesNotMatch(JSON.stringify(timing), /Where is|ToolRegistry|AgentEngine|src\/|\.ts|located|runId/);
    const spans = inspect(timing);
    assert.equal(spans.length, grant ? 5 : 4);
    assert.equal(spans[0].status.code, grant ? 1 : 2);
    assert.equal(spans.some(s => s.name === 'Task · guide'), grant);
    assert.equal(spans.find(s => s.name === 'Approval · guide').status.code, grant ? 1 : 2);
    for (const time of [undefined, '0', '18446744073709551616', '-1']) {
      const copy = structuredClone(run);
      copy.logs.at(-1).timeUnixNano = time;
      assert.throws(() => exportTiming(tasks, copy), TraceFormatError);
    }
  }
});

test('the published pair preserves the observed overlap and zero-overlap control', () => {
  for (const [mode, expected] of [['parallel', 399792n], ['serial', 0n]]) {
    const read = file => readFileSync(new URL('../experiments/paired-runs/' + mode + '/' + file, import.meta.url));
    const order = readTrace(read('order.json'));
    assert(order.valid);
    const spans = inspect(JSON.parse(read('timing.json')));
    const [a, b] = spans.filter(s => /^Task · (engine|tools)$/.test(s.name));
    const start = [a, b].map(s => BigInt(s.startTimeUnixNano)).reduce((x,y) => x > y ? x : y);
    const end = [a, b].map(s => BigInt(s.endTimeUnixNano)).reduce((x,y) => x < y ? x : y);
    assert.equal(end > start ? end - start : 0n, expected);
    const milestones = spans.slice(1).flatMap(s => {
      const [kind, id] = s.name.split(' · ');
      const [from, to] = kind === 'Task' ? ['task.started', 'task.completed'] : ['approval.requested', 'approval.granted'];
      return [[s.startTimeUnixNano,id,from],[s.endTimeUnixNano,id,to]];
    }).sort(([t1], [t2]) => Number(BigInt(t1)-BigInt(t2)));
    assert.deepEqual(milestones.map(([,id,event]) => ({ taskId:id, event })),
      order.trace.events.filter(e => /^(task|approval)\./.test(e.event)));
  }
});

test('capture writes a pair to a new directory, never over an existing recording', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agentlab-capture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'run');
  const invoke = () => spawnSync(process.execPath, ['examples/capture.ts','--serial','--reject',output],
    { cwd: new URL('../', import.meta.url), env: {}, encoding: 'utf8', timeout: 8000 });
  const first = invoke();
  assert.equal(first.status, 0, first.stderr);
  const timing = readFileSync(join(output, 'timing.json'), 'utf8');
  assert.equal(inspect(JSON.parse(timing)).length, 4);
  assert.equal(readTrace(readFileSync(join(output, 'order.json'))).states.guide, 'rejected');
  assert.equal(invoke().status, 2);
  assert.equal(readFileSync(join(output, 'timing.json'), 'utf8'), timing);
});
