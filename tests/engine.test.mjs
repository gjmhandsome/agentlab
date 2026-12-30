import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AgentRegistry} from '../src/registry.ts';
import {AgentEngine} from '../src/engine.ts';
import {ToolRegistry} from '../src/tools.ts';
import {InMemoryStore} from '../src/memory.ts';

const task = {id: 'measure', agent: 'counter', input: 'abc'};
const count = {name: 'count', description: 'Count letters', validate: x => typeof x === 'string', run: x => x.length};
const counter = {
  id: 'counter', description: 'Measure a string', tools: ['count'],
  run: async ctx => String(await ctx.callTool('count', ctx.task.input))
};
function context(signal = new AbortController().signal) {
  return {
    task, dependencies: {}, messages: [], signal,
    memory: new InMemoryStore().forTask(task.id, signal),
    log() {}, send() {}
  };
}

test('registry lifecycle supports disabling and re-enabling an existing agent', async () => {
  const agents = new AgentRegistry().register(counter);
  const engine = new AgentEngine(agents, new ToolRegistry().register(count));
  assert.throws(() => agents.register(counter));
  assert.throws(() => agents.register({...counter, id: ''}));
  assert.throws(() => agents.get('unknown'));
  assert.equal(agents.get('counter').id, counter.id);
  agents.setEnabled(counter.id, false);
  assert.equal(agents.list()[0].enabled, false);
  assert.throws(() => agents.get(counter.id));
  await assert.rejects(engine.execute(task, context()), /disabled/i);
  agents.setEnabled(counter.id, true);
  assert.equal(agents.list()[0].enabled, true);
  assert.equal(await engine.execute(task, context()), '3');
});

test('tools validate before invocation and report failures without echoing callback details', async () => {
  let calls = 0;
  const marker = 'callback-only-data';
  const tools = new ToolRegistry().register({...count, run: input => {
    calls++;
    if (input === 'fail') throw new Error(marker);
    return count.run(input);
  }});
  assert.throws(() => tools.register(count));
  assert.throws(() => tools.register({...count, name: '', validate: undefined}));
  assert.equal(tools.list()[0].name, count.name);
  await assert.rejects(tools.invoke('missing', 'abc', context()), /unknown tool/i);
  await assert.rejects(tools.invoke('count', 3, context()), /invalid tool input/i);
  assert.equal(calls, 0);
  assert.equal(await tools.invoke('count', 'abc', context()), 3);
  await assert.rejects(tools.invoke('count', 'fail', context()), error => {
    assert.match(error.message, /tool execution failed/i);
    assert.ok(!String(error).includes(marker));
    return true;
  });
  assert.equal(calls, 2);
});

test('agent permissions and cancellation prevent unwanted tool execution', async () => {
  let calls = 0;
  const tools = new ToolRegistry().register({...count, run: () => ++calls});
  const allowed = [];
  const agents = new AgentRegistry().register({...counter, tools: allowed});
  allowed.push('count');
  await assert.rejects(new AgentEngine(agents, tools).execute(task, context()), /tool not allowed/i);
  const enabled = new AgentEngine(new AgentRegistry().register(counter), tools);
  await assert.rejects(enabled.execute(task, context(AbortSignal.abort())));
  await assert.rejects(tools.invoke('count', 'abc', context(AbortSignal.abort())));
  assert.equal(calls, 0);
});

test('a completed agent cannot reuse its tool handle', async () => {
  let callLater;
  let calls = 0;
  const tools = new ToolRegistry().register({...count, run: () => ++calls});
  const agents = new AgentRegistry().register({...counter, run(ctx) {
    callLater = ctx.callTool;
    return 'done';
  }});
  assert.equal(await new AgentEngine(agents, tools).execute(task, context()), 'done');
  await assert.rejects(callLater('count', 'abc'), /aborted/i);
  assert.equal(calls, 0);
});

test('invalid or cancelled memory writes do not change active session values', () => {
  const memory = new InMemoryStore();
  const controller = new AbortController();
  const writer = memory.forTask('write', controller.signal);
  writer.session.set('key', 'before');
  assert.throws(() => writer.task.set(' ', 'bad key'));
  assert.throws(() => writer.session.set('key', 10));
  controller.abort();
  assert.throws(() => writer.session.set('key', 'late'));
  assert.equal(memory.forTask('read').session.get('key'), 'before');
});
