import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { URL } from 'node:url';

const path = new URL('../src/app/api/analyze/route.js', import.meta.url);
let source = fs.readFileSync(path, 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export async function POST', 'async function POST')
  .replace('export async function GET', 'async function GET');
source += '\n;({ POST, GET })';
const jobs = new Map();
const queued = [];
const captures = [];
let releasePipeline;
let pipelineStarted;
const files = new Map();
const context = {
  globalThis: { vocabAnalysisJobs: jobs }, Date, URL, console, createHash, AbortController, setTimeout, clearTimeout,
  NextResponse: { json(data, { status = 200, headers } = {}) { return { data, status, headers, cookies: { set() {} } }; } },
  after(fn) { queued.push(fn); }, randomUUID: (() => { let n = 0; return () => `job-${++n}`; })(),
  cacheOwner: request => request.owner,
  saveSession() { captures.push("persist"); }, getUploadedFile: id => files.get(id), callJsonArray() {}, runPipeline: async (job, { persist }) => {
    if (job.id === delayedJobId) { pipelineStarted(); await new Promise(resolve => { releasePipeline = resolve; }); persist([{ word: 'stale' }]); job.words = [{ word: 'stale' }]; job.status = 'completed'; }
  },
  progress: () => ({}), pronunciation: () => null, normalizeTargetLang: value => value || 'en',
  DEFAULT_LANGUAGE: 'en', captureLesson: (...args) => captures.push(args),
};
const { POST, GET } = vm.runInNewContext(source, context);
const imageA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png';
const imageB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.png';
files.set(imageA, { mime: 'image/png', buffer: Buffer.from('a') });
files.set(imageB, { mime: 'image/png', buffer: Buffer.from('b') });
const post = (owner, body) => POST({ owner, json: async () => body });
const get = (owner, jobId) => GET({ owner, url: `https://test.invalid/api/analyze?jobId=${jobId}` });
const getActive = owner => GET({ owner, url: 'https://test.invalid/api/analyze?active=1' });
let delayedJobId;

const a = await post('A', { imageId: imageA });
const b = await post('B', { imageId: imageB });
assert.equal(a.status, 202);
assert.equal(b.status, 202);
assert.equal(queued.length, 2);
assert.equal((await post('A', { imageId: imageB })).status, 429);
assert.equal((await get('B', a.data.jobId)).status, 404);
assert.equal((await post('B', { retry: true, jobId: a.data.jobId })).status, 404);
const dedup = await post('A', { imageId: imageA });
assert.equal(dedup.status, 202);
assert.equal(dedup.data.jobId, a.data.jobId);
assert.equal(queued.length, 2);

const failed = { id: 'failed', owner: 'A', imageId: imageA, targetLang: 'en', status: 'failed', createdAt: Date.now(), entries: [], words: [], batches: [] };
jobs.set(failed.id, failed);
assert.equal((await post('A', { retry: true, jobId: failed.id })).status, 429);
assert.equal(queued.length, 2);
jobs.get(a.data.jobId).status = 'completed';
const retried = await post('A', { retry: true, jobId: failed.id });
assert.equal(retried.status, 202);
assert.equal(queued.length, 3);

// Equal bytes under another upload ID deduplicate; different bytes remain busy.
const imageC = 'cccccccc-cccc-cccc-cccc-cccccccccccc.png';
files.set(imageC, { mime: 'image/png', buffer: Buffer.from('a') });
const sameBytes = await post('C', { imageId: imageA });
const sameUploadBytes = await post('C', { imageId: imageC });
assert.equal(sameBytes.status, 202);
assert.equal(sameUploadBytes.data.jobId, sameBytes.data.jobId);
assert.equal((await post('C', { imageId: imageB })).data.code, 'ANALYSIS_BUSY');
assert.equal((await getActive('A')).data.jobId, retried.data.jobId);
assert.equal((await getActive('B')).data.jobId, b.data.jobId);

// Cancel isolates old worker; it cannot persist or capture after replacement starts.

let signalStarted;
const started = new Promise(resolve => { signalStarted = resolve; });
pipelineStarted = signalStarted;
const delayed = await post('D', { imageId: imageA });
delayedJobId = delayed.data.jobId;
const oldWorker = queued.at(-1)();
await started;
assert.equal((await post('Z', { cancel: true, jobId: delayedJobId })).status, 404);
assert.equal((await post('D', { cancel: true, jobId: delayedJobId })).data.status, 'cancelled');
const replacement = await post('D', { imageId: imageB });
assert.equal(replacement.status, 202);
releasePipeline();
await oldWorker;
assert.equal(jobs.get(delayedJobId).status, 'cancelled');
assert.deepEqual(captures, []);
assert.equal((await get('D', delayedJobId)).data.status, 'cancelled');
let expire;
context.setTimeout = (fn, ms) => {
  assert.equal(ms, 720000);
  expire = fn;
  return { refresh() {} };
};
const stuck = await post('E', { imageId: imageA });
const signal = jobs.get(stuck.data.jobId).controller.signal;
expire();
assert.equal(signal.aborted, true);
assert.equal((await getActive('E')).data.jobId, null);
assert.equal((await get('E', stuck.data.jobId)).data.code, 'JOB_TIMEOUT');
assert.equal((await post('E', { imageId: imageA })).status, 202);
assert.equal((await post('E', { retry: true, jobId: stuck.data.jobId })).status, 409);
console.log('analyze owner concurrency: passed');
