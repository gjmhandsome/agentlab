import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { AgentEngine, AgentRegistry, Orchestrator, ToolRegistry } from '../src/index.ts';

// Make both completion orders observable without relying on filesystem timing.
for (const first of ['engine', 'tools']) {
  test('approval waits for both lookups when ' + first + ' finishes first', async () => {
    for (const approve of [true, false]) {
      const agents = new AgentRegistry()
        .register({
          id: 'reader', description: 'Read one source',
          async run({ task }) {
            if (task.id !== first) await setImmediate();
            return task.id;
          },
        })
        .register({
          id: 'editor', description: 'Combine both sources',
          run: ({ dependencies }) => dependencies.engine + '+' + dependencies.tools,
        });
      const app = new Orchestrator(new AgentEngine(agents, new ToolRegistry()), { concurrency: 2 });
      const paused = await app.run([
        { id: 'engine', agent: 'reader', input: 'engine' },
        { id: 'tools', agent: 'reader', input: 'tools' },
        { id: 'guide', agent: 'editor', input: 'combine', dependsOn: ['engine', 'tools'], approval: true },
      ]);
      const milestones = paused.logs.filter(e => ['task.completed', 'approval.requested'].includes(e.event));
      const other = first === 'tools' ? 'engine' : 'tools';
      assert.deepEqual(milestones.map(e => [e.taskId, e.event]), [
        [first, 'task.completed'], [other, 'task.completed'], ['guide', 'approval.requested'],
      ]);
      const result = await app.resume(paused.id, { guide: approve });
      const guide = result.logs.filter(e => e.taskId === 'guide').map(e => e.event);
      assert.deepEqual(guide, approve
        ? ['approval.requested', 'approval.granted', 'task.started', 'agent.started', 'agent.completed', 'task.completed']
        : ['approval.requested', 'approval.rejected']);
      assert.equal(result.outputs.guide, approve ? 'engine+tools' : undefined);
    }
  });
}
