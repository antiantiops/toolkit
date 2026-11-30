import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TTL_MS = 60 * 60 * 1000;
const ORPHAN_BIN_TTL_MS = 5 * 60 * 1000;
const MAX_FILE = 5 * 1024 * 1024;
const MAX_FILES = 20;
const MAX_TOTAL = 25 * 1024 * 1024;
const MAX_META_BYTES = 4096;
const VOCAB_MAGIC = Buffer.from('IELTSV1\0', 'ascii');
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STAGED_JSON_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json$/i;
const STAGED_BIN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.bin$/i;
const ownerOk = (owner) => typeof owner === 'string' && /^account_[a-f0-9]{64}$/.test(owner);
const uuidOk = (id) => typeof id === 'string' && UUID_RE.test(id);

const baseDir = () => process.env.CACHE_DIR || path.join(os.tmpdir(), 'vocab_cache');
const uploadRoot = () => path.join(baseDir(), 'ielts-writing-uploads');
const vocabRoot = () => path.join(baseDir(), 'ielts-writing-vocabulary');
const vocabFilePath = (owner) => path.join(vocabRoot(), `${owner}.bin`);

// ponytail: single-process per-owner lock queue; move to cross-process lock or shared object store if horizontally scaled.
const ownerLocks = new Map();

function withOwnerLock(owner, fn) {
  const prev = ownerLocks.get(owner) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.then(() => {}, () => {});
  ownerLocks.set(owner, tail);
  tail.finally(() => {
    if (ownerLocks.get(owner) === tail) ownerLocks.delete(owner);
  });
  return next;
}

async function ownerDir(owner) {
  if (!ownerOk(owner)) return null;
  const root = uploadRoot();
  const dir = path.join(root, owner);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(root, 0o700);
  await fs.chmod(dir, 0o700);
  return dir;
}

async function ensureVocabRoot() {
  const root = vocabRoot();
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  await fs.chmod(root, 0o700);
  return root;
}

function parseVocabHeader(head, totalSize) {
  if (head.length < 12 || !head.subarray(0, 8).equals(VOCAB_MAGIC)) return null;
  const metaLen = head.readUInt32BE(8);
  if (metaLen < 2 || metaLen > MAX_META_BYTES || 12 + metaLen >= totalSize) return null;
  return metaLen;
}

function parseVocabMeta(metaBuf, totalSize, metaLen) {
  const meta = JSON.parse(metaBuf.toString('utf8'));
  if (!meta || typeof meta !== 'object' || !uuidOk(meta.imageId) || !ALLOWED_MIMES.has(meta.mime)) return null;
  if (!Number.isInteger(meta.size) || meta.size < 1 || meta.size > MAX_FILE) return null;
  if (12 + metaLen + meta.size !== totalSize) return null;
  return meta;
}

async function readStagedUpload(owner, imageId, kind) {
  try {
    const dir = path.join(uploadRoot(), owner);
    const metaPath = path.join(dir, `${imageId}.json`);
    const stat = await fs.stat(metaPath);
    if (Date.now() - stat.mtimeMs > TTL_MS) {
      await fs.rm(path.join(dir, `${imageId}.bin`), { force: true });
      await fs.rm(metaPath, { force: true });
      return null;
    }
    const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    if (meta.kind !== kind || !ALLOWED_MIMES.has(meta.mime)) return null;
    const buf = await fs.readFile(path.join(dir, `${imageId}.bin`));
    if (!buf.length || buf.length > MAX_FILE) return null;
    return { buf, mime: meta.mime };
  } catch {
    return null;
  }
}

async function readDurableVocabulary(owner, expectedId) {
  try {
    const raw = await fs.readFile(vocabFilePath(owner));
    const metaLen = parseVocabHeader(raw, raw.length);
    if (!metaLen) return null;
    const meta = parseVocabMeta(raw.subarray(12, 12 + metaLen), raw.length, metaLen);
    if (!meta || meta.imageId !== expectedId) return null;
    return { buf: raw.subarray(12 + metaLen), mime: meta.mime };
  } catch {
    return null;
  }
}

async function cleanupOwnerVocabTemps(owner) {
  const root = vocabRoot();
  const prefix = `.${owner}.`;
  const now = Date.now();
  let names;
  try { names = await fs.readdir(root); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.tmp')) continue;
    const p = path.join(root, name);
    try {
      const stat = await fs.stat(p);
      if (now - stat.mtimeMs > ORPHAN_BIN_TTL_MS) await fs.rm(p, { force: true });
    } catch {}
  }
}

export async function stageIeltsUpload(owner, kind, buf, mime) {
  if (!ownerOk(owner) || !['task', 'vocabulary'].includes(kind) || !Buffer.isBuffer(buf) || buf.length < 1 || buf.length > MAX_FILE || !ALLOWED_MIMES.has(mime)) {
    throw new Error('invalid_upload');
  }
  return withOwnerLock(owner, async () => {
    const dir = await ownerDir(owner);
    const now = Date.now();
    let names = await fs.readdir(dir);
    const liveIds = new Set();
    for (const name of names) {
      if (!STAGED_JSON_RE.test(name)) continue;
      const p = path.join(dir, name);
      try {
        const stat = await fs.stat(p);
        if (now - stat.mtimeMs > TTL_MS) {
          await fs.rm(path.join(dir, `${name.slice(0, -5)}.bin`), { force: true });
          await fs.rm(p, { force: true });
        } else {
          liveIds.add(name.slice(0, -5));
        }
      } catch {}
    }
    for (const name of names) {
      if (!STAGED_BIN_RE.test(name)) continue;
      const id = name.slice(0, -4);
      if (liveIds.has(id)) continue;
      const p = path.join(dir, name);
      try {
        try { await fs.access(path.join(dir, `${id}.json`)); continue; } catch {}
        const stat = await fs.stat(p);
        if (now - stat.mtimeMs > ORPHAN_BIN_TTL_MS) await fs.rm(p, { force: true });
      } catch {}
    }
    names = await fs.readdir(dir);
    let total = 0;
    let jsonCount = 0;
    for (const name of names) {
      if (STAGED_JSON_RE.test(name)) jsonCount++;
      else if (STAGED_BIN_RE.test(name)) {
        try { total += (await fs.stat(path.join(dir, name))).size; } catch {}
      }
    }
    if (jsonCount >= MAX_FILES || total + buf.length > MAX_TOTAL) throw new Error('upload_quota');
    const imageId = randomUUID();
    const base = path.join(dir, imageId);
    await fs.writeFile(`${base}.bin`, buf, { flag: 'wx', mode: 0o600 });
    try {
      await fs.chmod(`${base}.bin`, 0o600);
      await fs.writeFile(`${base}.json`, JSON.stringify({ kind, mime, createdAt: now }), { flag: 'wx', mode: 0o600 });
      await fs.chmod(`${base}.json`, 0o600);
    } catch (error) {
      await fs.rm(`${base}.bin`, { force: true }).catch(() => {});
      await fs.rm(`${base}.json`, { force: true }).catch(() => {});
      throw error;
    }
    return imageId;
  });
}

export async function readIeltsUpload(owner, imageId, kind) {
  if (!ownerOk(owner) || !uuidOk(imageId) || !['task', 'vocabulary'].includes(kind)) return null;
  if (kind === 'vocabulary') {
    const saved = await readDurableVocabulary(owner, imageId);
    if (saved) return saved;
  }
  return readStagedUpload(owner, imageId, kind);
}

export async function getSavedIeltsVocabularyId(owner) {
  if (!ownerOk(owner)) return null;
  let fh;
  try {
    fh = await fs.open(vocabFilePath(owner), 'r');
    const { size } = await fh.stat();
    if (size < 15 || size > 12 + MAX_META_BYTES + MAX_FILE) return null;
    const head = Buffer.alloc(12);
    const { bytesRead: headRead } = await fh.read(head, 0, 12, 0);
    const metaLen = headRead === 12 ? parseVocabHeader(head, size) : null;
    if (!metaLen) return null;
    const metaBuf = Buffer.alloc(metaLen);
    const { bytesRead: metaRead } = await fh.read(metaBuf, 0, metaLen, 12);
    if (metaRead !== metaLen) return null;
    const meta = parseVocabMeta(metaBuf, size, metaLen);
    return meta ? meta.imageId : null;
  } catch {
    return null;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

export async function saveIeltsVocabulary(owner, imageId) {
  if (!ownerOk(owner) || !uuidOk(imageId)) return false;
  return withOwnerLock(owner, async () => {
    const existingId = await getSavedIeltsVocabularyId(owner);
    if (existingId === imageId) return true;
    const staged = await readStagedUpload(owner, imageId, 'vocabulary');
    if (!staged) return false;
    const root = await ensureVocabRoot();
    await cleanupOwnerVocabTemps(owner);
    const metaBuf = Buffer.from(
      JSON.stringify({ imageId, mime: staged.mime, size: staged.buf.length, savedAt: Date.now() }),
      'utf8'
    );
    const header = Buffer.alloc(12);
    VOCAB_MAGIC.copy(header, 0);
    header.writeUInt32BE(metaBuf.length, 8);
    const tmpPath = path.join(root, `.${owner}.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmpPath, Buffer.concat([header, metaBuf, staged.buf]), { flag: 'wx', mode: 0o600 });
      await fs.chmod(tmpPath, 0o600);
      await fs.rename(tmpPath, vocabFilePath(owner));
    } catch (error) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw error;
    }
    return true;
  });
}

export async function clearIeltsVocabulary(owner) {
  if (!ownerOk(owner)) return;
  return withOwnerLock(owner, async () => {
    await fs.rm(vocabFilePath(owner), { force: true });
    await cleanupOwnerVocabTemps(owner);
  });
}
