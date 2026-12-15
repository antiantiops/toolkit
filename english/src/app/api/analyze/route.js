import { cacheOwner } from '../session/owner';
import { NextResponse, after } from 'next/server';
import { randomUUID } from 'crypto';
import { saveSession } from '../session/storage';
import { getUploadedFile } from '../upload/storage';
import { callJsonArray } from '../../../lib/vocabulary/ai';
import { runPipeline, progress } from '../../../lib/vocabulary/pipeline';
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
function schedule(job) {
  job.status = 'running';
  after(async () => {
    const item = getUploadedFile(job.imageId);
    if (!item) { job.status = 'failed'; job.error = 'Ảnh đã hết hạn trên server'; return; }
    const image = `data:${item.mime};base64,${item.buffer.toString('base64')}`;
    const targetLang = job.targetLang || DEFAULT_LANGUAGE;
    const sessionPayload = {
      words: enrichWords(job.words),
      preview: image,
      wordsTargetLang: targetLang
    };
    await runPipeline(job, { call: callJsonArray, image, persist: words => saveSession(job.owner, { ...sessionPayload, words: enrichWords(words) }) });
    if (job.status === 'completed') captureLesson(job.owner, 'vocab', job.words);
    console.info('[vocab-job]', JSON.stringify({ jobId: job.id, status: job.status, ...progress(job) }));
  });
}
export async function POST(request) {
 if (!cacheOwner(request)) return NextResponse.json({error:"Cần đăng nhập qua Kong"},{status:401});
  let body;
  try { body = await request.json(); } catch { return response({ error: 'Expected JSON { imageId } or { jobId, retry: true }' }, 400); }
  const owner = cacheOwner(request);
  for (const [id, job] of jobs) if (Date.now() - job.createdAt > TTL && job.status !== 'running') jobs.delete(id);
  let job;
  if (body.retry === true) {
    job = jobs.get(body.jobId);
    if (!job || job.owner !== owner) return response({ error: 'Tác vụ không tồn tại' }, 404);
    if (body.targetLang !== undefined) {
      const requestedLang = normalizeTargetLang(body.targetLang);
      if (!requestedLang || requestedLang !== (job.targetLang || DEFAULT_LANGUAGE)) {
        return response({ error: 'Invalid or differing targetLang for retry' }, 400);
      }
    }
    if (job.status !== 'running' && job.status !== 'completed') {
      if ([...jobs.values()].some(j => j.owner === owner && j.id !== job.id && j.status === 'running')) return response({ error: 'YOUR account already has another analysis running. Retry when it finishes.' }, 429);
      schedule(job);
    }
  } else {
    const targetLang = normalizeTargetLang(body.targetLang);
    if (!targetLang) return response({ error: 'Invalid targetLang' }, 400);
    if (typeof body.imageId !== 'string' || !/^[a-f0-9-]{36}\.[a-z0-9]{1,10}$/.test(body.imageId)) return response({ error: 'Invalid imageId' }, 400);
    job = [...jobs.values()].find(j => j.owner === owner && j.imageId === body.imageId && (j.targetLang || DEFAULT_LANGUAGE) === targetLang);
    if (!job) {
      if ([...jobs.values()].some(j => j.owner === owner && j.status === 'running')) return response({ error: 'YOUR account already has another analysis running. Retry when it finishes.' }, 429);
      if (!getUploadedFile(body.imageId)) return response({ error: 'Ảnh không tồn tại hoặc hết hạn' }, 400);
      job = { id: randomUUID(), owner, imageId: body.imageId, targetLang, status: 'running', stage: 'extract', createdAt: Date.now(), entries: [], words: [], batches: [] };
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
  const id = new URL(request.url).searchParams.get('jobId');
  const job = jobs.get(id);
  if (!job || job.owner !== cacheOwner(request)) return response({ error: 'Tác vụ hết hạn hoặc server đã restart. Phân tích lại ảnh.' }, 404);
  return response({ jobId: id, requestId: id, status: job.status, stage: job.stage, elapsedMs: Date.now() - job.createdAt, progress: progress(job), words: enrichWords(job.words), error: job.error, failures: job.batches.filter(b => b.status === 'failed').map(b => ({ offset: b.offset, error: b.error })) });
}
