import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createOpenAIModel} from '../src/model.ts';

// The injected transport is the only I/O. Never read developer credentials in tests.
const env = {OPENAI_MODEL: 'mock-model', OPENAI_API_KEY: 'test-only-key'};
const input = 'mock prompt';
const safeFailure = error => {
  assert.doesNotMatch(String(error), /test-only-key|mock prompt|private mock data/);
  return true;
};

test('the optional model adapter submits the prompt to the injected transport and extracts text', async () => {
  const requests = [];
  const model = createOpenAIModel({env, fetch: async (url, init) => {
    requests.push({url, init});
    return Response.json({output: [{type: 'message', content: [{type: 'output_text', text: 'Mock answer'}]}]});
  }});
  assert.equal(await model(input), 'Mock answer');
  assert.equal(requests.length, 1);
  const {init} = requests[0];
  assert.equal(init.method, 'POST');
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + env.OPENAI_API_KEY);
  const body = JSON.parse(init.body);
  assert.equal(body.store, false);
  assert.equal(body.model, env.OPENAI_MODEL);
  assert.equal(body.input, input);
  assert.ok(!init.body.includes(env.OPENAI_API_KEY));
});

test('missing configuration fails locally before the transport is touched', async () => {
  let calls = 0;
  const fetch = async () => { calls++; throw new Error('unexpected transport call'); };
  for (const config of [{}, {OPENAI_MODEL: 'mock-model'}, {OPENAI_API_KEY: 'test-only-key'}]) {
    await assert.rejects(async () => createOpenAIModel({env: config, fetch})(input), safeFailure);
  }
  assert.equal(calls, 0);
});

test('model failures do not repeat prompts, authorization values or raw provider errors', async () => {
  for (const fetch of [
    async () => new Response('private mock data', {status: 503}),
    async () => new Response('private mock data'),
    async () => Response.json({output: []}),
    async () => Response.json({status: 'incomplete', output: [{type: 'message', content: [{type: 'output_text', text: 'Partial'}]}]}),
    async () => { throw new Error('test-only-key mock prompt private mock data'); }
  ]) {
    const model = createOpenAIModel({env, fetch});
    await assert.rejects(model(input), safeFailure);
  }
});

test('the model timeout bounds a transport that never replies', async () => {
  const model = createOpenAIModel({env, timeoutMs: 20, fetch: () => new Promise(() => {})});
  await assert.rejects(model(input), /timed out/i);
});

test('cancelling the caller aborts an outstanding mock request', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const model = createOpenAIModel({env, fetch: async (_, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { cancelled = true; reject(new Error('private mock data')); }, {once:true});
    controller.abort();
  })});
  await assert.rejects(model(input, controller.signal), safeFailure);
  assert.equal(cancelled, true);
});
