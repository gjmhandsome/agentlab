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

test('piped review and EOF preserve every trace record on a separate line', () => {
  for (const input of ['y\n', 'n\n', '\n', '']) {
    const approved = input === 'y\n';
    const result = cli(['--review', '--trace'], input);
    assert.equal(result.status, approved ? 0 : 1);
    assert.match(result.stderr, /Assemble the guide locally/);
    assert.doesNotMatch(result.stdout, /Assemble the guide/);
    const records = result.stdout.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    assert.equal(new Set(records.map(record => record.runId)).size, 1);
    for (const id of ['engine', 'tools']) {
      assert.deepEqual(records.filter(record => record.taskId === id).map(record => record.event), [
        'task.started', 'agent.started', 'tool.started', 'tool.completed', 'agent.completed', 'task.completed',
      ]);
    }
    assert.deepEqual(records.filter(record => record.taskId === 'guide').map(record => record.event),
      approved ? ['approval.requested', 'approval.granted', 'task.started', 'agent.started', 'agent.completed', 'task.completed']
        : ['approval.requested', 'approval.rejected']);
  }
});

test('the PowerShell quick start preserves the CLI status and counts only trace events', t => {
  const doc = readFileSync(new URL('docs/quick-start.md', root), 'utf8');
  const snippet = doc.match(/^```powershell\r?\n([\s\S]*?)^```/m)?.[1];
  assert.ok(snippet?.includes('--approve'), 'missing PowerShell trace example');
  for (const [decision, expected] of [
    ['', {ExitCode: 0, EventCount: 13, GuideEventCount: 1, LastGuideEvent: 'approval.requested'}],
    ['--approve', {ExitCode: 0, EventCount: 18, GuideEventCount: 6, LastGuideEvent: 'task.completed'}],
    ['--reject', {ExitCode: 1, EventCount: 14, GuideEventCount: 2, LastGuideEvent: 'approval.rejected'}],
    ['--approve --reject', {ExitCode: 1, EventCount: 0, GuideEventCount: 0, LastGuideEvent: null}],
  ]) {
    const script = snippet.replace('--approve', decision);
    const run = spawnSync('pwsh', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `& {\n${script}\n} | ConvertTo-Json -Compress`
    ], {cwd: fileURLToPath(root), encoding: 'utf8', timeout: 15000});
    if (run.error?.code === 'ENOENT' && !process.env.GITHUB_ACTIONS) return t.skip('PowerShell 7 is not installed');
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    if (!expected.EventCount) {
      assert.match(run.stderr, /Usage: node examples\/demo\.ts/);
      assert.doesNotMatch(run.stderr, /InvalidOperation|RuntimeException/);
    }
    assert.deepEqual(JSON.parse(run.stdout), expected, decision);
  }
});

test('missing model settings report a fixed failure code and an offline retry without a trace', () => {
  const result = cli(['--review', '--model'], 'y\n');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Run failed · guide failed/);
  assert.match(result.stderr, /guide.*agent\.failed/);
  assert.match(result.stderr, /node examples\/demo\.ts --review/);
  assert.doesNotMatch(result.stdout + result.stderr, /Set OPENAI_|Error:|Authorization:|Bearer |at file:/);
  const rejection = cli(['--review', '--model'], 'n\n');
  assert.equal(rejection.status, 1);
  assert.match(rejection.stdout, /guide rejected/);
  assert.doesNotMatch(rejection.stderr, /agent\.failed|retry/i);
});

test('help is available before installing any packages and never starts a run', () => {
  for (const flag of ['--help', '-h']) {
    const result = cli([flag]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /node examples\/demo\.ts/);
    for (const option of ['--review', '--approve', '--reject', '--trace', '--model']) {
      assert(result.stdout.includes(option));
    }
    assert.doesNotMatch(result.stdout, /Source checks:|approval\.requested/);
    assert.equal(result.stderr, '');
  }
});
