import { cacheOwner } from '../session/owner';
import { NextResponse, after } from 'next/server';
import { randomUUID, createHash } from 'crypto';
import { saveSession, loadSession } from '../session/storage';
import { getUploadedFile } from '../upload/storage';
import { callJsonArray } from '../../../lib/vocabulary/ai';
import { runPipeline, progress, seedMissingVocabulary } from '../../../lib/vocabulary/pipeline';
import { pronunciation } from '../../../lib/lookup/pronunciation';
import { normalizeTargetLang, DEFAULT_LANGUAGE } from '../../../lib/lookup/languages.mjs';
import { captureLesson } from '../../../lib/daily-test.mjs';

// ponytail: process-local jobs, single standalone server. Durable queue required before replicas/restart recovery.
const jobs = globalThis.vocabAnalysisJobs ||= new Map();
const TTL = 2 * 60 * 60 * 1000;
const cookie = { maxAge: 86400, path: '/', sameSite: 'lax', httpOnly: true };
const enrichWords = words => (words || []).map(w => {
  if (w.pronunciation) return w;
  const p = typeof w.word === 'string' ? pronunciation(w.word) : null;
  return p ? { ...w, pronunciation: p } : w;
});
function response(data, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}
function stop(job, code) {
  // Detach the mutable pipeline before aborting its in-flight requests.
  const status = code === 'CANCELLED' ? 'cancelled' : 'failed';
  const error = code === 'CANCELLED' ? 'Đã hủy phân tích.' : 'Phân tích không có tiến triển trong 12 phút. Hãy thử lại.';
  jobs.set(job.id, { id: job.id, owner: job.owner, targetLang: job.targetLang, createdAt: job.createdAt,
    startedAt: job.startedAt, status, code, error, entries: [], words: [], batches: [] });
  clearTimeout(job.timer);
  job.controller.abort();
}
function running(owner) {
  return [...jobs.values()].find(j => j.owner === owner && j.status === 'running');
}
function busy() {
  return response({ code: 'ANALYSIS_BUSY', error: 'Tài khoản đang phân tích một bài khác.' }, 429);
}
function schedule(job) {
  job.status = 'running';
  job.startedAt = Date.now();
  const controller = job.controller = new AbortController();
  const active = () => jobs.get(job.id) === job && job.controller === controller;
  job.timer = setTimeout(() => { if (active() && job.status === 'running') stop(job, 'JOB_TIMEOUT'); }, 12 * 60 * 1000);
  job.timer.unref?.();
  delete job.code;
  after(async () => {
    try {
      const targetLang = job.targetLang || DEFAULT_LANGUAGE;
      let image;
      if (!job.entries.length) {
        const item = getUploadedFile(job.imageId);
        if (!item) { job.status = 'failed'; job.code = 'IMAGE_EXPIRED'; job.error = 'Ảnh đã hết hạn trên server'; return; }
        image = `data:${item.mime};base64,${item.buffer.toString('base64')}`;
      }
      let stale = false;
      let published = job.expectedWords;
      const persist = words => {
        if (!active() || stale) return;
        if (job.missing && JSON.stringify(loadSession(job.owner, targetLang)?.words) !== JSON.stringify(published)) {
          stale = true;
          return;
        }
        const next = job.missing ? words : enrichWords(words);
        saveSession(job.owner, { words: next, wordsTargetLang: targetLang, ...(image && { preview: image }) });
        published = next.slice();
        if (job.missing) job.expectedWords = published;
      };
      const call = async (content, opts) => {
        controller.signal.throwIfAborted();
        job.timer.refresh();
        const result = await callJsonArray(content, { ...opts, signal: controller.signal });
        controller.signal.throwIfAborted();
        job.timer.refresh();
        return result;
      };
      if (!active()) return;
      await runPipeline(job, { call, image, persist });
      if (!active()) return;
      if (stale || (job.missing && JSON.stringify(loadSession(job.owner, targetLang)?.words) !== JSON.stringify(published))) {
        job.status = 'failed'; job.code = 'STALE_LESSON'; job.error = 'Bài đã thay đổi. Mở lại bài trước khi bổ sung.';
      }
      if (job.status === 'completed' && !job.missing) captureLesson(job.owner, 'vocab', job.words);
      console.info('[vocab-job]', JSON.stringify({ jobId: job.id, status: job.status, ...progress(job) }));
    } catch (error) {
      if (active()) { job.status = 'failed'; job.error = error?.message || 'ANALYSIS_FAILED'; }
    } finally {
      if (active()) { clearTimeout(job.timer); delete job.timer; delete job.controller; }
    }
  });
}
export async function POST(request) {
 if (!cacheOwner(request)) return NextResponse.json({error:"Cần đăng nhập qua Kong"},{status:401});
  let body;
  try { body = await request.json(); } catch { return response({ error: 'Expected JSON { imageId } or { jobId, retry: true }' }, 400); }
  const owner = cacheOwner(request);
  for (const [id, job] of jobs) if (Date.now() - job.createdAt > TTL && job.status !== 'running') jobs.delete(id);
  if (!body || typeof body !== 'object') return response({ error: 'Invalid request' }, 400);
  if (body.cancel === true) {
    const current = jobs.get(body.jobId);
    if (!current || current.owner !== owner) return response({ error: 'Tác vụ không tồn tại' }, 404);
    if (current.status === 'running') stop(current, 'CANCELLED');
    return response({ status: jobs.get(body.jobId).status });
  }
  let job;
  if (body.missing === true) {
    const targetLang = normalizeTargetLang(body.targetLang);
    if (!targetLang) return response({ error: 'Invalid targetLang' }, 400);
    if (typeof body.retryKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.retryKey)) return response({ error: 'Invalid retryKey' }, 400);
    job = [...jobs.values()].find(j => j.owner === owner && j.targetLang === targetLang && j.retryKey === body.retryKey);
    if (!job) {
      const saved = loadSession(owner, targetLang);
      const words = saved?.words;
      if (!Array.isArray(words) || !words.length) return response({ code: 'NOTHING_MISSING', error: 'Không còn từ thiếu trong bài đã lưu' }, 409);
      if (running(owner)) return busy();
      job = seedMissingVocabulary({ id: randomUUID(), owner, targetLang, retryKey: body.retryKey, status: 'running', stage: 'enrich', createdAt: Date.now(), missing: true, expectedWords: words }, words);
      if (!job.entries.length) return response({ code: 'NOTHING_MISSING', error: 'Không còn từ thiếu trong bài đã lưu' }, 409);
      jobs.set(job.id, job);
      schedule(job);
    }
  } else if (body.retry === true) {
    job = jobs.get(body.jobId);
    if (!job || job.owner !== owner) return response({ error: 'Tác vụ không tồn tại' }, 404);
    if (['CANCELLED', 'JOB_TIMEOUT'].includes(job.code)) return response({ error: job.error, code: job.code }, 409);
    if (body.targetLang !== undefined) {
      const requestedLang = normalizeTargetLang(body.targetLang);
      if (!requestedLang || requestedLang !== (job.targetLang || DEFAULT_LANGUAGE)) {
        return response({ error: 'Invalid or differing targetLang for retry' }, 400);
      }
    }
    if (job.status !== 'running' && job.status !== 'completed') {
      if (running(owner)) return busy();
      schedule(job);
    }
  } else {
    const targetLang = normalizeTargetLang(body.targetLang);
    if (!targetLang) return response({ error: 'Invalid targetLang' }, 400);
    if (typeof body.imageId !== 'string' || !/^[a-f0-9-]{36}\.[a-z0-9]{1,10}$/.test(body.imageId)) return response({ error: 'Invalid imageId' }, 400);
    job = [...jobs.values()].find(j => j.owner === owner && j.imageId === body.imageId && (j.targetLang || DEFAULT_LANGUAGE) === targetLang);
    if (!job) {
      const file = getUploadedFile(body.imageId);
      if (!file) return response({ code: 'IMAGE_EXPIRED', error: 'Ảnh không tồn tại hoặc hết hạn' }, 410);
      const digest = createHash('sha256').update(file.buffer).digest('hex');
      const current = running(owner);
      if (current) {
        if (current.digest !== digest || current.targetLang !== targetLang) return busy();
        return response({ jobId: current.id, status: current.status }, 202);
      }
      job = { id: randomUUID(), owner, digest, imageId: body.imageId, targetLang, status: 'running', stage: 'extract', createdAt: Date.now(), entries: [], words: [], batches: [] };
      jobs.set(job.id, job);
      schedule(job);
    }
  }
  const res = response({ jobId: job.id, status: job.status }, 202);
  res.cookies.set('vocab_sid', owner, cookie);
  return res;
}
export async function GET(request) {
 if (!cacheOwner(request)) return NextResponse.json({error:"Cần đăng nhập qua Kong"},{status:401});
  const params = new URL(request.url).searchParams;
  if (params.get('active') === '1') {
    const current = running(cacheOwner(request));
    return response(current ? { jobId: current.id, targetLang: current.targetLang, stage: current.stage,
      progress: progress(current), elapsedMs: Date.now() - current.startedAt } : { jobId: null });
  }
  const id = params.get('jobId');
  const job = jobs.get(id);
  if (!job || job.owner !== cacheOwner(request)) return response({ error: 'Tác vụ hết hạn hoặc server đã restart. Phân tích lại ảnh.' }, 404);
  return response({ jobId: id, requestId: id, status: job.status, stage: job.stage, elapsedMs: Date.now() - (job.startedAt ?? job.createdAt), progress: progress(job), words: enrichWords(job.missing ? (job.code === 'STALE_LESSON' ? [] : job.expectedWords) : job.words), error: job.error, code: job.code, failures: job.batches.filter(b => b.status === 'failed').map(b => ({ offset: b.offset, error: b.error })) });
}
