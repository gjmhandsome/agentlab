import { readFileSync } from 'node:fs';
import { createWalkthrough } from '../examples/demo.ts';
import { reviewTrace } from '../src/trace.ts';
import assert from 'node:assert/strict';

const input = name => JSON.parse(readFileSync(new URL('../experiments/' + name, import.meta.url), 'utf8'));
const { approved, rejected } = input('trace-order/results.json');
const tasks = createWalkthrough().tasks.map(({ id, dependsOn = [], approval = false }) => ({ id, dependsOn, approval }));

function recorded(rows, status) {
  return {
    schema: 'agentlab.trace.v1', status, tasks,
    events: rows.events.map(([taskId, event]) => ({ taskId, event })),
  };
}

export const samples = {
  approved: input('paired-runs/parallel/order.json'),
  reordered: recorded(approved.variants[1], 'completed'),
  rejected: recorded(rejected.variants[0], 'failed'),
  serial: input('paired-runs/serial/order.json'),
  early: recorded(approved.variants[0], 'completed'),
};
const events = samples.early.events;
[events[11], events[12]] = [events[12], events[11]];

assert.deepEqual(samples.approved, recorded(approved.variants[0], 'completed'));
for (const [name, trace] of Object.entries(samples)) {
  const { valid, issue } = reviewTrace(trace);
  assert.equal(valid, name !== 'early', name);
  if (!valid) {
    assert.equal(issue.at, 12);
    assert.equal(issue.blockedBy, 'tools');
  }
}
