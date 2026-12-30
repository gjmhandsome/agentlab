import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { readTrace, traceLimits, TraceFormatError } from './src/trace.ts';

const usage = 'Usage: node review.ts [--json] [--require-complete] <FILE.json | ->';

async function load(path: string) {
  const stream = path === '-' ? process.stdin : createReadStream(path);
  let total = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > traceLimits.bytes) throw new TraceFormatError('Choose a trace up to 1 MiB.');
    chunks.push(chunk);
  }
  return readTrace(Buffer.concat(chunks));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      'require-complete': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(usage + '\nUse - to read stdin. --require-complete also fails on a valid waiting or failed run.');
    return;
  }
  if (positionals.length !== 1 || !positionals[0]) throw new TraceFormatError(usage);
  const { trace, states, valid, issue } = await load(positionals[0]);
  const pass = valid && (!values['require-complete'] || trace.status === 'completed');
  if (values.json) {
    console.log(JSON.stringify({ pass, valid, status: trace.status, events: trace.events.length, states, issue }));
  } else {
    console.log((valid ? 'Order valid' : 'Order invalid') + ' · ' + trace.events.length
      + ' events · ' + trace.tasks.length + ' tasks · declared ' + trace.status);
    if (issue) console.log((issue.at ? 'Event ' + issue.at : 'End of trace') + ' · ' + issue.message);
    else for (const task of trace.tasks) console.log(task.id + ' · ' + states[task.id]);
    if (valid && !pass) console.log('A completed run is required.');
  }
  if (!pass) process.exitCode = 1;
}

if (import.meta.main) main().catch(error => {
  console.error(error instanceof TraceFormatError ? error.message : 'Could not read the trace. ' + usage);
  process.exitCode = 2;
});
