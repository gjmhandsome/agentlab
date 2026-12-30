import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AgentRegistry, ToolRegistry, AgentEngine, Orchestrator, InMemoryStore} from '../src/index.ts';

function workflow(agents, options = {}, tools = []) {
  const registry = new AgentRegistry();
  const toolbox = new ToolRegistry();
  for (const agent of agents) registry.register(agent);
  for (const tool of tools) toolbox.register(tool);
  return new Orchestrator(new AgentEngine(registry, toolbox), options);
}

const agent = (id, run, tools = []) => ({id, description: id + ' test agent', run, tools});
const task = (id, agent, dependsOn = []) => ({id, agent, input: 'red green blue', dependsOn});

test('two agents exchange a message, share a tool result and return a checked answer', async () => {
  const calls = [];
  const count = {
    name: 'count', description: 'Count words',
    validate: input => typeof input === 'string',
    run(input, ctx) {
      calls.push([ctx.task.id, input]);
      return input.split(' ').length;
    }
  };
  const run = workflow([
    agent('reader', async ctx => {
      const result = await ctx.callTool('count', ctx.task.input);
      ctx.send('report', 'words');
      return String(result);
    }, ['count']),
    agent('writer', ctx => ctx.dependencies.read + ' ' + ctx.messages[0].text)
  ], {}, [count]);
  const input = [task('report', 'writer', ['read']), task('read', 'reader')];
  assert.deepEqual(run.plan(input).map(t => t.id), ['read', 'report']);
  const result = await run.run(input);
  assert.equal(result.status, 'completed');
  assert.deepEqual(calls, [['read', 'red green blue']]);
  assert.equal(result.tasks.read.status, 'completed');
  assert.equal(result.tasks.report.output, '3 words');
  assert.equal(result.outputs.report, '3 words');
  assert.deepEqual(result.messages, [{from: 'read', to: 'report', text: 'words'}]);
  for (const {id, agent} of input) {
    const logs = result.logs.filter(row => row.taskId === id && row.agentId === agent);
    assert.ok(logs.length >= 2 && logs.every(row => row.event && row.runId === result.id && Number.isFinite(Date.parse(row.timestamp))));
  }
});

test('two independent tasks overlap, the queue stays bounded and aggregation waits for all inputs', async () => {
  // The first worker can only finish after a second worker enters. No timing comparison.
  const barrier = Promise.withResolvers();
  let active = 0, maximum = 0;
  const run = workflow([
    agent('worker', async ({task}) => {
      maximum = Math.max(maximum, ++active);
      if (active === 2) barrier.resolve();
      await barrier.promise;
      active--;
      return task.id.toUpperCase();
    }),
    agent('editor', ({dependencies}) => Object.values(dependencies).sort().join(''))
  ], {concurrency: 2, timeoutMs: 1000});
  const ids = ['a', 'b', 'c'];
  const result = await run.run([task('summary', 'editor', ids), ...ids.map(id => task(id, 'worker'))]);
  assert.equal(maximum, 2);
  assert.equal(result.status, 'completed');
  assert.equal(result.outputs.summary, 'ABC');
});

test('the planner rejects duplicate IDs, missing dependencies and cycles before execution', () => {
  const run = workflow([agent('worker', () => 'done')]);
  const a = task('a', 'worker');
  for (const input of [
    [a, a], [task('b', 'worker', ['missing'])],
    [task('b', 'worker', ['c']), task('c', 'worker', ['b'])]
  ]) assert.throws(() => run.plan(input));
});

test('the plan preserves an approval declared by a class accessor', async () => {
  let calls = 0;
  class Review {
    id = 'review';
    agent = 'worker';
    input = 'draft';
    get approval() { return true; }
  }
  const run = workflow([agent('worker', () => { calls++; return 'done'; })]);
  const pending = await run.run([new Review()]);
  assert.equal(pending.status, 'waiting');
  assert.equal(calls, 0);
  const final = await run.resume(pending.id, {review: true});
  assert.equal(final.outputs.review, 'done');
  assert.equal(calls, 1);
});

test('a synchronous result past the deadline cannot publish output or messages', async () => {
  const run = workflow([agent('worker', ctx => {
    ctx.send('next', 'late');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    return 'late';
  })], {timeoutMs: 5});
  const result = await run.run([task('start', 'worker'), task('next', 'worker', ['start'])]);
  assert.equal(result.tasks.start.errorCode, 'task.timeout');
  assert.equal(result.tasks.next.status, 'skipped');
  assert.deepEqual(result.outputs, {});
  assert.deepEqual(result.messages, []);
});

test('session memory crosses task boundaries, task memory stays scoped and separate runs start clean', async () => {
  const store = new InMemoryStore();
  const first = store.forTask('first');
  first.session.set('color', 'red');
  first.task.set('color', 'blue');
  assert.equal(store.forTask('second').session.get('color'), 'red');
  assert.equal(store.forTask('second').task.get('color'), undefined);
  assert.equal(store.forTask('first').task.get('color'), 'blue');
  const run = workflow([agent('worker', ({memory}) => {
    const previous = memory.session.get('seen');
    memory.session.set('seen', 'yes');
    return previous ?? 'clean';
  })]);
  const input = [task('start', 'worker'), task('end', 'worker', ['start'])];
  for (let i = 0; i < 2; i++) {
    const result = await run.run(input);
    assert.equal(result.outputs.start, 'clean');
    assert.equal(result.outputs.end, 'yes');
  }
});

test('approval pauses execution, validates decisions and resumes once with the same context', async () => {
  const calls = [];
  const run = workflow([
    agent('prepare', ctx => {
      calls.push(ctx.task.id);
      ctx.memory.session.set('revision', 'v1');
      ctx.send('publish', 'ready');
      return 'draft';
    }),
    agent('check', ctx => {
      calls.push(ctx.task.id);
      return [ctx.dependencies.write, ctx.memory.session.get('revision'), ctx.messages[0].text].join(' ');
    })
  ]);
  const input = [task('write', 'prepare'), {...task('publish', 'check', ['write']), approval: true}];
  const pending = await run.run(input);
  assert.equal(pending.status, 'waiting');
  assert.equal(pending.tasks.publish.status, 'waiting');
  assert.deepEqual(calls, ['write']);
  await assert.rejects(run.resume('missing', {publish: true}));
  for (const invalid of [{}, {write: true}, {publish: 'yes'}, {publish: true, unknown: false}]) {
    await assert.rejects(run.resume(pending.id, invalid));
  }
  const result = await run.resume(pending.id, {publish: true});
  assert.equal(result.status, 'completed');
  assert.equal(result.id, pending.id);
  assert.equal(result.outputs.publish, 'draft v1 ready');
  await assert.rejects(run.resume(pending.id, {publish: true}));
  assert.deepEqual(calls, ['write', 'publish']);
});

test('rejecting one step skips dependent work and keeps independent results', async () => {
  const calls = [];
  const run = workflow([agent('worker', ({task}) => { calls.push(task.id); return 'done'; })]);
  const pending = await run.run([
    {...task('review', 'worker'), approval: true},
    task('next', 'worker', ['review']), task('other', 'worker')
  ]);
  const result = await run.resume(pending.id, {review: false});
  assert.equal(result.status, 'failed');
  assert.equal(result.tasks.review.status, 'rejected');
  assert.equal(result.tasks.review.errorCode, 'approval.rejected');
  assert.equal(result.tasks.next.status, 'skipped');
  assert.equal(result.tasks.next.errorCode, 'dependency.failed');
  assert.equal(result.outputs.other, 'done');
  assert.deepEqual(calls, ['other']);
});

test('a failing agent leaves a safe error and keeps runtime data out of logs', async () => {
  const marker = 'private-sample-123';
  const run = workflow([agent('worker', ctx => {
    ctx.log(marker);
    throw new Error(marker);
  })]);
  const result = await run.run([{...task('work', 'worker'), input: marker}, task('send', 'worker', ['work'])]);
  assert.equal(result.status, 'failed');
  assert.equal(result.tasks.work.status, 'failed');
  assert.equal(result.tasks.work.errorCode, 'agent.failed');
  assert.equal(result.tasks.send.status, 'skipped');
  assert.ok(result.tasks.work.error);
  assert.ok(!JSON.stringify([result.logs, result.tasks.work.error]).includes(marker));
});

test('tool events distinguish permissions, input checks and actual handler calls', async () => {
  const scenarios = [
    { allowed: false, input: 'Engine', error: 'tool.denied', events: ['tool.failed'], checks: 0, calls: 0 },
    { allowed: true, input: 'Other', error: 'tool.invalid', events: ['tool.started', 'tool.failed'], checks: 1, calls: 0 },
    { allowed: true, input: 'Engine', error: undefined, events: ['tool.started', 'tool.completed'], checks: 1, calls: 1 },
  ];
  for (const scenario of scenarios) {
    let checks = 0;
    let calls = 0;
    const lookup = {
      name: 'locate', description: 'Find the engine',
      validate(value) { checks++; return value === 'Engine'; },
      run() { calls++; return 'engine.ts'; },
    };
    const reader = agent('reader', ctx => ctx.callTool('locate', ctx.task.input), scenario.allowed ? ['locate'] : []);
    const result = await workflow([reader], {}, [lookup]).run([{ ...task('read', 'reader'), input: scenario.input }]);
    assert.equal(result.tasks.read.errorCode, scenario.error);
    assert.equal(result.outputs.read, scenario.error ? undefined : 'engine.ts');
    const events = result.logs.map(row => row.event).filter(name => name.startsWith('tool.'));
    assert.deepEqual(events, scenario.events);
    assert.equal(checks, scenario.checks);
    assert.equal(calls, scenario.calls);
  }
});

test('tool failures retain their error code while keeping arguments and callback text out of logs', async () => {
  const marker = 'sample-user-data';
  const run = workflow([
    agent('worker', ctx => ctx.callTool('lookup', marker), ['lookup'])
  ], {}, [{
    name: 'lookup', description: 'A failing lookup', validate: () => true,
    run(value, ctx) {
      ctx.log(value);
      throw new Error(value);
    }
  }]);
  const result = await run.run([task('check', 'worker')]);
  assert.equal(result.tasks.check.errorCode, 'tool.failed');
  assert.ok(result.logs.some(event => event.event === 'tool.failed'));
  assert.ok(!JSON.stringify(result).includes(marker));
});

test('a slow agent receives cancellation and its late output is discarded', async () => {
  let aborted = false;
  const run = workflow([agent('slow', ({signal}) => new Promise(resolve => {
    signal.addEventListener('abort', () => { aborted = true; resolve('late'); }, {once: true});
  }))], {timeoutMs: 20});
  const result = await run.run([task('wait', 'slow')]);
  assert.equal(result.status, 'failed');
  assert.equal(result.tasks.wait.errorCode, 'task.timeout');
  assert.equal(result.outputs.wait, undefined);
  assert.equal(aborted, true);
});

test('messages stay on direct dependency edges and failed tasks never publish queued messages', async () => {
  const run = workflow([agent('sender', ctx => {
    ctx.send('next', 'uncommitted');
    ctx.send('other', 'not a dependent');
    return 'unexpected';
  }), agent('reader', ctx => String(ctx.messages.length))]);
  const result = await run.run([task('start', 'sender'), task('next', 'reader', ['start']), task('other', 'reader')]);
  assert.deepEqual(result.messages, []);
  assert.equal(result.tasks.start.status, 'failed');
  assert.equal(result.tasks.next.status, 'skipped');
  assert.equal(result.outputs.other, '0');
});

test('multiple approvals are independent and simultaneous resumes cannot run a task twice', async () => {
  const calls = [];
  const run = workflow([agent('reviewer', ({task}) => { calls.push(task.id); return task.input; })]);
  const initial = await run.run(['first', 'second'].map(id => ({...task(id, 'reviewer'), approval: true})));
  const partial = await run.resume(initial.id, {first: true});
  assert.equal(partial.status, 'waiting');
  assert.equal(partial.tasks.second.status, 'waiting');
  assert.equal(initial.tasks.first.status, 'waiting');
  const decisions = await Promise.allSettled([
    run.resume(initial.id, {second: true}),
    run.resume(initial.id, {second: true})
  ]);
  assert.deepEqual(decisions.map(decision => decision.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(decisions.find(decision => decision.status === 'fulfilled').value.status, 'completed');
  assert.deepEqual(calls, ['first', 'second']);
});
