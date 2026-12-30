import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { samples } from '../scripts/samples.mjs';
import {
  Orchestrator, exportTrace, readTrace, reviewTrace, TraceFormatError, traceLimits,
} from '../src/index.ts';

const task = (id, dependsOn = [], approval = false) => ({ id, dependsOn, approval });
const plan = (tasks, events, status = 'completed') => ({
  schema: 'agentlab.trace.v1', status, tasks,
  events: events.map(([taskId, event]) => ({ taskId, event })),
});
const root = new URL('../', import.meta.url);
function cli(args, input = '') {
  const run = spawnSync(process.execPath, args, { cwd: root, env: {}, input, encoding: 'utf8', timeout: 8000 });
  assert.ifError(run.error);
  return run;
}

test('two parallel orders and a serial order all satisfy the same approval rule', () => {
  assert.notDeepEqual(samples.approved.events, samples.reordered.events);
  for (const sample of [samples.approved, samples.reordered, samples.serial]) {
    const result = reviewTrace(sample);
    assert.equal(result.valid, true);
    assert.deepEqual(result.states, { engine: 'completed', tools: 'completed', guide: 'completed' });
  }
  const { issue, states } = reviewTrace(samples.early);
  assert.deepEqual([issue.at, issue.taskId, issue.blockedBy, issue.code], [12, 'guide', 'tools', 'dependency']);
  assert.deepEqual(states, { engine: 'completed', tools: 'running', guide: 'pending' });
  assert.equal(reviewTrace(samples.rejected).states.guide, 'rejected');
});

test('the scheduler accepts all linear extensions of two tasks with two events each', () => {
  const tasks = [task('a'), task('b'), task('gate', ['a','b'], true)];
  const steps = [['a', 'task.started'], ['a', 'task.completed'], ['b', 'task.started'], ['b', 'task.completed'],
    ['gate','approval.requested']];
  let count = 0;
  function permute(ids) {
    if (ids.length < steps.length) {
      for (const id of steps.keys()) if (!ids.includes(id)) permute([...ids, id]);
      return;
    }
    const expected = ids.indexOf(0) < ids.indexOf(1) && ids.indexOf(2) < ids.indexOf(3) && ids[4] === 4;
    const result = reviewTrace(plan(tasks, ids.map(id => steps[id]), 'waiting'));
    assert.equal(result.valid, expected, String(ids));
    count += Number(result.valid);
  }
  permute([]);
  assert.equal(count, 6);
});

test('approval needs a request, a checkpoint and a grant before work starts', () => {
  const a = task('a', [], true);
  for (const events of [
    [['a','task.started']], [['a','approval.granted']], [['a','approval.rejected']],
    [['a','approval.requested'], ['a','task.started']],
    [['a','approval.requested'], ['a','approval.rejected'], ['a','approval.granted']],
  ]) assert.equal(reviewTrace(plan([a], events)).issue.code, 'approval');
  for (const events of [[], [['b','task.started']]]) {
    const { issue } = reviewTrace(plan([a, task('b')], [['a','approval.requested'], ...events, ['a','approval.granted']]));
    assert.equal(issue.blockedBy, 'b');
  }
  assert.equal(reviewTrace(plan([task('a')], [['a','approval.requested']])).issue.code, 'approval');
});

test('waiting can defer descendants but never an unrelated task, invalid skip or partial work', () => {
  const events = [['gate', 'approval.requested']];
  const tasks = [task('child', ['gate']), task('gate', [], true), task('next', ['child'])];
  assert(reviewTrace(plan(tasks, events, 'waiting')).valid);
  assert.equal(reviewTrace(plan([...tasks, task('other')], events, 'waiting')).issue.taskId, 'other');
  assert.equal(reviewTrace(plan(tasks, [...events, ['next','task.skipped']], 'waiting')).issue.code, 'skip');
  assert.equal(reviewTrace(plan(tasks, events)).issue.code, 'outcome');
  assert.equal(reviewTrace(plan([task('x')], [['x','task.started']])).issue.code, 'unfinished');
  assert.equal(reviewTrace(plan([task('x')], [['x','tool.started']])).issue.code, 'transition');
  assert.equal(reviewTrace(plan([task('x')], [['x','task.started'],['x','task.completed'],['x','agent.event']])).issue.at, 3);
});

test('real scheduler snapshots handle failure, partial review, batched decisions and cascading skips', async () => {
  const tasks = [
    task('a', [], true), task('b', [], true), task('c', [], true), task('broken'),
    task('join', ['a','broken']), task('x', ['join']), task('blocked', ['b']), task('constructor', ['a']),
  ].map(t => ({ ...t, input: 'private-data', agent: 'reader' }));
  const app = new Orchestrator({ execute(t, ctx) {
    if (t.id === 'broken') throw new Error('private-data');
    if (t.id === 'a') ctx.send('constructor', 'private-data');
    ctx.log('private-data');
    return 'private-data';
  } });
  const first = await app.run(tasks);
  const second = await app.resume(first.id, { a: true });
  const third = await app.resume(first.id, { b: false, c: true });
  for (const run of [first, second, third]) {
    const encoded = JSON.stringify(exportTrace(tasks, run));
    assert(!encoded.includes('private-data') && !encoded.includes(run.id) && !encoded.includes('reader'));
    const result = readTrace(encoded);
    assert(result.valid, result.issue?.message);
    assert.deepEqual(result.states, Object.fromEntries(Object.entries(run.tasks).map(([id, t]) => [id,t.status])));
  }
  assert.equal(third.status, 'failed');
  assert.equal(third.tasks.blocked.status, 'skipped');
  assert.throws(() => exportTrace(tasks, { ...third, id: 'other' }), TraceFormatError);
});

test('malformed input fails before review and the error never echoes unknown values', () => {
  const value = plan([task('a')], []);
  for (const input of [
    null, {}, { ...value, schema: 'other' }, { ...value, status: 'secret' },
    { ...value, extra: 'secret' }, { ...value, tasks: [] }, { ...value, events: {} },
    ...[[task('a'), task('a')], [task('a',['b'])], [task('a',['b']),task('b',['a'])],
      [task('a',['a'])], [task('a',['b','b']),task('b')], [task('<secret>')], [task('a', [], 1)],
      [task('a', undefined, 'secret')], [{ ...task('a'), input: 'secret' }],
      Array.from({ length: 257 }, (_, i) => task('t'+i)),
      Array.from({ length: 66 }, (_, i) => task('t'+i,Array.from({length:i}, (_,j) => 't'+j))),
    ].map(tasks => ({ ...value, tasks })),
    plan(value.tasks, [['secret','task.started']]), plan(value.tasks, [['a','secret']]),
    { ...value, events: Array(10001).fill({ taskId: 'a', event: 'task.started' }) },
    { ...value, events: [{ taskId: 'a', event: 'task.started', message: 'secret' }] },
  ]) assert.throws(() => reviewTrace(input), e => e instanceof TraceFormatError && !e.message.includes('secret'));
  for (const text of ['{invalid', '界'.repeat(400000), new Uint8Array([255]), Buffer.alloc(traceLimits.bytes + 1)]) {
    assert.throws(() => readTrace(text), TraceFormatError);
  }
  assert(readTrace('\uFEFF' + JSON.stringify(samples.approved)).valid);
});

test('CLI separates a valid rejection from a required successful run', () => {
  for (const [flags, status, code] of [
    [[], 'waiting', 0], [['--approve'], 'completed', 0], [['--reject'], 'failed', 1],
    [['--review'], 'completed', 0],
  ]) {
    const run = cli(['examples/demo.ts', '--export', ...flags], 'y\n');
    assert.equal(run.status, code, run.stderr);
    assert.equal(JSON.parse(run.stdout).status, status);
    assert.doesNotMatch(run.stdout, /source|\.ts|timestamp|runId|agentId|timeUnixNano/i);
    const order = cli(['review.ts', '--json', '-'], run.stdout);
    assert.equal(order.status, 0);
    assert.equal(JSON.parse(order.stdout).valid, true);
    const gate = cli(['review.ts', '--require-complete', '-'], run.stdout);
    assert.equal(gate.status, status === 'completed' ? 0 : 1);
  }
  for (const flags of [['--model','--review'], ['--trace']]) {
    assert.equal(cli(['examples/demo.ts','--export',...flags]).status, 1);
  }
});

test('CLI distinguishes a broken order from invalid input and reads local files', () => {
  const early = cli(['review.ts', '-'], JSON.stringify(samples.early));
  assert.equal(early.status, 1);
  assert.match(early.stdout, /Event 12.*tools/);
  assert.equal(cli(['review.ts', 'experiments/paired-runs/parallel/order.json']).status, 0);
  assert.equal(cli(['review.ts', '-'], '{oops').status, 2);
  assert.equal(cli(['review.ts', '-'], ' '.repeat(traceLimits.bytes + 1)).status, 2);
  for (const args of [[], ['missing.json'], ['--unknown'], ['x', 'y']]) {
    assert.equal(cli(['review.ts', ...args]).status, 2);
  }
});
