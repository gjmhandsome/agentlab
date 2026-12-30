// Run from the AgentLab checkout, or pass its path as the first argument.
// Compare only task and event names, ignoring timestamps and run IDs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? '.');
const { createWalkthrough } = await import(pathToFileURL(resolve(root, 'examples/demo.ts')));
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const lookup = ['task.started', 'agent.started', 'tool.started', 'tool.completed', 'agent.completed', 'task.completed'];
const expected = {
  approved: ['approval.requested', 'approval.granted', 'task.started', 'agent.started', 'agent.completed', 'task.completed'],
  rejected: ['approval.requested', 'approval.rejected'],
};

// This contract is specific to the two lookups and one editor in this demo.
function checkTasks(rows, decision) {
  const events = id => rows.filter(([task]) => task === id).map(([, event]) => event);
  assert.deepEqual(events('engine'), lookup);
  assert.deepEqual(events('tools'), lookup);
  assert.deepEqual(events('guide'), expected[decision]);
  assert.equal(rows.length, lookup.length * 2 + expected[decision].length);
}

function checkDependencies(rows) {
  const position = (id, name) => rows.findIndex(([t, e]) => t === id && e === name);
  const request = position('guide', 'approval.requested');
  for (const task of ['engine', 'tools']) {
    const done = position(task, 'task.completed');
    assert.ok(done >= 0 && done < request, task + ' must finish before approval is requested');
  }
}

const report = { revision, node: process.version, platform: process.platform, arch: process.arch };
for (const decision of Object.keys(expected)) {
  const approved = decision === 'approved';
  const variants = new Map();
  const runs = 50;
  let first;
  for (let i = 0; i < runs; i++) {
    const { orchestrator, tasks } = createWalkthrough(false);
    const paused = await orchestrator.run(tasks);
    assert.equal(paused.status, 'waiting');
    const result = await orchestrator.resume(paused.id, { guide: approved });
    assert.equal(result.tasks.guide.status, approved ? 'completed' : 'rejected');
    assert.equal(typeof result.outputs.guide === 'string', approved);
    const rows = result.logs.map(({ taskId, event }) => [taskId, event]);
    checkTasks(rows, decision);
    checkDependencies(rows);
    first ??= rows;
    const key = JSON.stringify(rows);
    variants.set(key, (variants.get(key) ?? 0) + 1);
  }
  // Negative control on a copy. Preserve each task's order but move the
  // request just ahead of the last lookup completion in the combined log.
  const altered = first.slice();
  const gate = altered.findIndex(([, event]) => event === 'approval.requested');
  const [request] = altered.splice(gate, 1);
  altered.splice(gate - 1, 0, request);
  checkTasks(altered, decision);
  assert.throws(() => checkDependencies(altered), /must finish before approval/);
  report[decision] = {
    runs, contractPasses: runs, mismatchesAgainstFirst: runs - variants.get(JSON.stringify(first)),
    syntheticEarlyRequestDetected: true,
    variants: Array.from(variants, ([key, count]) => ({ count, events: JSON.parse(key) })),
  };
}
console.log(JSON.stringify(report, null, 2));
