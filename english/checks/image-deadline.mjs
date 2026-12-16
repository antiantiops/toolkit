import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { callJson } from '../src/lib/lessons/ai.js';

const originalUrl = process.env.NINEROUTER_URL;
const originalKey = process.env.NINEROUTER_KEY;
const originalTimeout = AbortSignal.timeout;
const servers = new Set();

after(async () => {
  for (const server of servers) await new Promise((resolve) => server.close(resolve));
  if (originalUrl === undefined) delete process.env.NINEROUTER_URL;
  else process.env.NINEROUTER_URL = originalUrl;
  if (originalKey === undefined) delete process.env.NINEROUTER_KEY;
  else process.env.NINEROUTER_KEY = originalKey;
  AbortSignal.timeout = originalTimeout;
});

async function withServer(handler, run) {
  const server = createServer(handler);
  servers.add(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.NINEROUTER_URL = `http://127.0.0.1:${server.address().port}`;
  delete process.env.NINEROUTER_KEY;
  try {
    await run();
  } finally {
    await new Promise((resolve) => server.close(resolve));
    servers.delete(server);
  }
}

function okResponse(_request, response) {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
}

function spyTimeout() {
  const calls = [];
  AbortSignal.timeout = (milliseconds) => {
    calls.push(milliseconds);
    return originalTimeout.call(AbortSignal, milliseconds);
  };
  return calls;
}

const imageContent = [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }];

test('uses ten-minute deadline for image content', async () => {
  await withServer(okResponse, async () => {
    const calls = spyTimeout();
    await callJson(imageContent, { shape: 'object' });
    assert.deepEqual(calls, [600000]);
  });
});

test('uses two-minute deadline for text content', async () => {
  await withServer(okResponse, async () => {
    const calls = spyTimeout();
    await callJson('Summarize this lesson.', { shape: 'object' });
    assert.deepEqual(calls, [120000]);
  });
});

test('honors explicit timeout override', async () => {
  await withServer(okResponse, async () => {
    const calls = spyTimeout();
    await callJson(imageContent, { shape: 'object', timeoutMs: 15000 });
    assert.deepEqual(calls, [15000]);
  });
});

test('aborts stalled image response after headers', async () => {
  await withServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.flushHeaders();
  }, async () => {
    AbortSignal.timeout = ms => originalTimeout(ms === 600000 ? 150 : ms);
    await assert.rejects(callJson(imageContent, { shape: "object" }), /TimeoutError|aborted/i);
  });
});
