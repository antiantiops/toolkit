import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeTargetLang } from '../../../lib/lookup/languages.mjs';

export const IELTS_GUIDE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ORPHAN_TMP_TTL_MS = 5 * 60 * 1000;
const MAX_CLEANUP_SCAN = 200;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_KINDS = new Set(['task', 'vocabulary']);
const OWNER_RE = /^account_[a-f0-9]{64}$/;
const LOCALE_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SNAPSHOT_BIN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:task|vocabulary)\.bin$/i;
const TMP_FILE_RE = /^\..+\.tmp$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ponytail: single-process per-(owner,locale) lock queue; replace with distributed lock or shared object store if horizontally scaled.
const scopeLocks = new Map();

function withScopeLock(owner, locale, fn) {
  const key = `${owner}:${locale}`;
  const prev = scopeLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.then(() => {}, () => {});
  scopeLocks.set(key, tail);
  tail.finally(() => {
    if (scopeLocks.get(key) === tail) scopeLocks.delete(key);
  });
  return next;
}

const ownerOk = (owner) => typeof owner === 'string' && OWNER_RE.test(owner);
const localeOk = (locale) => typeof locale === 'string' && LOCALE_RE.test(locale) && normalizeTargetLang(locale) === locale;
const uuidOk = (id) => typeof id === 'string' && UUID_RE.test(id);
export const isValidImageKind = (kind) => typeof kind === 'string' && ALLOWED_KINDS.has(kind);

const baseDir = () => process.env.CACHE_DIR || path.join(os.tmpdir(), 'vocab_cache');
const cacheRoot = () => path.join(baseDir(), 'ielts-writing-cache');
const ownerDirPath = (owner) => path.join(cacheRoot(), owner);
const localeDirPath = (owner, locale) => path.join(ownerDirPath(owner), locale);
const imageFilePath = (owner, locale, snapshotId, kind) =>
  path.join(localeDirPath(owner, locale), `${snapshotId}.${kind}.bin`);

export function detectImageMime(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function validateImagePayload(img) {
  if (!img || typeof img !== 'object') return null;
  const buf = Buffer.isBuffer(img.buf) ? img.buf : (img.buf instanceof Uint8Array ? Buffer.from(img.buf) : null);
  if (!buf || buf.length < 1 || buf.length > MAX_IMAGE_BYTES) return null;
  if (typeof img.mime !== 'string' || !ALLOWED_MIMES.has(img.mime)) return null;
  if (detectImageMime(buf) !== img.mime) return null;
  return { buf, mime: img.mime };
}

async function ensurePrivateLocaleDir(owner, locale) {
  const root = cacheRoot();
  const oDir = ownerDirPath(owner);
  const lDir = localeDirPath(owner, locale);
  await fs.mkdir(lDir, { recursive: true, mode: 0o700 });
  await fs.chmod(root, 0o700);
  await fs.chmod(oDir, 0o700);
  await fs.chmod(lDir, 0o700);
  return lDir;
}

async function writeAtomicFile(dir, finalName, buf) {
  const tmpPath = path.join(dir, `.${finalName}.${randomUUID()}.tmp`);
  const finalPath = path.join(dir, finalName);
  try {
    await fs.writeFile(tmpPath, buf, { flag: 'wx', mode: 0o600 });
    await fs.chmod(tmpPath, 0o600);
    await fs.rename(tmpPath, finalPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

export function isGuideExpired(guide, now = Date.now()) {
  if (!guide || typeof guide !== 'object') return true;
  if (guide._expiresAt !== undefined) {
    return typeof guide._expiresAt !== 'number' || !Number.isFinite(guide._expiresAt) || now >= guide._expiresAt;
  }
  if (guide._cachedImages !== undefined) {
    const exp = guide._cachedImages?.expiresAt;
    return typeof exp !== 'number' || !Number.isFinite(exp) || now >= exp;
  }
  return false;
}

export function stripInternalGuideFields(guide) {
  if (!guide || typeof guide !== 'object') return null;
  const { personalization: _personalization, _expiresAt: _expiresAt, _cachedImages: _cachedImages, ...publicGuide } = guide;
  return publicGuide;
}

export function extractCachedSnapshotId(guide) {
  const id = guide?._cachedImages?.id;
  return uuidOk(id) ? id : null;
}

export function resolveCachedImageEntry(guide, kind, now = Date.now()) {
  if (!guide || typeof guide !== 'object' || !guide.readable || guide.taskType === 'uncertain') return null;
  if (!isValidImageKind(kind) || isGuideExpired(guide, now)) return null;
  const ref = guide._cachedImages;
  if (!ref || typeof ref !== 'object' || !uuidOk(ref.id)) return null;
  if (typeof ref.expiresAt !== 'number' || !Number.isFinite(ref.expiresAt) || now >= ref.expiresAt) return null;
  const entry = ref[kind];
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.mime !== 'string' || !ALLOWED_MIMES.has(entry.mime)) return null;
  if (!Number.isInteger(entry.size) || entry.size < 1 || entry.size > MAX_IMAGE_BYTES) return null;
  return { id: ref.id, mime: entry.mime, size: entry.size, expiresAt: ref.expiresAt };
}

export async function writeCachedImageSnapshot(owner, locale, { task, vocabulary = null, expiresAt }) {
  if (!ownerOk(owner) || !localeOk(locale)) throw new Error('invalid_cache_scope');
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= 0) throw new Error('invalid_expiry');
  const validTask = validateImagePayload(task);
  if (!validTask) throw new Error('invalid_task_image');
  const validVocab = vocabulary ? validateImagePayload(vocabulary) : null;
  if (vocabulary && !validVocab) throw new Error('invalid_vocabulary_image');

  return withScopeLock(owner, locale, async () => {
    const dir = await ensurePrivateLocaleDir(owner, locale);
    const id = randomUUID();
    const taskName = `${id}.task.bin`;
    const vocabName = `${id}.vocabulary.bin`;
    await writeAtomicFile(dir, taskName, validTask.buf);
    if (validVocab) {
      try {
        await writeAtomicFile(dir, vocabName, validVocab.buf);
      } catch (err) {
        await fs.rm(path.join(dir, taskName), { force: true }).catch(() => {});
        throw err;
      }
    }
    return {
      id,
      expiresAt,
      task: { mime: validTask.mime, size: validTask.buf.length },
      vocabulary: validVocab ? { mime: validVocab.mime, size: validVocab.buf.length } : null,
    };
  });
}

export async function readCachedIeltsImage(owner, locale, snapshotId, kind, expectedMime, expectedSize) {
  if (!ownerOk(owner) || !localeOk(locale) || !uuidOk(snapshotId) || !isValidImageKind(kind)) return null;
  if (typeof expectedMime !== 'string' || !ALLOWED_MIMES.has(expectedMime)) return null;
  if (expectedSize !== undefined && (!Number.isInteger(expectedSize) || expectedSize < 1 || expectedSize > MAX_IMAGE_BYTES)) return null;

  const filePath = imageFilePath(owner, locale, snapshotId, kind);
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    if (stat.size < 1 || stat.size > MAX_IMAGE_BYTES) return null;
    if (expectedSize !== undefined && stat.size !== expectedSize) return null;
    const buf = await fs.readFile(filePath);
    if (buf.length !== stat.size) return null;
    if (detectImageMime(buf) !== expectedMime) return null;
    return { buf, mime: expectedMime };
  } catch {
    return null;
  }
}

export async function cleanupCachedImageSnapshot(owner, locale, snapshotId) {
  if (!ownerOk(owner) || !localeOk(locale) || !uuidOk(snapshotId)) return;
  await withScopeLock(owner, locale, async () => {
    const dir = localeDirPath(owner, locale);
    await fs.rm(path.join(dir, `${snapshotId}.task.bin`), { force: true }).catch(() => {});
    await fs.rm(path.join(dir, `${snapshotId}.vocabulary.bin`), { force: true }).catch(() => {});
  });
}

export async function commitCleanupCachedImages(owner, locale, { activeId = null, prevId = null, now = Date.now() } = {}) {
  if (!ownerOk(owner) || !localeOk(locale)) return;
  const safeActive = uuidOk(activeId) ? activeId.toLowerCase() : null;
  const safePrev = uuidOk(prevId) ? prevId.toLowerCase() : null;
  await withScopeLock(owner, locale, async () => {
    const dir = localeDirPath(owner, locale);
    if (safePrev && safePrev !== safeActive) {
      await fs.rm(path.join(dir, `${prevId}.task.bin`), { force: true }).catch(() => {});
      await fs.rm(path.join(dir, `${prevId}.vocabulary.bin`), { force: true }).catch(() => {});
    }
    let names;
    try {
      names = await fs.readdir(dir);
    } catch {
      return;
    }
    const limit = Math.min(names.length, MAX_CLEANUP_SCAN);
    for (let i = 0; i < limit; i++) {
      const name = names[i];
      if (SNAPSHOT_BIN_RE.test(name)) {
        const fileId = name.slice(0, 36).toLowerCase();
        if (fileId !== safeActive) {
          await fs.rm(path.join(dir, name), { force: true }).catch(() => {});
        }
      } else if (TMP_FILE_RE.test(name)) {
        const p = path.join(dir, name);
        try {
          const stat = await fs.lstat(p);
          if (now - stat.mtimeMs > ORPHAN_TMP_TTL_MS) {
            await fs.rm(p, { force: true }).catch(() => {});
          }
        } catch {}
      }
    }
  });
}
