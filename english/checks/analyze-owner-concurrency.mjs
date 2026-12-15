import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';

const path = new URL('../src/app/api/analyze/route.js', import.meta.url);
let source = fs.readFileSync(path, 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export async function POST', 'async function POST')
  .replace('export async function GET', 'async function GET');
source += '\n;({ POST, GET })';
const jobs = new Map();
const queued = [];
const files = new Map();
const context = {
  globalThis: { vocabAnalysisJobs: jobs }, Date, URL, console,
  NextResponse: { json(data, { status = 200, headers } = {}) { return { data, status, headers, cookies: { set() {} } }; } },
  after(fn) { queued.push(fn); }, randomUUID: (() => { let n = 0; return () => `job-${++n}`; })(),
  cacheOwner: request => request.owner,
  saveSession() {}, getUploadedFile: id => files.get(id), callJsonArray() {}, runPipeline() {},
  progress: () => ({}), pronunciation: () => null, normalizeTargetLang: value => value || 'en',
  DEFAULT_LANGUAGE: 'en', captureLesson() {},
};
const { POST, GET } = vm.runInNewContext(source, context);
const imageA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png';
const imageB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.png';
files.set(imageA, { mime: 'image/png', buffer: Buffer.from('a') });
files.set(imageB, { mime: 'image/png', buffer: Buffer.from('b') });
const post = (owner, body) => POST({ owner, json: async () => body });
const get = (owner, jobId) => GET({ owner, url: `https://test.invalid/api/analyze?jobId=${jobId}` });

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
console.log('analyze owner concurrency: passed');
