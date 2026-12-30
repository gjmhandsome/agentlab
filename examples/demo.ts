import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { stdin, stderr } from 'node:process';
import {
  AgentEngine, AgentRegistry, Orchestrator, ToolRegistry, createOpenAIModel, exportTrace,
  type Task, type AgentContext,
} from '../src/index.ts';

// Only these public files are selectable. Never interpret a tool argument as a path.
const symbols = new Map([
  ['AgentEngine', 'src/engine.ts'],
  ['ToolRegistry', 'src/tools.ts'],
]);

function isSymbol(value: unknown): value is string {
  return typeof value === 'string' && symbols.has(value);
}

export function createWalkthrough(useModel = false, concurrency = 2) {
  const tools = new ToolRegistry().register({
    name: 'locate',
    description: 'Find an exported class in the AgentLab source tree.',
    validate: isSymbol,
    async run(value: unknown) {
      if (!isSymbol(value)) throw new Error('Unknown symbol');
      const file = symbols.get(value)!;
      const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
      const line = source.split('\n').findIndex(row => row.includes('export class ' + value));
      if (line < 0) throw new Error('Source has changed');
      return file + ':' + (line + 1);
    },
  });

  const find = async (ctx: AgentContext) => {
    const path = await ctx.callTool('locate', ctx.task.input);
    if (typeof path !== 'string') throw new Error('Expected a source reference');
    ctx.memory.task.set('source', path);
    ctx.send('guide', ctx.task.input + ' located');
    return path;
  };
  const agents = new AgentRegistry()
    .register({ id: 'scout', description: 'Locate the agent entry point.', tools: ['locate'], run: find })
    .register({ id: 'reviewer', description: 'Locate the tool boundary.', tools: ['locate'], run: find })
    .register({
      id: 'editor', description: 'Combine verified source locations into a reading guide.',
      async run(ctx) {
        if (ctx.messages.length !== 2) throw new Error('Missing handoff');
        const answer = [
          '1. ' + ctx.dependencies.engine + ' — Check how the agent receives its tools.',
          '2. ' + ctx.dependencies.tools + ' — Follow validation before the handler runs.',
        ].join('\n');
        ctx.memory.session.set('guide', answer);
        if (!useModel) return answer;
        const summarize = createOpenAIModel();
        const note = await summarize('Explain this reading order in one sentence.\n' + answer, ctx.signal);
        return answer + '\nModel commentary (unverified): ' + note;
      },
    });
  const tasks: Task[] = [
    { id: 'engine', agent: 'scout', input: 'AgentEngine' },
    { id: 'tools', agent: 'reviewer', input: 'ToolRegistry' },
    { id: 'guide', agent: 'editor', input: 'Where is a tool call checked?',
      dependsOn: ['engine', 'tools'], approval: true },
  ];
  return { orchestrator: new Orchestrator(new AgentEngine(agents, tools), { concurrency, timeoutMs: 20000 }), tasks };
}

const usage = 'Usage: node examples/demo.ts [--approve | --reject | --review [--model]] [--trace | --export]';

async function main(args: string[]) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    console.log([
      usage, '',
      'With no decision flag, inspect both references and exit at the approval step.',
      '--review   Ask before assembling the guide. Only y approves. Closed input rejects.',
      '--approve  Assemble the local guide without a prompt.',
      '--reject   Decline the guide and exit with status 1.',
      '--trace    Print each event as one JSON line alongside the summary.',
      '--export   Write one portable trace to stdout for the reviewer. Offline only.',
      '--model    With --review only, ask before sending the guide to OpenAI. Charges may apply.',
    ].join('\n'));
    return;
  }
  const online = args.includes('--model');
  const exporting = args.includes('--export');
  if (args.some(arg => !['--model', '--review', '--approve', '--reject', '--trace', '--export'].includes(arg))
      || (exporting && (online || args.includes('--trace')))
      || new Set(args).size !== args.length
      || args.filter(arg => ['--review', '--approve', '--reject'].includes(arg)).length > 1
      || (online && !args.includes('--review'))) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  const { orchestrator, tasks } = createWalkthrough(online);
  let run = await orchestrator.run(tasks);
  if (!exporting) console.log('Source checks:', run.status, run.outputs);
  else if (args.includes('--review')) console.error('Source checks:', run.status, run.outputs);
  if (run.status === 'waiting') {
    let approved = args.includes('--approve');
    if (args.includes('--review')) {
      const terminal = createInterface({ input: stdin, output: stderr, terminal: Boolean(stdin.isTTY && stderr.isTTY) });
      try {
        const prompt = online
          ? 'Send the two references and reading hints to OpenAI? This can incur charges. [y/N]'
          : 'Assemble the guide locally? [y/N]';
        // Piped input and EOF do not echo a newline. Keep prompts off the trace stream.
        console.error(prompt);
        for await (const line of terminal) {
          approved = line.trim().toLowerCase() === 'y';
          break;
        }
      } finally { terminal.close(); }
    } else if (!approved && !args.includes('--reject')) {
      if (exporting) {
        console.log(JSON.stringify(exportTrace(tasks, run)));
        return;
      }
      if (args.includes('--trace')) for (const event of run.logs) console.log(JSON.stringify(event));
      console.log('Waiting for approval. Start a new run with node examples/demo.ts --review to decide.');
      return;
    }
    run = await orchestrator.resume(run.id, { guide: approved });
  }
  if (args.includes('--trace')) for (const event of run.logs) console.log(JSON.stringify(event));
  if (exporting) console.log(JSON.stringify(exportTrace(tasks, run)));
  else {
    console.log('Run', run.status, '· guide', run.tasks.guide?.status);
    if (run.outputs.guide) console.log(run.outputs.guide);
  }
  if (run.status === 'failed') {
    for (const [id, task] of Object.entries(run.tasks)) {
      if (task.status === 'failed') console.error('Task ' + id + ' failed (' + task.errorCode + ').');
    }
    if (online && run.tasks.guide?.status === 'failed') {
      console.error('Check your model settings or retry offline with node examples/demo.ts --review');
    }
    process.exitCode = 1;
  }
}

if (import.meta.main) main(process.argv.slice(2)).catch(() => {
  console.error('Walkthrough failed. Check configuration and run the tests.');
  process.exitCode = 1;
});
