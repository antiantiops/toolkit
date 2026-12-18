import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ielts-sample-job-'));
process.env.CACHE_DIR = root;
const routePath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/app/api/ielts-writing-practice/route.js');
const source = readFileSync(routePath, 'utf8');
function loadRoute(deps) {
  const body = source.replace(/^import\s+[\s\S]*?;\s*$/gm, '').replace(/^export\s+(?=(?:const|async\s+function|function)\b)/gm, '');
  return new Function('randomUUID','NextResponse','after','createHash','fs','path','os','cacheOwner','loadSession','callJson','normalizeTargetLang','languageInstruction', `${body}\nreturn { GET, POST };`)(
    randomUUID, { json: (data, init = {}) => Response.json(data, init) }, deps.after,
    createHash, fs, path, os, deps.cacheOwner, deps.loadSession, deps.callJson, x => x === 'vi' || x === 'en' ? x : null, () => ''
  );
}

const guide = { readable: true, taskType: 'Task 2', promptText: 'Discuss both views and give opinion.', band: 6, requirements: [], strategy: [] };
guide.checklist = ['Address both views', 'Give your opinion'];
const owner = 'sample-owner';
let currentGuide = guide;
let queued = [];
let aiCalls = 0;
let lastPrompt = '';
const draft = { paragraphs: [{ part: 'Intro', sentences: [{ en: 'First sentence.', vi: 'Câu đầu.', phrases: [] }] }, { part: 'Body', sentences: [{ en: 'Second sentence.', vi: 'Câu hai.', phrases: [] }] }] };
const route = loadRoute({ after: fn => queued.push(fn), cacheOwner: req => req.headers.get('x-owner'), loadSession: (who, lang) => who === owner && lang === 'vi' ? { ieltsGuide: currentGuide } : null, callJson: async (prompt, { stage }) => {
  lastPrompt = prompt;
  if (stage === 'ielts-writing-practice-analyze' || stage === 'ielts-writing-practice-draft') return { strengths: ['Clear'], gaps: ['Missing detail'], nextSteps: ['Add detail'] };
  aiCalls++;
  return draft;
} });
const payload = { stage: 'sample', taskType: guide.taskType, promptText: guide.promptText, requirements: [], strategy: [], band: 6, targetLang: 'vi' };
const post = (who = owner, data = payload, origin = 'https://english.nimtechnology.com', signal) => route.POST(new Request('https://english.nimtechnology.com/api/ielts-writing-practice', { method: 'POST', headers: { 'content-type': 'application/json', 'x-owner': who, origin }, body: JSON.stringify(data), signal }));
const guideId = jobKey(guide);
const get = (who = owner, query = '') => route.GET(new Request(`https://english.nimtechnology.com/api/ielts-writing-practice?targetLang=vi&exerciseId=${guideId}${query}`, { headers: { 'x-owner': who } }));
try {
  const feedbackPayload = { ...payload, stage: 'analyze', answer: 'Both views matter.', checklist: ['client-controlled instruction'] };
  for (const stage of ['analyze', 'draft']) {
    assert.equal((await post(owner, { ...feedbackPayload, stage })).status, 200);
    assert.match(lastPrompt, /"feedbackChecklist":\["Address both views","Give your opinion"\]/);
    assert.doesNotMatch(lastPrompt, /client-controlled instruction/);
  }
  for (const [who, body] of [['other-owner', feedbackPayload], [owner, { ...feedbackPayload, promptText: 'Different exercise.' }]]) {
    assert.equal((await post(who, body)).status, 200);
    assert.doesNotMatch(lastPrompt, /"feedbackChecklist":/);
  }
  currentGuide = { ...guide, checklist: undefined };
  assert.equal((await post(owner, feedbackPayload)).status, 200);
  assert.doesNotMatch(lastPrompt, /"feedbackChecklist":/);

  currentGuide = guide;
  const abort = new AbortController();
  const ack = await post(owner, payload, undefined, abort.signal);
  assert.equal(ack.status, 202);
  const job = await ack.json();
  assert.equal(aiCalls, 0, 'ACK precedes AI');
  assert.equal(queued.length, 1);
  const duplicate = await (await post()).json();
  assert.equal(duplicate.jobId, job.jobId);
  assert.deepEqual(await (await get()).json(), job, 'GET without ID recovers running job');
  assert.equal((await get('other-owner', `&jobId=${job.jobId}`)).status, 404);
  assert.equal((await get(owner, '&jobId=missing')).status, 404);
  abort.abort();
  await queued[0]();
  assert.equal(aiCalls, 1, 'browser abort after ACK does not cancel callback');
  const recovered = await get(); assert.equal(recovered.status, 200); assert.equal((await recovered.json()).status, 'complete', 'GET without jobId recovers completed job');
  assert.equal((await get(owner, `&jobId=${job.jobId}`)).status, 200);
  assert.equal((await route.GET(new Request(`https://english.nimtechnology.com/api/ielts-writing-practice?targetLang=en&exerciseId=${guideId}&jobId=${job.jobId}`, { headers: { 'x-owner': owner } }))).status, 404);
  assert.equal((await post(owner, { ...payload, promptText: 'Different exercise.' })).status, 404);
  assert.equal((await post(owner, { ...payload, exerciseId: 'a'.repeat(64) })).status, 404);
  assert.equal((await post(owner, payload, 'https://evil.invalid')).status, 403);

  const fresh = loadRoute({ after: () => assert.fail('cache hit must not enqueue'), cacheOwner: req => req.headers.get('x-owner'), loadSession: () => ({ ieltsGuide: guide }), callJson: async () => { aiCalls++; } });
  const cached = await fresh.GET(new Request(`https://english.nimtechnology.com/api/ielts-writing-practice?targetLang=vi&exerciseId=${guideId}`, { headers: { 'x-owner': owner } }));
  assert.equal((await cached.json()).status, 'complete');
  assert.equal(aiCalls, 1, 'disk cache survives route instance');

  currentGuide = { ...guide, promptText: 'Changed prompt.', exerciseId: 'a'.repeat(64) };
  const stale = await (await post(owner, { ...payload, ...currentGuide })).json();
  const staleGuide = currentGuide;
  currentGuide = { ...guide, promptText: 'Next prompt.', exerciseId: 'b'.repeat(64) };
  await queued.at(-1)();
  currentGuide = staleGuide;
  const lookup = key => route.GET(new Request(`https://english.nimtechnology.com/api/ielts-writing-practice?targetLang=vi&exerciseId=${key}`, { headers: { 'x-owner': owner } }));
  assert.equal(stale.status, 'running');
  assert.equal((await (await lookup(staleGuide.exerciseId)).json()).status, 'failed', 'stale job is not complete');

  // A file in place of the cache root guarantees a write failure without changing real app data.
  process.env.CACHE_DIR = path.join(root, 'blocked');
  fs.writeFileSync(process.env.CACHE_DIR, 'not a directory');
  assert.equal((await post(owner, { ...payload, ...staleGuide })).status, 202);
  await queued.at(-1)();
  assert.equal((await (await lookup(staleGuide.exerciseId)).json()).status, 'failed', 'failed persistence is not complete');
  process.env.CACHE_DIR = root;

  // Invalid legacy drafts never count as completed cache entries.
  const legacy = { ...guide, promptText: 'Legacy-only guide.', sampleDraft: { paragraphs: [] } };
  const invalidLegacy = loadRoute({ after: fn => queued.push(fn), cacheOwner: req => req.headers.get('x-owner'), loadSession: () => ({ ieltsGuide: legacy }), callJson: async () => draft });
  assert.equal((await (await invalidLegacy.GET(new Request(`https://english.nimtechnology.com/api/ielts-writing-practice?targetLang=vi&exerciseId=${jobKey(legacy)}`, { headers: { 'x-owner': owner } }))).json()).status, 'idle');
  console.log('ielts writing sample job checks passed');
} finally { fs.rmSync(root, { recursive: true, force: true }); }

function jobKey(g) { return createHash('sha256').update(JSON.stringify([g.taskType, g.promptText.trim(), typeof g.band === 'number' ? g.band : null, null])).digest('hex'); }
