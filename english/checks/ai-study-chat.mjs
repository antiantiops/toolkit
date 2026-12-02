import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../src/app/api/ai-study/route.js', import.meta.url), 'utf8');
const extract = (startMark, endMark, vars = {}) => {
  const start = src.indexOf(startMark), end = src.indexOf(endMark, start);
  assert(start >= 0 && end > start, `missing source section ${startMark}`);
  const body = src.slice(start, end);
  const names = Object.keys(vars);
  return new Function(...names, `${body}; return ${startMark.split('(')[0].replace('function ', '')};`)(...names.map((k) => vars[k]));
};
const unsafe = /<[^>]*>|\b(?:javascript:|https?:|data:)/i;
const normalizeReading = extract('function normalizeReading(', '\nfunction buildPrompt(', { isUnsafeBlockText: (s) => unsafe.test(s), MAX_TITLE_CHARS: 200 });
const normalizeResult = extract('function normalizeResult(', '\nasync function handleStageUpload(', {
  mode: 'chat', normalizeReading, cleanStr: (v, n) => typeof v === 'string' ? v.replace(/\0/g, '').trim().slice(0, n) : '', MAX_TITLE_CHARS: 200, MAX_GUIDE_CHARS: 6000, MAX_NOTE_CHARS: 500,
  normalizeBlocks: () => [], normalizeMatching: () => null,
});
const section = (sentences, answer) => ({ sentences, wordLimit: 1, items: [{ prompt: '____ flows downstream', answer, evidence: 0, typeHint: 'noun', why: 'Evidence.' }], glosses: [] });
const reading = { source: section(['Water flows downstream.', 'It reaches sea.'], 'Water'), transfer: section(['Birds cross the sky.', 'They land safely.'], 'Birds') };
const fake = { status: 'ok', title: 'Fake title', reading };
const clarify = normalizeResult({ status: 'clarification', note: 'Name the exercise.', reading: fake.reading }, 'chat');
assert.equal(clarify.status, 'clarification'); assert.equal('reading' in clarify, false);
assert.equal(normalizeResult({ status: 'ok', title: 'Read', reading }, 'chat').reading.source.items[0].answer, 'Water');
assert.equal(normalizeResult({ status: 'ok', guide: 'Study guide.', reading: {} }, 'chat').guide, 'Study guide.');
assert.equal(normalizeResult({ status: 'ok', guide: 'Only words.' }, 'chat').guide, 'Only words.');

// Exercise actual handler with isolated dependency stubs; no filesystem or upstream calls.
const readHandler = src.slice(src.indexOf('async function handleInference('), src.indexOf('\nexport async function GET(', src.indexOf('async function handleInference(')));
let reads = [], inferenceCalls = 0;
const handleInference = new Function('readBoundedBody', 'reply', 'readStagedImage', 'runInference', 'MAX_JSON_BYTES', 'UUID_RE', 'MAX_REQUEST_CHARS', 'MAX_CONTEXT_CHARS', 'SYNC_TIMEOUT_MS', readHandler + '; return handleInference;')(
  async (request) => ({ ok: true, buffer: Buffer.from(JSON.stringify(request.body)) }),
  (body, status = 200) => ({ body, status }),
  async (userId, imageId) => { reads.push([userId, imageId]); return imageId === '00000000-0000-0000-0000-000000000002' ? null : { id: imageId }; },
  async (args) => { inferenceCalls++; return { ok: true, result: { status: 'ok', guide: args.userRequest, images: args.staged.map((x) => x.id) } }; },
  8192, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 1000, 1200, 60000
);
const req = (body) => ({ headers: new Headers({ 'content-type': 'application/json' }), body });
const owner = { id: 'owner-a' }, ids = ['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003'];
const text = await handleInference(req({ mode: 'chat', request: 'Explain this' }), owner);
assert.equal(text.status, 200); assert.equal(text.body.result.guide, 'Explain this');
reads = [];
const two = await handleInference(req({ mode: 'chat', request: 'Explain these', imageIds: ids }), owner);
assert.equal(two.status, 200); assert.deepEqual(two.body.result.images, ids); assert.deepEqual(reads, ids.map((id) => ['owner-a', id]));
const beforeMissing = inferenceCalls; reads = [];
const missing = await handleInference(req({ mode: 'chat', request: 'Explain', imageIds: ['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'] }), owner);
assert.equal(missing.status, 404); assert.equal(inferenceCalls, beforeMissing); assert.equal(reads.length, 2);
const beforeInvalid = inferenceCalls;
const invalid = await handleInference(req({ mode: 'chat', request: '', imageIds: [] }), owner);
assert.equal(invalid.status, 400); assert.equal(inferenceCalls, beforeInvalid);
console.log('ai-study chat contract checks passed');
