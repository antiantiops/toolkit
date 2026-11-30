import { NextResponse } from 'next/server';
import { cacheOwner } from '../../session/owner';
import { stageIeltsUpload } from '../uploads.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const MAX_FILE = 5 * 1024 * 1024;
const MAX_BODY = MAX_FILE + 64 * 1024;
const ORIGIN = 'https://english.nimtechnology.com';
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (body, status) => NextResponse.json(body, { status, headers });

function detectMime(buf) {
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function POST(request) {
  const owner = cacheOwner(request);
  if (!owner) return reply({ error: 'Unauthorized' }, 401);
  const origin = request.headers.get('origin');
  if (origin && origin !== ORIGIN) return reply({ error: 'Invalid origin' }, 403);
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_BODY) return reply({ error: 'Upload too large' }, 413);
  const type = request.headers.get('content-type') || '';
  if (!/^multipart\/form-data\s*;\s*boundary=(?:"[^"]+"|[^;\s]+)\s*$/i.test(type)) return reply({ error: 'Invalid multipart request' }, 400);
  if (!request.body) return reply({ error: 'Missing body' }, 400);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); return reply({ error: 'Upload too large' }, 413); }
      chunks.push(Buffer.from(value));
    }
  } catch { return reply({ error: 'Invalid upload body' }, 400); }
  let form;
  try { form = await new Request(request.url, { method: 'POST', headers: { 'content-type': type }, body: Buffer.concat(chunks) }).formData(); }
  catch { return reply({ error: 'Invalid multipart request' }, 400); }
  const entries = [...form.entries()];
  if (entries.length !== 2 || !form.has('image') || !form.has('kind') || form.getAll('image').length !== 1 || form.getAll('kind').length !== 1) return reply({ error: 'Expected image and kind only' }, 400);
  const file = form.get('image');
  const kind = form.get('kind');
  if (!(file instanceof File) || typeof kind !== 'string' || !['task', 'vocabulary'].includes(kind)) return reply({ error: 'Invalid image or kind' }, 400);
  if (file.size < 1 || file.size > MAX_FILE) return reply({ error: 'Image must be 1 byte to 5 MiB' }, 413);
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = detectMime(buf);
  if (!mime || buf.length !== file.size || file.type.toLowerCase() !== mime) return reply({ error: 'Image MIME and content mismatch' }, 415);
  try {
    const imageId = await stageIeltsUpload(owner, kind, buf, mime);
    return reply({ imageId, kind }, 201);
  } catch (error) {
    if (error?.message === 'upload_quota') return reply({ error: 'Upload quota exceeded' }, 429);
    return reply({ error: 'Upload could not be saved' }, 500);
  }
}
