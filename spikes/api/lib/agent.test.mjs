import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { experiment } from './run.mjs';

test('the spike harness resolves environment references before building a request', async (t) => {
  const entry = 'PIXELLAB_API_KEY_AGENT_DEV';
  const secret = 'PIXELLAB_SECRET_DEV';
  const publicSecret = 'PIXELDOLL_SPIKE_PUBLIC_FIXTURE';
  const original = [entry, secret, publicSecret].map((name) => [name, process.env[name]]);
  t.after(() => {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  t.mock.method(fs, 'mkdirSync', () => {});
  t.mock.method(fs, 'appendFileSync', () => {});
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));

  process.env[secret] = 'synthetic-local-token';
  process.env[publicSecret] = 'synthetic-public-token';
  for (const [value, base, key] of [
    ['${PIXELLAB_SECRET_DEV}', 'http://localhost:8000/v2', 'synthetic-local-token'],
    ['${PIXELDOLL_SPIKE_PUBLIC_FIXTURE}', 'https://api.pixellab.ai/v2', 'synthetic-public-token'],
    ['synthetic-literal-token', 'https://api.pixellab.ai/v2', 'synthetic-literal-token'],
  ]) {
    process.env[entry] = value;
    await experiment('test-agent-reference').api.balance();
    const [url, options] = fetchMock.mock.calls.at(-1).arguments;
    assert.equal(url, base + '/balance');
    assert.equal(options.headers.authorization, 'Bearer ' + key);
    assert.equal(process.env[entry], value);
  }

  delete process.env[entry];
  assert.equal(experiment('test-agent-reference').api, null);
  process.env[entry] = '   ';
  assert.equal(experiment('test-agent-reference').api, null);
  delete process.env[publicSecret];
  process.env[entry] = '${PIXELDOLL_SPIKE_PUBLIC_FIXTURE}';
  assert.throws(() => experiment('test-agent-reference'), /missing or blank/);
  process.env[entry] = '${PIXELDOLL_SPIKE_PUBLIC_FIXTURE';
  assert.throws(() => experiment('test-agent-reference'), /must use/);
  assert.equal(fetchMock.mock.callCount(), 3);
});
