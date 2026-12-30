# Run the source walkthrough

Use a recent Node.js 24 (24.12+) or 26. With nvm, run `nvm install` followed by `nvm use` at the repository root. No compilation is needed.

## Inspect a handoff

1. Run `node examples/demo.ts`. The scout and reviewer each locate a class. The editor waits. Exiting the process discards the in-memory checkpoint.
2. Run `node examples/demo.ts --review --trace`. Confirm the two source references before typing `y`. The editor uses the same waiting run in this session. Entering any other answer rejects the task.
3. For a noninteractive success run, use `node examples/demo.ts --approve`. For a refusal, use `node examples/demo.ts --reject`. The rejected branch exits with a nonzero status and produces no guide.
4. Compare the printed locations with the exported classes. The example scans only the two predefined files. Renaming either class without updating the lookup should cause a failure.

Install the locked development tools with `npm ci --ignore-scripts`, then run `npm run verify`. To isolate a test, use `node --test tests/workflow.test.mjs`. If Node reports unsupported syntax, check `node --version` and the repository's .nvmrc.

## Optional model commentary

The offline guide works on its own. For live commentary, configure `OPENAI_API_KEY` and `OPENAI_MODEL` in your local process environment with a secrets manager. Use a model you can access that supports the [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create/). No .env file is read. Do not put a key in source, a command argument, an issue or a trace.

Run `node examples/demo.ts --review --model`. Only an affirmative response permits the final agent to send the generated reading hints and file locations to OpenAI. Network access and API charges may apply. The model has no permission to execute a tool. The CLI marks commentary as unverified. The public automated suite uses injected responses and never needs a service account.

A missing setting, timeout or failed provider response should leave the final task failed. Inspect the task status and fixed error code. Keep raw service responses private. To retry locally, omit `--model` and run the deterministic workflow.
