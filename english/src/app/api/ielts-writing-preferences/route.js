import { NextResponse } from 'next/server';
import { cacheOwner } from '../session/owner';
import {
  getSavedIeltsVocabularyId,
  saveIeltsVocabulary,
  clearIeltsVocabulary,
} from '../ielts-writing/uploads.mjs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'private, no-store' };
const ORIGIN = 'https://english.nimtechnology.com';
const MAX_BODY_BYTES = 512 * 1024;
const STORY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LEGACY_FORMAT_ID = 'legacy';
const LEGACY_FORMAT_NAME = 'Format đã lưu';
const FORMAT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const BAND_RE = /^(?:|[0-8](?:\.5)?|9)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEFAULTS = {
  storyEnabled: false,
  story: '',
  formatEnabled: false,
  format: '',
  formats: [],
  band: '',
  vocabEnabled: false,
  vocabPrompt: '',
};

function file(owner) {
  return path.join(
    process.env.CACHE_DIR || path.join(os.tmpdir(), 'vocab_cache'),
    'ielts-writing-preferences',
    owner + '.json'
  );
}

function sidecarFile(owner, suffix) {
  if (suffix !== '.vocab-prompt' && suffix !== '.band' && suffix !== '.story') throw new Error('Invalid sidecar');
  return file(owner) + suffix;
}

async function readSidecar(owner, suffix) {
  try {
    return await fs.readFile(sidecarFile(owner, suffix), 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT') return null;
    throw e;
  }
}

async function saveSidecar(owner, suffix, value) {
  const target = sidecarFile(owner, suffix);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.writeFile(temp, value, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.chmod(temp, 0o600);
    await fs.rename(temp, target);
  } catch (e) {
    await fs.unlink(temp).catch(() => {});
    throw e;
  }
}

async function readStory(owner, existing) {
  const raw = await readSidecar(owner, '.story');
  if (raw === null) return existing;
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.storyEnabled !== 'boolean' ||
      typeof data.story !== 'string' || data.story.length > 3000 ||
      !(data.storySavedAt === null || (typeof data.storySavedAt === 'number' && Number.isFinite(data.storySavedAt) && data.storySavedAt >= 0))) {
    throw new Error('Invalid story preferences');
  }
  return { ...(existing ?? DEFAULTS), storyEnabled: data.storyEnabled, story: data.story, storySavedAt: data.storySavedAt };
}

function legacyFormats(format) {
  return format.trim() ? [{ id: LEGACY_FORMAT_ID, name: LEGACY_FORMAT_NAME, text: format }] : [];
}

function normalizeFormats(list) {
  if (!Array.isArray(list) || list.length > 20) return null;
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.text !== 'string') return null;
    const id = item.id.trim();
    const name = item.name.trim();
    if (!FORMAT_ID_RE.test(id) || seen.has(id)) return null;
    if (!name || name.length > 80) return null;
    if (!item.text.trim() || item.text.length > 2000) return null;
    seen.add(id);
    out.push({ id, name, text: item.text });
  }
  return out;
}

function isStoryExpired(story, storySavedAt, now) {
  if (!story) return false;
  if (typeof storySavedAt !== 'number' || !Number.isFinite(storySavedAt)) return true;
  return now - storySavedAt > STORY_TTL_MS;
}

function parseBase(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (
    typeof data.storyEnabled !== 'boolean' ||
    typeof data.story !== 'string' ||
    typeof data.formatEnabled !== 'boolean' ||
    typeof data.format !== 'string'
  ) {
    return null;
  }
  if (data.story.length > 3000 || data.format.length > 2000) return null;
  const out = {
    storyEnabled: data.storyEnabled,
    story: data.story,
    formatEnabled: data.formatEnabled,
    format: data.format,
  };
  if (data.formats !== undefined) {
    const formats = normalizeFormats(data.formats);
    if (!formats) return null;
    out.formats = formats;
  }
  if (data.band !== undefined) {
    if (typeof data.band !== 'string' || !BAND_RE.test(data.band)) return null;
    out.band = data.band;
  }
  if (data.vocabEnabled !== undefined) {
    if (typeof data.vocabEnabled !== 'boolean') return null;
    out.vocabEnabled = data.vocabEnabled;
  }
  if (data.vocabPrompt !== undefined) {
    if (typeof data.vocabPrompt !== 'string' || data.vocabPrompt.length > 2000) return null;
    out.vocabPrompt = data.vocabPrompt;
  }
  return out;
}

function parseInput(data) {
  const hasStoryEnabled = data && Object.hasOwn(data, 'storyEnabled');
  const hasStory = data && Object.hasOwn(data, 'story');
  if (hasStoryEnabled !== hasStory) return null;
  const base = parseBase(hasStory ? data : { ...data, storyEnabled: false, story: '' });
  if (!base) return null;
  if (data.vocabularyImageId !== undefined) {
    if (
      data.vocabularyImageId !== null &&
      (typeof data.vocabularyImageId !== 'string' || !UUID_RE.test(data.vocabularyImageId))
    ) {
      return null;
    }
    base.vocabularyImageId = data.vocabularyImageId;
  }
  return base;
}

function parseStored(data, fallbackMtimeMs) {
  const base = parseBase(data);
  if (!base) return null;
  let storySavedAt;
  if (data.storySavedAt === undefined) {
    storySavedAt = base.story
      ? (Number.isFinite(fallbackMtimeMs) && fallbackMtimeMs >= 0 ? fallbackMtimeMs : 0)
      : null;
  } else if (data.storySavedAt === null) {
    if (base.story) return null;
    storySavedAt = null;
  } else if (typeof data.storySavedAt === 'number' && Number.isFinite(data.storySavedAt) && data.storySavedAt >= 0) {
    storySavedAt = data.storySavedAt;
  } else {
    return null;
  }
  return {
    ...base,
    band: base.band ?? '',
    vocabEnabled: base.vocabEnabled ?? false,
    vocabPrompt: base.vocabPrompt ?? '',
    storySavedAt,
  };
}

async function readExistingPrefs(target) {
  let fh;
  try {
    fh = await fs.open(target, 'r');
    const stat = await fh.stat();
    if (stat.size > MAX_BODY_BYTES) throw new Error('Stored preferences too large');
    const raw = JSON.parse(await fh.readFile('utf8'));
    const parsed = parseStored(raw, stat.mtimeMs);
    if (!parsed) throw new Error('Invalid stored preferences');
    return parsed;
  } catch (e) {
    if (e?.code === 'ENOENT') return null;
    throw e;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

async function readBoundedJson(request) {
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return { error: 'too_large' };
  if (!request.body) return { error: 'invalid' };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return { error: 'too_large' };
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return { error: 'invalid' };
  }
  try {
    return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { error: 'invalid' };
  }
}

function toResponse(stored, now, vocabularyImageId) {
  const expired = isStoryExpired(stored.story, stored.storySavedAt, now);
  return {
    storyEnabled: expired ? false : stored.storyEnabled,
    story: expired ? '' : stored.story,
    formatEnabled: stored.formatEnabled,
    format: stored.format,
    formats: stored.formats ?? legacyFormats(stored.format),
    band: stored.band ?? '',
    vocabEnabled: stored.vocabEnabled ?? false,
    vocabPrompt: stored.vocabPrompt ?? '',
    vocabularyImageId: vocabularyImageId ?? null,
  };
}

export async function GET(request) {
  const owner = cacheOwner(request);
  if (!owner) return NextResponse.json({ error: 'Cần đăng nhập qua Kong' }, { status: 401, headers });
  try {
    const existing = await readExistingPrefs(file(owner));
    const story = await readStory(owner, existing);
    const vocabularyImageId = await getSavedIeltsVocabularyId(owner);
    const vocabPrompt = await readSidecar(owner, '.vocab-prompt');
    const band = await readSidecar(owner, '.band');
    if (!existing) {
      return NextResponse.json({ ...DEFAULTS, ...(story ? toResponse(story, Date.now(), vocabularyImageId) : {}), formats: [], band: band ?? DEFAULTS.band, vocabPrompt: vocabPrompt ?? DEFAULTS.vocabPrompt, vocabularyImageId }, { headers });
    }
    const response = toResponse(existing, Date.now(), vocabularyImageId);
    if (story) Object.assign(response, toResponse(story, Date.now(), vocabularyImageId));
    if (vocabPrompt !== null) response.vocabPrompt = vocabPrompt;
    if (band !== null) response.band = band;
    return NextResponse.json(response, { headers });
  } catch {
    return NextResponse.json({ error: 'Không đọc được tùy chọn đã lưu' }, { status: 500, headers });
  }
}

export async function PATCH(request) {
  const owner = cacheOwner(request);
  if (!owner) return NextResponse.json({ error: 'Cần đăng nhập qua Kong' }, { status: 401, headers });
  const origin = request.headers.get('origin');
  if (origin && origin !== ORIGIN) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers });
  }

  const body = await readBoundedJson(request);
  if (body.error === 'too_large') {
    return NextResponse.json({ error: 'Dữ liệu tùy chọn quá lớn' }, { status: 413, headers });
  }
  const p = body.data?.storyPreference;
  const isStory = body.data && typeof body.data === 'object' && !Array.isArray(body.data) && Object.keys(body.data).length === 1 &&
    p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).length === 2 &&
    typeof p.storyEnabled === 'boolean' && typeof p.story === 'string' && p.story.length <= 3000;
  if (body.error || !body.data || typeof body.data !== 'object' || Array.isArray(body.data)
      || Object.keys(body.data).length !== 1 || (!isStory &&
      !(Object.hasOwn(body.data, 'vocabPrompt') && typeof body.data.vocabPrompt === 'string' && body.data.vocabPrompt.length <= 2000) &&
      !(Object.hasOwn(body.data, 'band') && typeof body.data.band === 'string' && BAND_RE.test(body.data.band)))) {
    return NextResponse.json({ error: 'Tùy chọn không hợp lệ' }, { status: 400, headers });
  }

  try {
    if (isStory) {
      const now = Date.now();
      const previous = await readStory(owner, await readExistingPrefs(file(owner)));
      const p = body.data.storyPreference;
      const expired = previous ? isStoryExpired(previous.story, previous.storySavedAt, now) : false;
      const unchanged = !!previous && p.story === previous.story;
      const story = unchanged && expired && previous.story ? '' : p.story;
      const storyEnabled = unchanged && expired && previous.story ? false : p.storyEnabled;
      const storySavedAt = unchanged && expired && previous.story ? null : !story ? null : unchanged ? previous.storySavedAt : now;
      await saveSidecar(owner, '.story', JSON.stringify({ storyEnabled, story, storySavedAt }));
      return NextResponse.json({ storyPreference: { storyEnabled, story } }, { headers });
    }
    if (Object.hasOwn(body.data, 'band')) {
      await saveSidecar(owner, '.band', body.data.band);
      return NextResponse.json({ band: body.data.band }, { headers });
    }
    await saveSidecar(owner, '.vocab-prompt', body.data.vocabPrompt);
    return NextResponse.json({ vocabPrompt: body.data.vocabPrompt }, { headers });
  } catch {
    return NextResponse.json({ error: 'Không lưu được tùy chọn. Thử lại.' }, { status: 500, headers });
  }
}

export async function PUT(request) {
  const owner = cacheOwner(request);
  if (!owner) return NextResponse.json({ error: 'Cần đăng nhập qua Kong' }, { status: 401, headers });
  const origin = request.headers.get('origin');
  if (origin && origin !== ORIGIN) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers });
  }

  const body = await readBoundedJson(request);
  if (body.error === 'too_large') {
    return NextResponse.json({ error: 'Dữ liệu tùy chọn quá lớn' }, { status: 413, headers });
  }
  const next = body.error ? null : parseInput(body.data);
  if (!next) return NextResponse.json({ error: 'Tùy chọn không hợp lệ' }, { status: 400, headers });

  const target = file(owner);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    const legacy = await readExistingPrefs(target);
    const existing = legacy;
    const now = Date.now();
    const prevStory = existing?.story ?? '';
    const prevStorySavedAt = existing?.storySavedAt ?? null;
    const prevExpired = isStoryExpired(prevStory, prevStorySavedAt, now);

    let story = next.story;
    let storyEnabled = next.storyEnabled;
    let storySavedAt;
    if (!story) {
      storySavedAt = null;
    } else if (existing && story === prevStory) {
      if (prevExpired) {
        story = '';
        storyEnabled = false;
        storySavedAt = null;
      } else {
        storySavedAt = prevStorySavedAt;
      }
    } else {
      storySavedAt = now;
    }
    const storySidecar = await readSidecar(owner, '.story');
    if (storySidecar !== null || body.data.story === undefined) {
      story = legacy?.story ?? '';
      storyEnabled = legacy?.storyEnabled ?? false;
      storySavedAt = legacy?.storySavedAt ?? null;
    }

    const toStore = {
      storyEnabled,
      story,
      formatEnabled: next.formatEnabled,
      format: next.format,
      band: await readSidecar(owner, '.band') ?? (next.band !== undefined ? next.band : (existing?.band ?? '')),
      vocabEnabled: next.vocabEnabled !== undefined ? next.vocabEnabled : (existing?.vocabEnabled ?? false),
      vocabPrompt: await readSidecar(owner, '.vocab-prompt') ?? (next.vocabPrompt !== undefined ? next.vocabPrompt : (existing?.vocabPrompt ?? '')),
      storySavedAt,
    };
    const formats = next.formats !== undefined ? next.formats : existing?.formats;
    if (formats !== undefined) toStore.formats = formats;

    if (typeof next.vocabularyImageId === 'string') {
      const saved = await saveIeltsVocabulary(owner, next.vocabularyImageId);
      if (!saved) {
        return NextResponse.json({ error: 'Ảnh từ vựng không hợp lệ hoặc đã hết hạn' }, { status: 400, headers });
      }
    }

    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.writeFile(temp, JSON.stringify(toStore), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fs.chmod(temp, 0o600);
    await fs.rename(temp, target);

    if (next.vocabularyImageId === null) {
      await clearIeltsVocabulary(owner);
    }

    const vocabularyImageId = await getSavedIeltsVocabularyId(owner);
    const responseStory = await readStory(owner, toStore);
    return NextResponse.json(toResponse(responseStory, now, vocabularyImageId), { headers });
  } catch {
    await fs.unlink(temp).catch(() => {});
    return NextResponse.json({ error: 'Không lưu được tùy chọn. Thử lại.' }, { status: 500, headers });
  }
}
