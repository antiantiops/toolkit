import { NextResponse } from 'next/server';
import { cacheOwner } from '../session/owner';
import { readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { DEFAULT_BAND, parseTargetBand } from '../../../lib/ielts-speaking.mjs';

export const dynamic = 'force-dynamic';

const ALLOWED_ORIGINS = new Set(['https://english.nimtechnology.com']);
const MAX_BODY_BYTES = 1024;
const headers = { 'Cache-Control': 'private, no-store' };

function isCrossOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const reqOrigin = new URL(request.url).origin;
    if (origin === reqOrigin || ALLOWED_ORIGINS.has(origin)) return false;
  } catch {
    if (ALLOWED_ORIGINS.has(origin)) return false;
  }
  return true;
}

function file(owner) {
  return path.join(
    process.env.CACHE_DIR || path.join(os.tmpdir(), 'vocab_cache'),
    'ielts-speaking-preferences',
    `${owner}.json`
  );
}

function project(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const keys = Object.keys(data);
  if (keys.length !== 1 || keys[0] !== 'band') return null;
  if (data.band === null || data.band === undefined || data.band === '') return null;
  const parsed = parseTargetBand(data.band, null);
  if (!parsed.ok || parsed.value === null) return null;
  return { band: parsed.value.toFixed(1) };
}

async function readSmallJson(request) {
  const rawLength = request.headers.get('content-length');
  if (rawLength !== null) {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Dữ liệu gửi lên quá lớn' };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: 'Thiếu dữ liệu tùy chọn' };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'Dữ liệu gửi lên quá lớn' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Không đọc được dữ liệu gửi lên' };
  }
  try {
    return { ok: true, data: JSON.parse(Buffer.concat(chunks, total).toString('utf8')) };
  } catch {
    return { ok: false, status: 400, error: 'Tùy chọn không hợp lệ' };
  }
}

export async function GET(request) {
  const owner = cacheOwner(request);
  if (!owner) return NextResponse.json({ error: 'Cần đăng nhập qua Kong' }, { status: 401, headers });
  try {
    const parsed = project(JSON.parse(readFileSync(file(owner), 'utf8')));
    if (!parsed) return NextResponse.json({ error: 'Không đọc được tùy chọn đã lưu' }, { status: 500, headers });
    return NextResponse.json(parsed, { headers });
  } catch (e) {
    if (e.code === 'ENOENT') return NextResponse.json({ band: DEFAULT_BAND.toFixed(1) }, { headers });
    return NextResponse.json({ error: 'Không đọc được tùy chọn đã lưu' }, { status: 500, headers });
  }
}

export async function PUT(request) {
  const owner = cacheOwner(request);
  if (!owner) return NextResponse.json({ error: 'Cần đăng nhập qua Kong' }, { status: 401, headers });
  if (isCrossOrigin(request)) return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers });

  const body = await readSmallJson(request);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status, headers });

  const next = project(body.data);
  if (!next) {
    return NextResponse.json(
      { error: 'Target band không hợp lệ (chọn từ 3.5 đến 9.0 theo bước 0.5)' },
      { status: 400, headers }
    );
  }

  const target = file(owner);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    writeFileSync(temp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 });
    renameSync(temp, target);
    return NextResponse.json(next, { headers });
  } catch {
    try { unlinkSync(temp); } catch {}
    return NextResponse.json({ error: 'Không lưu được tùy chọn. Thử lại.' }, { status: 500, headers });
  }
}
