import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdtempSync, rmSync, statSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as cachedImagesMod from '../src/app/api/ielts-writing/cached-images.mjs';
import { aiImagePart, toAiImage } from '../src/app/api/ielts-writing/ai-images.mjs';
import sharp from 'sharp';
import { normalizeTargetLang } from '../src/lib/lookup/languages.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROUTE_SRC = fs.readFileSync(path.resolve(__dirname, '../src/app/api/ielts-writing/route.js'), 'utf8');

const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('EXACT-JPEG-PAYLOAD-001')]);
const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('EXACT-PNG-PAYLOAD-002')]);
const WEBP_BYTES = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#478aca' } }).webp().toBuffer();

const ownerHash = (label) => `account_${createHash('sha256').update(label).digest('hex')}`;
const OWNER_A = ownerHash('user-a');
const OWNER_B = ownerHash('user-b');

function makeGuideResponse(promptText = 'Describe the chart below.') {
  return {
    readable: true,
    clarityNote: '',
    taskType: 'Academic Task 1',
    promptText,
    requirements: ['Summarize main features'],
    strategy: ['Write overview first'],
    sentenceStarters: ['Overall, the chart illustrates...'],
    checklist: ['At least 150 words'],
  };
}

function makeSessionStore() {
  // Mirrors storage.js per-(owner,locale) ieltsGuide + global savedAt bump on unrelated writes.
  const store = new Map();
  const ensure = (owner) => {
    if (!store.has(owner)) store.set(owner, { savedAt: Date.now(), _locales: {} });
    return store.get(owner);
  };
  return {
    raw: store,
    saveSession(owner, patch) {
      const rec = ensure(owner);
      rec.savedAt = Date.now();
      if ('ieltsGuide' in patch || 'ieltsTargetLang' in patch) {
        const lang = normalizeTargetLang(patch.ieltsTargetLang ?? 'vi');
        if (!lang) return;
        rec._locales[lang] = { ...(rec._locales[lang] || {}), ieltsGuide: patch.ieltsGuide, ieltsTargetLang: lang };
      } else {
        rec.unrelated = { ...(rec.unrelated || {}), ...patch };
      }
    },
    loadSession(owner, targetLang) {
      const rec = store.get(owner);
      if (!rec) return null;
      const lang = normalizeTargetLang(targetLang);
      if (!lang) return null;
      const snap = rec._locales[lang];
      return snap ? { ...snap } : {};
    },
  };
}

function loadRoute(deps) {
  const body = ROUTE_SRC
    .replace(/^import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|async\s+function|function)\b)/gm, '');
  const factory = new Function(
    'randomUUID',
    'NextResponse',
    'after',
    'readIeltsUpload',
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
    'cacheOwner',
    'loadSession',
    'saveSession',
    'callJson',
    'normalizeTargetLang',
    'languageInstruction',
    'aiImagePart',
    'toAiImage',
    `${body}\nreturn { GET, POST, dynamic };`
  );

  class FakeNextResponse extends Response {
    static json(data, init = {}) {
      return Response.json(data, init);
    }
  }

  const cm = { ...cachedImagesMod, ...(deps.cachedImages || {}) };
  return factory(
    deps.randomUUID ?? randomUUID,
    FakeNextResponse,
    deps.after,
    deps.readIeltsUpload,
    cm.IELTS_GUIDE_TTL_MS,
    cm.cleanupCachedImageSnapshot,
    cm.commitCleanupCachedImages,
    cm.extractCachedSnapshotId,
    cm.isGuideExpired,
    cm.isValidImageKind,
    cm.readCachedIeltsImage,
    cm.resolveCachedImageEntry,
    cm.stripInternalGuideFields,
    cm.writeCachedImageSnapshot,
    deps.cacheOwner,
    deps.loadSession,
    deps.saveSession,
    deps.callJson,
    deps.normalizeTargetLang ?? normalizeTargetLang,
    deps.languageInstruction ?? (() => ''),
    aiImagePart,
    toAiImage
  );
}

function makePost(body, owner) {
  return new Request('https://english.nimtechnology.com/api/ielts-writing', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://english.nimtechnology.com',
      'x-test-owner': owner || '',
    },
    body: JSON.stringify(body),
  });
}

function makeGet(query, owner) {
  return new Request(`https://english.nimtechnology.com/api/ielts-writing?${query}`, {
    method: 'GET',
    headers: { 'x-test-owner': owner || '' },
  });
}

describe('ielts-writing cached images', () => {
  let tmpDir;
  let origCacheDir;

  beforeEach(() => {
    origCacheDir = process.env.CACHE_DIR;
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ielts-cache-test-'));
    process.env.CACHE_DIR = tmpDir;
  });

  afterEach(() => {
    if (origCacheDir === undefined) delete process.env.CACHE_DIR;
    else process.env.CACHE_DIR = origCacheDir;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('caches exact task + optional vocab bytes/MIME, strips internal fields, sets headers/perms, and allows safe reuse', async () => {
    const sess = makeSessionStore();
    const staged = new Map();
    const taskUploadId = randomUUID();
    const vocabUploadId = randomUUID();
    staged.set(`${OWNER_A}:task:${taskUploadId}`, { buf: JPEG_BYTES, mime: 'image/jpeg' });
    staged.set(`${OWNER_A}:vocabulary:${vocabUploadId}`, { buf: PNG_BYTES, mime: 'image/png' });

    const bgTasks = [];
    const callInputs = [];
    let readCachedCalls = 0;

    const route = loadRoute({
      after: (fn) => bgTasks.push(fn()),
      readIeltsUpload: async (owner, id, kind) => staged.get(`${owner}:${kind}:${id}`) || null,
      cacheOwner: (req) => req.headers.get('x-test-owner') || null,
      loadSession: sess.loadSession,
      saveSession: sess.saveSession,
      callJson: async (content) => {
        callInputs.push(content);
        return makeGuideResponse('Prompt A');
      },
      cachedImages: {
        readCachedIeltsImage: async (...args) => {
          readCachedCalls++;
          return cachedImagesMod.readCachedIeltsImage(...args);
        },
      },
    });

    const postRes = await route.POST(makePost({
      targetLang: 'vi',
      imageId: taskUploadId,
      vocabularyImageId: vocabUploadId,
      story: 'private story',
    }, OWNER_A));
    assert.equal(postRes.status, 202);
    const { jobId } = await postRes.json();
    await Promise.all(bgTasks);

    // Job response strips internal fields + personalization
    const jobRes = await route.GET(makeGet(`jobId=${jobId}`, OWNER_A));
    assert.equal(jobRes.status, 200);
    const jobJson = await jobRes.json();
    assert.equal(jobJson.status, 'complete');
    assert.equal(jobJson.guide._cachedImages, undefined);
    assert.equal(jobJson.guide._expiresAt, undefined);
    assert.equal(jobJson.guide.personalization, undefined);

    // Text GET does NOT read cached image files and strips internal fields
    readCachedCalls = 0;
    const textRes = await route.GET(makeGet('targetLang=vi', OWNER_A));
    assert.equal(textRes.status, 200);
    const textJson = await textRes.json();
    assert.equal(textJson.guide.promptText, 'Prompt A');
    assert.equal(textJson.guide._cachedImages, undefined);
    assert.equal(textJson.guide._expiresAt, undefined);
    assert.equal(textJson.guide.personalization, undefined);
    assert.equal(readCachedCalls, 0);

    // Task image GET returns exact bytes, MIME, security headers, X-Ielts-Image-Id, reads only 1 file
    const taskRes = await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A));
    assert.equal(taskRes.status, 200);
    assert.equal(readCachedCalls, 1);
    assert.equal(taskRes.headers.get('content-type'), 'image/jpeg');
    assert.equal(taskRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(taskRes.headers.get('x-content-type-options'), 'nosniff');
    const snapId = taskRes.headers.get('x-ielts-image-id');
    assert.match(snapId, /^[0-9a-f-]{36}$/i);
    assert.deepEqual(Buffer.from(await taskRes.arrayBuffer()), JPEG_BYTES);

    // Vocab image GET returns exact PNG bytes and same snapshot UUID, reads only 1 file
    readCachedCalls = 0;
    const vocabRes = await route.GET(makeGet('targetLang=vi&cachedImage=vocabulary', OWNER_A));
    assert.equal(vocabRes.status, 200);
    assert.equal(readCachedCalls, 1);
    assert.equal(vocabRes.headers.get('content-type'), 'image/png');
    assert.equal(vocabRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(vocabRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(vocabRes.headers.get('x-ielts-image-id'), snapId);
    assert.deepEqual(Buffer.from(await vocabRes.arrayBuffer()), PNG_BYTES);

    // Permissions 0700 dirs / 0600 files
    const localeDir = path.join(tmpDir, 'ielts-writing-cache', OWNER_A, 'vi');
    assert.equal(statSync(path.join(tmpDir, 'ielts-writing-cache')).mode & 0o777, 0o700);
    assert.equal(statSync(path.join(tmpDir, 'ielts-writing-cache', OWNER_A)).mode & 0o777, 0o700);
    assert.equal(statSync(localeDir).mode & 0o777, 0o700);
    assert.equal(statSync(path.join(localeDir, `${snapId}.task.bin`)).mode & 0o777, 0o600);
    assert.equal(statSync(path.join(localeDir, `${snapId}.vocabulary.bin`)).mode & 0o777, 0o600);

    // Staged uploads expired/cleared; POST reuses snapshot UUID for task + vocabulary in same owner+locale
    staged.clear();
    bgTasks.length = 0;
    const reuseRes = await route.POST(makePost({
      targetLang: 'vi',
      imageId: snapId,
      vocabularyImageId: snapId,
      band: 7,
    }, OWNER_A));
    assert.equal(reuseRes.status, 202);
    await Promise.all(bgTasks);
    assert.equal(callInputs.length, 2);

    // New snapshot replaced old files; only 2 files remain in localeDir (no stale/orphan)
    const filesAfter = readdirSync(localeDir);
    assert.equal(filesAfter.length, 2);
    const taskRes2 = await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A));
    const snapId2 = taskRes2.headers.get('x-ielts-image-id');
    assert.notEqual(snapId2, snapId);
    assert.ok(filesAfter.includes(`${snapId2}.task.bin`));
    assert.ok(filesAfter.includes(`${snapId2}.vocabulary.bin`));
    assert.ok(!filesAfter.includes(`${snapId}.task.bin`));
  });

  it('handles optional vocabulary absence, invalid kind, unauth, cross-owner, cross-locale, and invalid ID', async () => {
    const sess = makeSessionStore();
    const staged = new Map();
    const taskUploadId = randomUUID();
    staged.set(`${OWNER_A}:task:${taskUploadId}`, { buf: WEBP_BYTES, mime: 'image/webp' });
    const bgTasks = [];

    const route = loadRoute({
      after: (fn) => bgTasks.push(fn()),
      readIeltsUpload: async (owner, id, kind) => staged.get(`${owner}:${kind}:${id}`) || null,
      cacheOwner: (req) => req.headers.get('x-test-owner') || null,
      loadSession: sess.loadSession,
      saveSession: sess.saveSession,
      callJson: async () => makeGuideResponse('Prompt WebP'),
    });

    // Unauthenticated
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=task', ''))).status, 401);
    // Invalid kind
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=other', OWNER_A))).status, 400);
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=', OWNER_A))).status, 400);

    // Create task-only guide (no vocab image)
    const postRes = await route.POST(makePost({ targetLang: 'vi', imageId: taskUploadId }, OWNER_A));
    assert.equal(postRes.status, 202);
    await Promise.all(bgTasks);
    staged.clear();

    const taskRes = await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A));
    assert.equal(taskRes.status, 200);
    assert.equal(taskRes.headers.get('content-type'), 'image/webp');
    assert.deepEqual(Buffer.from(await taskRes.arrayBuffer()), WEBP_BYTES);
    const snapId = taskRes.headers.get('x-ielts-image-id');

    // Optional vocab missing -> 404
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=vocabulary', OWNER_A))).status, 404);
    // Reusing same snapshot UUID as vocabularyImageId must miss (400) because vocab was absent
    const badVocabReuse = await route.POST(makePost({
      targetLang: 'vi',
      imageId: snapId,
      vocabularyImageId: snapId,
    }, OWNER_A));
    assert.equal(badVocabReuse.status, 400);

    // Cross-owner -> 404 on GET, 400 on POST reuse
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_B))).status, 404);
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: snapId }, OWNER_B))).status, 400);

    // Cross-locale -> 404 on GET, 400 on POST reuse
    assert.equal((await route.GET(makeGet('targetLang=en&cachedImage=task', OWNER_A))).status, 404);
    assert.equal((await route.POST(makePost({ targetLang: 'en', imageId: snapId }, OWNER_A))).status, 400);

    // Invalid / non-matching ID on POST -> 400
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: '../etc/passwd' }, OWNER_A))).status, 400);
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: randomUUID() }, OWNER_A))).status, 400);
  });

  it('enforces explicit 24h TTL despite unrelated session writes, keeps legacy guides readable, and avoids overwriting on image/save failure', async () => {
    const sess = makeSessionStore();
    const staged = new Map();
    const taskId1 = randomUUID();
    const taskId2 = randomUUID();
    staged.set(`${OWNER_A}:task:${taskId1}`, { buf: JPEG_BYTES, mime: 'image/jpeg' });
    staged.set(`${OWNER_A}:task:${taskId2}`, { buf: PNG_BYTES, mime: 'image/png' });

    const bgTasks = [];
    let failNextSave = false;
    let failNextImageWrite = false;

    const route = loadRoute({
      after: (fn) => bgTasks.push(fn()),
      readIeltsUpload: async (owner, id, kind) => staged.get(`${owner}:${kind}:${id}`) || null,
      cacheOwner: (req) => req.headers.get('x-test-owner') || null,
      loadSession: sess.loadSession,
      saveSession: (owner, patch) => {
        if (failNextSave) {
          failNextSave = false;
          throw new Error('disk_full');
        }
        sess.saveSession(owner, patch);
      },
      callJson: async () => makeGuideResponse('Prompt TTL'),
      cachedImages: {
        writeCachedImageSnapshot: async (...args) => {
          if (failNextImageWrite) {
            failNextImageWrite = false;
            throw new Error('img_io_fail');
          }
          return cachedImagesMod.writeCachedImageSnapshot(...args);
        },
      },
    });

    // Legacy guide without _cachedImages or _expiresAt remains readable, images return 404
    sess.saveSession(OWNER_A, {
      ieltsGuide: { ...makeGuideResponse('Legacy Prompt'), exerciseId: 'a'.repeat(64) },
      ieltsTargetLang: 'en',
    });
    const legacyText = await (await route.GET(makeGet('targetLang=en', OWNER_A))).json();
    assert.equal(legacyText.guide.promptText, 'Legacy Prompt');
    assert.equal((await route.GET(makeGet('targetLang=en&cachedImage=task', OWNER_A))).status, 404);

    // Create snapshot 1 in vi
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: taskId1 }, OWNER_A))).status, 202);
    await Promise.all(bgTasks);
    bgTasks.length = 0;
    const snap1 = (await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A))).headers.get('x-ielts-image-id');

    // If saveSession fails on a second generation, snapshot 1 stays intact and snapshot 2 temp files are cleaned
    failNextSave = true;
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: taskId2 }, OWNER_A))).status, 202);
    await Promise.all(bgTasks);
    bgTasks.length = 0;
    const afterFailedSave = await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A));
    assert.equal(afterFailedSave.status, 200);
    assert.equal(afterFailedSave.headers.get('x-ielts-image-id'), snap1);
    assert.deepEqual(Buffer.from(await afterFailedSave.arrayBuffer()), JPEG_BYTES);
    const localeDir = path.join(tmpDir, 'ielts-writing-cache', OWNER_A, 'vi');
    assert.deepEqual(readdirSync(localeDir), [`${snap1}.task.bin`]);

    // If image cache write fails, text guide still saves without stale pointer and prior snapshot is unlinked
    failNextImageWrite = true;
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: taskId2, band: 6.5 }, OWNER_A))).status, 202);
    await Promise.all(bgTasks);
    bgTasks.length = 0;
    const textAfterImgFail = await (await route.GET(makeGet('targetLang=vi', OWNER_A))).json();
    assert.equal(textAfterImgFail.guide.promptText, 'Prompt TTL');
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A))).status, 404);
    assert.deepEqual(readdirSync(localeDir), []);

    // Recreate valid snapshot and verify near-TTL vs expired behavior even after unrelated session write
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: taskId1, band: 8 }, OWNER_A))).status, 202);
    await Promise.all(bgTasks);
    bgTasks.length = 0;
    const stored = sess.raw.get(OWNER_A)._locales.vi.ieltsGuide;
    const activeId = stored._cachedImages.id;

    // Near TTL (5s remaining) -> valid
    stored._expiresAt = Date.now() + 5000;
    stored._cachedImages.expiresAt = stored._expiresAt;
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A))).status, 200);
    assert.ok((await (await route.GET(makeGet('targetLang=vi', OWNER_A))).json()).guide);

    // Unrelated session write bumps savedAt, must NOT extend explicit guide expiry
    stored._expiresAt = Date.now() - 1;
    stored._cachedImages.expiresAt = stored._expiresAt;
    sess.saveSession(OWNER_A, { words: ['example'], wordsTargetLang: 'vi' });

    assert.equal((await (await route.GET(makeGet('targetLang=vi', OWNER_A))).json()).guide, null);
    assert.equal((await route.GET(makeGet('targetLang=vi&cachedImage=task', OWNER_A))).status, 404);
    staged.clear();
    assert.equal((await route.POST(makePost({ targetLang: 'vi', imageId: activeId }, OWNER_A))).status, 400);
  });
});
