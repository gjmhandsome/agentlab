import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = new URL('../', import.meta.url);

// Run exactly the public example with an empty environment, including in CI.
function cli(args = [], input = '') {
  const run = spawnSync(process.execPath, ['examples/demo.ts', ...args], {
    cwd: fileURLToPath(root), env: {}, encoding: 'utf8', input, timeout: 5000
  });
  assert.ifError(run.error);
  return run;
}

test('the CLI pauses by default and only assembles the guide after approval', () => {
  const waiting = cli();
  assert.equal(waiting.status, 0, waiting.stderr);
  assert.match(waiting.stdout, /waiting/i);
  assert.doesNotMatch(waiting.stdout, /^1\. src\//m);
  const trace = cli(['--trace']);
  assert.equal(trace.status, 0, trace.stderr);
  assert.match(trace.stdout, /approval\.requested/);
  assert.doesNotMatch(trace.stdout, /approval\.granted/);
  const approved = cli(['--approve', '--trace']);
  assert.equal(approved.status, 0, approved.stderr);
  const events = approved.stdout.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  assert.deepEqual(events.filter(e => e.event === 'tool.completed').map(e => e.agentId).sort(), ['reviewer', 'scout']);
  const steps = events.filter(e => e.taskId === 'guide').map(e => e.event);
  assert.ok(steps.includes('approval.granted') && steps.indexOf('task.started') > steps.indexOf('approval.granted'));
  assert.ok(steps.includes('task.completed'));
  for (const [file, symbol] of [['engine', 'AgentEngine'], ['tools', 'ToolRegistry']]) {
    const path = 'src/' + file + '.ts';
    const lines = readFileSync(new URL(path, root), 'utf8').split('\n');
    const line = lines.findIndex(text => text.startsWith('export class ' + symbol)) + 1;
    assert.ok(line > 0);
    assert.ok(approved.stdout.split('\n').some(text => /^\d+\. /.test(text) && text.includes(path + ':' + line + ' ')));
  }
});

test('the CLI accepts manual decisions and reports rejection via its exit code', () => {
  const yes = cli(['--review'], 'y\n');
  assert.equal(yes.status, 0, yes.stderr);
  assert.match(yes.stdout, /Run completed · guide completed/);
  for (const result of [cli(['--reject']), cli(['--review'], '\n'), cli(['--review'], '')]) {
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Run failed · guide rejected/);
    assert.doesNotMatch(result.stdout, /^1\. src\//m);
  }
});

test('the CLI rejects contradictory decisions and unattended model flags before running', () => {
  for (const args of [['--approve', '--reject'], ['--model', '--approve']]) {
    const result = cli(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /usage/i);
    assert.equal(result.stdout, '');
  }
});
