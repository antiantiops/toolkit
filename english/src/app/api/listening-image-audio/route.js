import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { NextResponse, after } from 'next/server';
import { cacheOwner } from '../session/owner';
import { speakerVoices, spokenSentence, validateTranscript } from '../../../lib/listening/transcript';
import { speechText } from '../../../lib/listening/speech-text.mjs';

const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_SENTENCES = 60;
const MAX_GLOBAL_JOBS = 2;
const DEFAULT_VOICE = 'en-US-AriaNeural';
const VALID_VOICES = new Set(speakerVoices.map(v => v.id));
const OWNER_RE = /^account_[a-f0-9]{64}$/;
const HASH_RE = /^[a-f0-9]{64}$/;

// ponytail: local persistent disk cache and single-host in-memory active job set; use shared storage and distributed lock when running multiple hosts.
const activeJobs = globalThis.listeningImageAudioJobs ||= new Map();

const cacheRoot = () => process.env.CACHE_DIR || '/app/data/cache';
const audioDir = () => path.join(cacheRoot(), 'image-listening-audio');
const jobsDir = owner => path.join(cacheRoot(), 'listening-image-jobs', owner);
const jobPath = (owner, jobId) => path.join(jobsDir(owner), `${jobId}.json`);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const clipKey = (owner, paragraph, voice) => sha256(JSON.stringify([owner, paragraph, voice]));

const reply = (data, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

function isFreshFile(file, minBytes = 0) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size >= minBytes && Date.now() - stat.mtimeMs < TTL;
  } catch {
    return false;
  }
}

function hasValidClip(owner, paragraph, voice) {
  const key = clipKey(owner, paragraph, voice);
  const dir = audioDir();
  return isFreshFile(path.join(dir, `${key}.mp3`), 1000) || isFreshFile(path.join(dir, `${key}.wav`), 1000);
}

function cleanExpiredAudio() {
  const dir = audioDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{64}\.(mp3|wav)$/.test(name)) continue;
    try {
      const old = path.join(dir, name);
      if (Date.now() - fs.statSync(old).mtimeMs >= TTL) fs.unlinkSync(old);
    } catch {}
  }
}

function writeJob(owner, job) {
  if (!OWNER_RE.test(owner) || !HASH_RE.test(job?.jobId || '')) throw new Error('Invalid job path');
  const dir = jobsDir(owner);
  fs.mkdirSync(dir, { recursive: true });
  const file = jobPath(owner, job.jobId);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(job), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function canonicalFingerprintClips(sentences, voices) {
  return resolveClips(sentences, voices).map(({ text, voice }) => ({ paragraph: text, voice }));
}

function jobFingerprint(job) {
  try {
    const sentences = job?.payload?.sentences;
    if (!Array.isArray(sentences) || !sentences.length || sentences.length > MAX_SENTENCES) return null;
    return sha256(JSON.stringify(canonicalFingerprintClips(sentences, job.payload?.voices)));
  } catch {
    return HASH_RE.test(job?.fingerprint || '') ? job.fingerprint : null;
  }
}

function readJob(owner, jobId) {
  if (!OWNER_RE.test(owner) || !HASH_RE.test(jobId || '')) return null;
  const file = jobPath(owner, jobId);
  if (!fs.existsSync(file)) return null;
  try {
    const job = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!job || typeof job !== 'object' || Date.now() - job.createdAt >= TTL) {
      try { fs.unlinkSync(file); } catch {}
      return null;
    }
    const fp = jobFingerprint(job);
    if (fp && job.fingerprint !== fp) {
      job.fingerprint = fp;
      writeJob(owner, job);
    }
    return job;
  } catch {
    return null;
  }
}

function ownerJobs(owner) {
  if (!OWNER_RE.test(owner)) return [];
  const dir = jobsDir(owner);
  if (!fs.existsSync(dir)) return [];
  const list = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const job = readJob(owner, name.slice(0, 64));
    if (job) list.push(job);
  }
  return list;
}

function view(job) {
  const fingerprint = jobFingerprint(job);
  return {
    jobId: job.jobId,
    fingerprint,
    status: job.status,
    progress: job.completed,
    completed: job.completed,
    total: job.total,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.error ? { error: job.error } : {}),
  };
}

function resolveClips(sentences, voices) {
  return sentences.map(s => {
    const text = spokenSentence(s);
    const voice = voices && Object.hasOwn(voices, s.speaker) ? voices[s.speaker] : DEFAULT_VOICE;
    if (!text || text.length > 6000 || !VALID_VOICES.has(voice)) throw new Error('Invalid clip payload');
    return { text, voice };
  });
}

function cleanExpiredJobs(owner) {
  if (!OWNER_RE.test(owner)) return;
  const dir = jobsDir(owner);
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    readJob(owner, name.slice(0, 64));
  }
}

async function synthesizeClip(owner, paragraph, voice) {
  const dir = audioDir();
  fs.mkdirSync(dir, { recursive: true });
  const key = clipKey(owner, paragraph, voice);
  const mp3File = path.join(dir, `${key}.mp3`);
  const wavFile = path.join(dir, `${key}.wav`);
  if (isFreshFile(mp3File, 1000) || isFreshFile(wavFile, 1000)) return;

  const base = process.env.NINEROUTER_URL || 'http://192.168.101.36:20128';
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${process.env.NINEROUTER_KEY || ''}`,
  };
  const call = (payload, timeout = 20000) =>
    fetch(`${base}/v1/audio/speech`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(timeout),
      body: JSON.stringify(payload),
    });

  let res;
  // ponytail: Edge transiently fails. Gemini fallback is only after bounded transient retries; validation/auth errors do not change provider.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await call({ model: `edge-tts/${voice}`, input: speechText(paragraph), response_format: 'mp3' });
    } catch {
      if (attempt === 2) break;
      await new Promise(resolve => setTimeout(resolve, 1500 * 2 ** attempt));
      continue;
    }
    if (![502, 503, 504].includes(res.status) || attempt === 2) break;
    await res.body?.cancel();
    await new Promise(resolve => setTimeout(resolve, 1500 * 2 ** attempt));
  }
  if (!res?.ok && [502, 503, 504].includes(res?.status || 502)) {
    res = await call({
      model: 'gemini/gemini-3.1-flash-tts-preview',
      voice: 'Zephyr',
      input: speechText(paragraph),
      response_format: 'wav',
    }, 25000);
  }
  if (!res?.ok) throw new Error(`Tạo audio lỗi (${res?.status || 'kết nối'})`);
  const mime = res.headers.get('content-type')?.split(';')[0] || '';
  if (!['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'].includes(mime)) {
    throw new Error('TTS không trả audio hợp lệ');
  }
  const audio = await res.arrayBuffer();
  if (audio.byteLength < 1000) throw new Error('Audio không hợp lệ');

  const isWav = /wav/.test(mime);
  const file = isWav ? wavFile : mp3File;
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, Buffer.from(audio), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

async function runJob(owner, jobId) {
  const activeKey = `${owner}:${jobId}`;
  try {
    const job = readJob(owner, jobId);
    if (!job || job.status !== 'running') return;
    const sentences = job.payload?.sentences;
    const voices = job.payload?.voices;
    if (!Array.isArray(sentences) || !sentences.length || sentences.length > MAX_SENTENCES) {
      throw new Error('Invalid persisted job payload');
    }
    const clips = resolveClips(sentences, voices);
    cleanExpiredAudio();

    const countValid = () => clips.filter(c => hasValidClip(owner, c.text, c.voice)).length;
    let completed = countValid();
    if (completed !== job.completed) {
      job.completed = completed;
      job.updatedAt = Date.now();
      writeJob(owner, job);
    }

    for (const clip of clips) {
      if (hasValidClip(owner, clip.text, clip.voice)) continue;
      await synthesizeClip(owner, clip.text, clip.voice);
      completed = countValid();
      job.completed = completed;
      job.updatedAt = Date.now();
      writeJob(owner, job);
    }

    if (!clips.every(c => hasValidClip(owner, c.text, c.voice))) {
      throw new Error('Audio clip missing after synthesis');
    }
    delete job.error;
    job.status = 'completed';
    job.completed = clips.length;
    job.updatedAt = Date.now();
    writeJob(owner, job);
  } catch (e) {
    const current = readJob(owner, jobId);
    if (current && current.status === 'running') {
      current.status = 'failed';
      current.error = String(e?.message || 'Không tạo được audio').slice(0, 1000);
      current.updatedAt = Date.now();
      try { writeJob(owner, current); } catch {}
      console.error('[listening-image-audio]', JSON.stringify({
        jobId,
        ownerHash: current.ownerHash,
        completed: current.completed,
        total: current.total,
        error: current.error,
      }));
    }
  } finally {
    activeJobs.delete(activeKey);
  }
}

function scheduleJob(owner, jobId) {
  const activeKey = `${owner}:${jobId}`;
  if (activeJobs.has(activeKey) || activeJobs.size >= MAX_GLOBAL_JOBS) return false;
  activeJobs.set(activeKey, { owner, jobId });
  after(() => runJob(owner, jobId));
  return true;
}

export async function POST(request) {
  const owner = cacheOwner(request);
  if (!owner || !OWNER_RE.test(owner)) return reply({ error: 'Cần đăng nhập qua Kong' }, 401);

  let body;
  try { body = await request.json(); } catch { return reply({ error: 'Expected JSON' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply({ error: 'Invalid request body' }, 400);
  }
  if (!Array.isArray(body.sentences) || !body.sentences.length || body.sentences.length > MAX_SENTENCES) {
    return reply({ error: 'Danh sách câu không hợp lệ' }, 400);
  }

  let validated;
  try {
    const rawSentences = body.sentences.map(s =>
      s && typeof s === 'object' && !Array.isArray(s) && s.vi === undefined ? { ...s, vi: '' } : s
    );
    validated = validateTranscript({ title: 'Listening', source: 'text', sentences: rawSentences });
  } catch {
    return reply({ error: 'Transcript không hợp lệ' }, 400);
  }

  const rawVoices = body.voices === undefined ? {} : body.voices;
  if (!rawVoices || typeof rawVoices !== 'object' || Array.isArray(rawVoices)) {
    return reply({ error: 'Danh sách giọng đọc không hợp lệ' }, 400);
  }
  for (const [, voiceId] of Object.entries(rawVoices)) {
    if (typeof voiceId !== 'string' || !VALID_VOICES.has(voiceId)) {
      return reply({ error: 'Invalid voice' }, 400);
    }
  }

  const safeSentences = validated.sentences.map(s => ({ en: s.en, speaker: s.speaker }));
  const safeVoices = {};
  for (const s of safeSentences) {
    const selected = Object.hasOwn(rawVoices, s.speaker) ? rawVoices[s.speaker] : DEFAULT_VOICE;
    if (!VALID_VOICES.has(selected)) return reply({ error: 'Invalid voice' }, 400);
    if (s.speaker || Object.hasOwn(rawVoices, '')) safeVoices[s.speaker] = selected;
  }

  let clips;
  try {
    clips = resolveClips(safeSentences, safeVoices);
  } catch {
    return reply({ error: 'Câu nghe không hợp lệ' }, 400);
  }

  const payloadHash = sha256(JSON.stringify({ owner, clips }));
  const fingerprint = sha256(JSON.stringify(canonicalFingerprintClips(safeSentences, safeVoices)));
  const existing = readJob(owner, payloadHash);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      existing.fingerprint = fingerprint;
      writeJob(owner, existing);
    }
    if (existing.status === 'running') {
      scheduleJob(owner, existing.jobId);
      return reply(view(existing), 202);
    }
    if (existing.status === 'completed' && clips.every(c => hasValidClip(owner, c.text, c.voice))) {
      return reply(view(existing), 202);
    }
  }

  const currentOwnerJobs = ownerJobs(owner);
  if (currentOwnerJobs.some(j => j.status === 'running' && j.jobId !== payloadHash)) {
    return reply({ error: 'Đang tạo audio cho bài nghe khác. Chờ hoàn tất rồi thử lại.' }, 429);
  }
  if (activeJobs.size >= MAX_GLOBAL_JOBS) {
    return reply({ error: 'Server đang bận tạo audio. Thử lại sau.' }, 429);
  }

  const now = Date.now();
  const completed = clips.filter(c => hasValidClip(owner, c.text, c.voice)).length;
  const job = {
    ownerHash: sha256(owner),
    jobId: payloadHash,
    payloadHash,
    fingerprint,
    createdAt: now,
    updatedAt: now,
    status: 'running',
    completed,
    total: clips.length,
    payload: { sentences: safeSentences, voices: safeVoices },
  };
  writeJob(owner, job);
  scheduleJob(owner, job.jobId);
  return reply(view(job), 202);
}

function reconcileJob(owner, job) {
  if (job.status === 'completed') {
    const sentences = job.payload?.sentences;
    const voices = job.payload?.voices;
    if (!Array.isArray(sentences) || !sentences.length || sentences.length > MAX_SENTENCES) {
      return null;
    }
    let clips;
    try {
      clips = resolveClips(sentences, voices);
    } catch {
      return null;
    }
    if (!clips.every(c => hasValidClip(owner, c.text, c.voice))) {
      job.status = 'running';
      job.completed = clips.filter(c => hasValidClip(owner, c.text, c.voice)).length;
      job.updatedAt = Date.now();
      writeJob(owner, job);
    }
  }
  return job;
}

const byUpdatedDesc = (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);

export async function GET(request) {
  const owner = cacheOwner(request);
  if (!owner || !OWNER_RE.test(owner)) return reply({ error: 'Cần đăng nhập qua Kong' }, 401);

  const { searchParams } = new URL(request.url);
  if (searchParams.has('latest')) {
    const entries = [...searchParams.entries()];
    if (entries.length !== 1 || entries[0][0] !== 'latest' || entries[0][1] !== '1') {
      return reply({ error: 'Invalid query parameters' }, 400);
    }
    const jobs = ownerJobs(owner).sort(byUpdatedDesc);
    const candidates = [
      ...jobs.filter(j => j.status === 'running'),
      ...jobs.filter(j => j.status === 'completed'),
    ];
    for (const candidate of candidates) {
      const resolved = reconcileJob(owner, candidate);
      if (!resolved) continue;
      if (resolved.status === 'running') {
        scheduleJob(owner, resolved.jobId);
      }
      return reply({ job: view(resolved) }, 200);
    }
    return reply({ job: null }, 200);
  }

  const jobId = searchParams.get('jobId');
  const job = readJob(owner, jobId);
  if (!job) return reply({ error: 'Job hết hạn hoặc không tồn tại' }, 404);
  const resolved = reconcileJob(owner, job);
  if (!resolved) return reply({ error: 'Job hết hạn hoặc không tồn tại' }, 404);

  if (resolved.status === 'running') {
    scheduleJob(owner, resolved.jobId);
  }
  return reply(view(resolved), 200);
}
