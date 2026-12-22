import assert from 'node:assert/strict';
import { runLesson } from '../src/lib/lessons/pipeline.js';
import { callJson } from '../src/lib/lessons/ai.js';

// 1. runLesson extract sends no fallbackModel / vendor instructions
for (const mode of ['grammar', 'writing']) {
  let seenOpts;
  const job = { id: `t-${mode}`, mode, images: ['data:image/png;base64,AA=='], result: {} };
  await runLesson(job, async (_content, opts) => {
    if (opts.stage === 'extract') {
      seenOpts = opts;
      throw new Error('stop-after-extract');
    }
    throw new Error('unexpected stage');
  });
  assert.equal(job.status, 'failed');
  assert.equal(job.source, undefined);
  assert.equal('fallbackModel' in seenOpts, false);
  assert.equal(JSON.stringify(seenOpts).match(/cx\/|ag\/|gpt|gemini|recitation/i), null);
}

// 2. Invalid extracted sources never poison job.source
const badSources = [
  null,
  [],
  {},
  { pages: [] },
  { pages: [null] },
  { pages: [[]] },
  { pages: ['text'] },
  { pages: [{ kind: 'grammar' }, []] }
];
for (const bad of badSources) {
  const job = { id: 't-bad', mode: 'grammar', images: ['data:image/png;base64,AA=='], result: {} };
  await runLesson(job, async () => bad);
  assert.equal(job.status, 'failed');
  assert.equal(job.error, 'Invalid extracted pages');
  assert.equal(job.source, undefined);
}

// 3. Valid extracted source assigns job.source
{
  const valid = { pages: [{ kind: 'grammar', topic: 'T', facts: ['f'], requirements: [], wordBank: [] }] };
  const job = { id: 't-ok', mode: 'grammar', images: ['data:image/png;base64,AA=='], result: {} };
  await runLesson(job, async (_content, opts) => {
    if (opts.stage === 'extract') return valid;
    throw new Error('stop-after-source');
  });
  assert.deepEqual(job.source, valid);
}

// 4. callJson uses default alias 'high-english', never retries on recitation, and labels missing JSON shape
const origFetch = globalThis.fetch;
const origModel = process.env.NINEROUTER_MODEL;
delete process.env.NINEROUTER_MODEL;
try {
  let calls = [];
  globalThis.fetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{ finish_reason: 'recitation', message: { content: 'blocked' } }]
      })
    };
  };
  await assert.rejects(
    () => callJson('hi', { requestId: 'r1', stage: 'extract', shape: 'object', fallbackModel: 'cx/gpt-6-luna[1m]' }),
    /AI missing JSON object; finish_reason=recitation; length=7/
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'high-english');

  calls = [];
  await assert.rejects(
    () => callJson('hi', { requestId: 'r2', stage: 'vocab', shape: 'array' }),
    /AI missing JSON array; finish_reason=recitation; length=7/
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'high-english');
} finally {
  globalThis.fetch = origFetch;
  if (origModel === undefined) delete process.env.NINEROUTER_MODEL;
  else process.env.NINEROUTER_MODEL = origModel;
}

console.log('lesson-provider-neutral ok');
