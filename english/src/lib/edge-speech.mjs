import { speechText } from './listening/speech-text.mjs';

const MAX_CHUNKS = 8;
const MAX_TOTAL_MS = 90000;
const MAX_CHUNK_CHARS = 100;
const HEADER = 0xfff348;
export class EdgeSpeechRecoveryError extends Error {}

function splitText(text, maxChunkChars, maxChunks) {
  const chunks = [];
  while (text.length > maxChunkChars) {
    const prefix = text.slice(0, maxChunkChars);
    const boundary = [...prefix.matchAll(/[,.;:!?](?=\s)|\s+(?=\S|$)/g)];
    const last = boundary.filter(m => /\S/.test(m[0])).at(-1) ?? boundary.at(-1);
    if (!last) throw new Error('Edge TTS segment exceeds safe limit');
    const end = last.index + last[0].length;
    chunks.push(text.slice(0, end));
    if (chunks.length >= maxChunks) throw new Error('Edge TTS segment count exceeds safe limit');
    text = text.slice(end);
  }
  if (text) chunks.push(text);
  if (chunks.length < 2 || chunks.length > maxChunks) throw new Error('Edge TTS segment count exceeds safe limit');
  return chunks;
}

function validEdgeMp3(data) {
  if (!data.length || data.length % 144) return false;
  for (let offset = 0; offset < data.length; offset += 144) {
    const h = data.readUInt32BE(offset);
    if ((h >>> 8) !== HEADER || (h & 0xc0) !== 0xc0) return false;
  }
  if (['Xing', 'Info', 'VBRI'].some(tag => data.subarray(0, 144).includes(tag))) return false;
  return true;
}

export async function edgeSpeech({ text, voice, call, maxChunkChars = MAX_CHUNK_CHARS, maxChunks = MAX_CHUNKS, totalMs = MAX_TOTAL_MS }) {
  const signal = AbortSignal.timeout(totalMs);
  const first = await call(speechText(text), voice, signal);
  if (first.status === 502 && first.headers.get('content-type')?.includes('application/json')) {
    const { error } = await first.json().catch(() => ({})) ?? {};
    const message = typeof error === 'string' ? error : error?.message;
    if (!/^Bing TTS failed: 413(?:\s|$)/.test(message ?? '')) return new Response(null, { status: 502 });
  } else if (first.status !== 413) return first;
  else await first.body?.cancel();
  try {
    const clips = [];
    for (const chunk of splitText(text, maxChunkChars, maxChunks)) {
      signal.throwIfAborted();
      const response = await call(speechText(chunk), voice, signal);
      if (!response.ok || !/^audio\/(mp3|mpeg)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel();
        throw new Error('Invalid chunk response');
      }
      const data = Buffer.from(await response.arrayBuffer());
      if (!validEdgeMp3(data)) throw new Error('Invalid MP3 profile');
      clips.push(data);
    }
    return new Response(Buffer.concat(clips), { headers: { 'Content-Type': 'audio/mpeg' } });
  } catch {
    throw new EdgeSpeechRecoveryError('Không tạo được giọng đọc cho toàn bộ đoạn dài');
  }
}
