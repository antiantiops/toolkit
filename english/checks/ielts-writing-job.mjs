import * as imageCache from '../src/app/api/ielts-writing/cached-images.mjs';
import { aiImagePart, toAiImage } from '../src/app/api/ielts-writing/ai-images.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROUTE_PATH = resolve(__dirname, '../src/app/api/ielts-writing/route.js');
const ROUTE_SRC = readFileSync(ROUTE_PATH, 'utf8');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadRoute(deps) {
  // ponytail: strip static ESM imports/exports to inject unit doubles without a bundler or test runner; switch to module hooks if route splits into helper files.
  const body = ROUTE_SRC
    .replace(/^import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|async\s+function|function)\b)/gm, '');
  const factory = new Function(
    'randomUUID',
    'NextResponse',
    'after',
    'readIeltsUpload',
    'cacheOwner',
    'loadSession',
    'saveSession',
    'callJson',
    'normalizeTargetLang',
    'languageInstruction',
    'IELTS_GUIDE_TTL_MS',
    'cleanupCachedImageSnapshot',
    'commitCleanupCachedImages',
    'extractCachedSnapshotId',
    'isGuideExpired',
    'isValidImageKind',
    'readCachedIeltsImage',
    'resolveCachedImageEntry',
    'stripInternalGuideFields',
    'writeCachedImageSnapshot',
    'aiImagePart',
    'toAiImage',
    `${body}\nreturn { GET, POST, dynamic };`
  );
  const NextResponse = {
    json: (data, init = {}) => Response.json(data, init),
  };
  return factory(
    deps.randomUUID ?? randomUUID,
    NextResponse,
    deps.after,
    deps.readIeltsUpload,
    deps.cacheOwner,
    deps.loadSession,
    deps.saveSession,
    deps.callJson,
    deps.normalizeTargetLang ?? (v => (v === 'vi' || v === 'en' ? v : null)),
    deps.languageInstruction ?? (() => ''),
    imageCache.IELTS_GUIDE_TTL_MS,
    async () => {},
    async () => {},
    imageCache.extractCachedSnapshotId,
    imageCache.isGuideExpired,
    imageCache.isValidImageKind,
    imageCache.readCachedIeltsImage,
    imageCache.resolveCachedImageEntry,
    imageCache.stripInternalGuideFields,
    async () => null,
    aiImagePart,
    toAiImage,
  );
}

function makeHarness({ uploads, callJsonImpl, uploadDelayMs = 0 }) {
  const afterQueue = [];
  const aiCalls = [];
  const sessions = new Map();
  const savedSessions = [];

  const route = loadRoute({
    after: fn => {
      afterQueue.push(fn);
    },
    readIeltsUpload: async (owner, id, kind) => {
      if (uploadDelayMs > 0) await new Promise(r => setTimeout(r, uploadDelayMs));
      if (!UUID_RE.test(id)) return null;
      return uploads.get(`${owner}:${kind}:${id}`) ?? null;
    },
    cacheOwner: req => req.headers.get('x-test-owner') || null,
    loadSession: (owner, targetLang) => sessions.get(`${owner}:${targetLang}`) ?? null,
    saveSession: (owner, patch) => {
      savedSessions.push({ owner, patch });
      const key = `${owner}:${patch.ieltsTargetLang || 'vi'}`;
      sessions.set(key, { ...(sessions.get(key) || {}), ...patch });
    },
    callJson: async (content, opts) => {
      aiCalls.push({ content, opts });
      return callJsonImpl(content, opts);
    },
  });

  const post = (owner, payload) =>
    route.POST(
      new Request('https://english.nimtechnology.com/api/ielts-writing', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://english.nimtechnology.com',
          'x-test-owner': owner,
        },
        body: JSON.stringify(payload),
      })
    );

  const get = (owner, query) =>
    route.GET(
      new Request(`https://english.nimtechnology.com/api/ielts-writing?${query}`, {
        method: 'GET',
        headers: { 'x-test-owner': owner },
      })
    );

  return { route, post, get, afterQueue, aiCalls, sessions, savedSessions };
}

const TASK2_GUIDE = {
  readable: true,
  clarityNote: '',
  taskType: 'Task 2',
  promptText: 'Some people think governments should invest more in public transport than roads. Discuss both views and give your opinion.',
  promptTranslationVi: 'Một số người cho rằng chính phủ nên đầu tư nhiều hơn vào giao thông công cộng thay vì đường bộ. Thảo luận cả hai quan điểm và nêu ý kiến của bạn.',
  paraphrases: [
    { source: 'invest more in public transport', en: 'allocate greater funding to public transit', ipa: '/ˈæləˌkeɪt ˈɡreɪtər ˈfʌndɪŋ tu ˈpʌblɪk ˈtrænzɪt/', meaningVi: 'phân bổ thêm kinh phí cho giao thông công cộng', exampleEn: 'Cities may allocate greater funding to public transit.' },
    { source: 'think governments', en: 'think governments', meaningVi: 'duplicate phrase', exampleEn: 'duplicate phrase example' },
    { source: 'government', en: 'public authority', meaningVi: 'chính quyền', exampleEn: 'A public authority can fund transit.' },
    { source: 'Discuss both views', en: 'Examine both perspectives', meaningVi: 'Xem xét cả hai quan điểm', exampleEn: 'Writers should examine both perspectives.' },
    { source: 'Discuss both views', en: 'Consider both arguments', meaningVi: 'Cân nhắc cả hai lập luận', exampleEn: 'Writers should consider both arguments.' },
    { source: 'give your opinion', en: 'state your view', meaningVi: '', exampleEn: 'Please state your view.' },
    { source: 'rural railways', en: 'rail links in rural areas', meaningVi: 'đường sắt nông thôn', exampleEn: 'Rail links in rural areas can reduce car use.' },
  ],
  requirements: [
    'Task 2 essay requiring at least 250 words.',
    'Discuss both views and present a clear opinion.',
  ],
  strategy: [
    {
      step: 'Introduction',
      goal: 'Paraphrase the prompt and state your stance clearly.',
      tips: ['Contrast urban rail investment with highway expansion.'],
    },
  ],
  sentenceStarters: [
    {
      purpose: 'Thesis',
      en: 'While road upgrades ease short-term congestion, I believe public transit delivers greater long-term value.',
      note: 'Use to present a balanced stance.',
    },
  ],
  checklist: ['Check word count >= 250 words.'],
};

const fakePng = Buffer.from('89504e470d0a1a0a', 'hex');

// 1. Missing second image blocks AI and background scheduling.
{
  const owner = 'owner-a';
  const taskId = randomUUID();
  const missingVocabId = randomUUID();
  assert.match(taskId, UUID_RE);
  assert.match(missingVocabId, UUID_RE);

  const uploads = new Map([[`${owner}:task:${taskId}`, { mime: 'image/png', buf: fakePng }]]);
  const h = makeHarness({ uploads, callJsonImpl: async () => TASK2_GUIDE });

  const res = await h.post(owner, {
    targetLang: 'vi',
    imageId: taskId,
    vocabularyImageId: missingVocabId,
  });
  const body = await res.json();
  assert.equal(res.status, 400);
  assert.match(body.error, /từ vựng/i);
  assert.equal(h.afterQueue.length, 0);
  assert.equal(h.aiCalls.length, 0);
  assert.equal(h.savedSessions.length, 0);
}

// 2. ACK before callback, concurrent dedup, foreign owner blocked from polling, complete readable Task 2 guide.
{
  const owner = 'owner-a';
  const foreignOwner = 'owner-b';
  const taskId = randomUUID();
  const vocabId = randomUUID();
  const uploads = new Map([
    [`${owner}:task:${taskId}`, { mime: 'image/png', buf: fakePng }],
    [`${owner}:vocabulary:${vocabId}`, { mime: 'image/png', buf: fakePng }],
  ]);

  const h = makeHarness({
    uploads,
    uploadDelayMs: 15,
    callJsonImpl: async () => TASK2_GUIDE,
  });

  const payload = {
    targetLang: 'vi',
    imageId: taskId,
    vocabularyImageId: vocabId,
    band: 6.5,
    story: 'Daily commute by metro',
  };

  const [res1, res2] = await Promise.all([h.post(owner, payload), h.post(owner, payload)]);
  const [ack1, ack2] = await Promise.all([res1.json(), res2.json()]);

  assert.equal(res1.status, 202);
  assert.equal(res2.status, 202);
  assert.equal(ack1.status, 'running');
  assert.equal(ack2.status, 'running');
  assert.match(ack1.jobId, UUID_RE);
  assert.equal(ack1.jobId, ack2.jobId, 'concurrent identical requests must dedup to one jobId');

  // ACK returned before background callback executes AI.
  assert.equal(h.afterQueue.length, 1);
  assert.equal(h.aiCalls.length, 0);

  // Owner polls running state before callback finishes.
  const pollRunning = await h.get(owner, `jobId=${encodeURIComponent(ack1.jobId)}`);
  assert.equal(pollRunning.status, 200);
  assert.deepEqual(await pollRunning.json(), { jobId: ack1.jobId, status: 'running' });

  // Foreign owner cannot poll running job.
  const foreignRunning = await h.get(foreignOwner, `jobId=${encodeURIComponent(ack1.jobId)}`);
  assert.equal(foreignRunning.status, 404);

  // Run deferred after() job.
  await h.afterQueue[0]();
  assert.equal(h.aiCalls.length, 1);
  assert.equal(
    h.aiCalls[0].content.filter(part => part.type === 'image_url').length,
    2,
    'AI call should include both task and vocabulary images'
  );

  // Foreign owner still cannot poll completed job.
  const foreignDone = await h.get(foreignOwner, `jobId=${encodeURIComponent(ack1.jobId)}`);
  assert.equal(foreignDone.status, 404);

  // Owner receives complete readable Task 2 guide.
  const pollDone = await h.get(owner, `jobId=${encodeURIComponent(ack1.jobId)}`);
  assert.equal(pollDone.status, 200);
  const doneBody = await pollDone.json();
  assert.equal(doneBody.jobId, ack1.jobId);
  assert.equal(doneBody.status, 'complete');
  assert.equal(doneBody.guide.readable, true);
  assert.equal(doneBody.guide.taskType, 'Task 2');
  assert.equal(doneBody.guide.promptText, TASK2_GUIDE.promptText);
  assert.equal(doneBody.guide.promptTranslationVi, TASK2_GUIDE.promptTranslationVi);
  assert.deepEqual(doneBody.guide.paraphrases, [TASK2_GUIDE.paraphrases[0], TASK2_GUIDE.paraphrases[3]]);
  assert.equal(doneBody.guide.paraphrases[0].ipa, TASK2_GUIDE.paraphrases[0].ipa);
  assert.equal('ipa' in doneBody.guide.paraphrases[1], false);
  assert.equal(doneBody.guide.band, 6.5);
  assert.match(doneBody.guide.personalizationId, UUID_RE);
  assert.equal('personalization' in doneBody.guide, false);

  // Saved session returns readable guide without private personalization field.
  assert.equal(h.savedSessions.length, 1);
  const cachedRes = await h.get(owner, 'targetLang=vi');
  assert.equal(cachedRes.status, 200);
  const cachedBody = await cachedRes.json();
  assert.equal(cachedBody.guide.readable, true);
  assert.equal(cachedBody.guide.taskType, 'Task 2');
  assert.equal(cachedBody.guide.promptText, TASK2_GUIDE.promptText);
  assert.equal(cachedBody.guide.promptTranslationVi, TASK2_GUIDE.promptTranslationVi);
  assert.deepEqual(cachedBody.guide.paraphrases, doneBody.guide.paraphrases);
  assert.equal('personalization' in cachedBody.guide, false);
}

// 3. Unreadable / uncertain AI response fails job and is never returned as complete or cached guide.
{
  const owner = 'owner-c';
  const taskId = randomUUID();
  const uploads = new Map([[`${owner}:task:${taskId}`, { mime: 'image/png', buf: fakePng }]]);

  const h = makeHarness({
    uploads,
    callJsonImpl: async () => ({
      readable: false,
      clarityNote: 'Ảnh quá mờ, không đọc được đề bài.',
      taskType: 'uncertain',
      promptText: '',
      requirements: [],
      strategy: [],
      sentenceStarters: [],
      checklist: [],
    }),
  });

  const res = await h.post(owner, { targetLang: 'vi', imageId: taskId });
  assert.equal(res.status, 202);
  const { jobId } = await res.json();
  assert.equal(h.afterQueue.length, 1);
  assert.equal(h.aiCalls.length, 0);

  await h.afterQueue[0]();

  const pollFailed = await h.get(owner, `jobId=${encodeURIComponent(jobId)}`);
  assert.equal(pollFailed.status, 200);
  const failedBody = await pollFailed.json();
  assert.equal(failedBody.status, 'failed');
  assert.equal(failedBody.error, 'Ảnh quá mờ, không đọc được đề bài.');
  assert.equal('guide' in failedBody, false);
  assert.equal(h.savedSessions.length, 0);

  // Even if session store somehow held an unreadable/uncertain guide, GET suppresses it.
  h.sessions.set(`${owner}:vi`, {
    ieltsGuide: { readable: false, taskType: 'uncertain', promptText: 'blurry' },
  });
  const cachedRes = await h.get(owner, 'targetLang=vi');
  assert.equal(cachedRes.status, 200);
  assert.deepEqual(await cachedRes.json(), { guide: null });
}

console.log('ielts-writing-job: ok (3/3 scenarios passed)');
