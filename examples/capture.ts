import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { exportTiming, exportTrace } from '../src/index.ts';
import { createWalkthrough } from './demo.ts';

const usage = 'Usage: node examples/capture.ts [--serial] [--reject] NEW_DIRECTORY';

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    serial: { type: 'boolean' }, reject: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return console.log(usage + '\nSave order.json and timing.json from the same offline run.');
  const directory = positionals[0];
  if (!directory || positionals.length !== 1) throw new Error();
  const { tasks, orchestrator } = createWalkthrough(false, values.serial ? 1 : 2);
  const waiting = await orchestrator.run(tasks);
  const run = await orchestrator.resume(waiting.id, { guide: !values.reject });
  if (run.tasks.guide?.status !== (values.reject ? 'rejected' : 'completed')) throw new Error();
  const order = exportTrace(tasks, run);
  const timing = exportTiming(tasks, run);
  // Refuse to mix captures or replace a user's existing files.
  await mkdir(directory);
  for (const [name, value] of [['order.json', order], ['timing.json', timing]] as const) {
    await writeFile(join(directory, name), JSON.stringify(value) + '\n', { flag: 'wx' });
  }
  console.log('Saved order.json and timing.json · ' + (values.serial ? 'serial' : 'parallel')
    + ' · guide ' + run.tasks.guide.status + ' · ' + order.events.length + ' events');
}

if (import.meta.main) main().catch(() => {
  console.error('Capture failed. Use a new directory with a writable parent.\n' + usage);
  process.exitCode = 2;
});
