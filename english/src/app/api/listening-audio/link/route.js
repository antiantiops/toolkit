import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { cacheOwner } from '../../session/owner';
import { saveSession } from '../../session/storage';
import { history } from '../../session/listening-history';
import { normalizeTargetLang } from '../../../../lib/lookup/languages.mjs';

const AUDIO_DIR = process.env.LISTENING_AUDIO_DIR || path.join(process.env.CACHE_DIR || path.join(os.tmpdir(), 'vocab_cache'), 'listening-audio');
const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_REQ_BYTES = 4096;
const REQ_READ_TIMEOUT_MS = 10000;
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_CONCURRENT = 2;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 45000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MP4_BRANDS = new Set(['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'iso2', 'iso5', 'iso6', 'dash', 'qt  ', '3gp4', '3gp5']);
const INVALID_URL_MSG = 'Link audio không hợp lệ (chỉ hỗ trợ HTTP/HTTPS trực tiếp, không chứa cổng lạ hoặc thông tin đăng nhập)';
const PRIVATE_ADDR_MSG = 'Không hỗ trợ địa chỉ nội bộ hoặc riêng tư';
const headers = { 'Cache-Control': 'private, no-store' };
const inFlight = globalThis.listeningAudioLinkImports ||= { count: 0 };

const reply = (data, status = 200) => NextResponse.json(data, { status, headers });

function clean() {
  try {
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
    for (const name of fs.readdirSync(AUDIO_DIR)) {
      const file = path.join(AUDIO_DIR, name);
      if (Date.now() - fs.statSync(file).mtimeMs > TTL) fs.unlinkSync(file);
    }
  } catch {}
}

function stripBrackets(host) {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function isPublicIp(ip) {
  if (typeof ip !== 'string') return false;
  const cleanIp = stripBrackets(ip.trim()).toLowerCase();
  if (!cleanIp || cleanIp.includes('%')) return false;
  const fam = net.isIP(cleanIp);
  if (fam === 4) {
    const p = cleanIp.split('.').map(Number);
    if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    const [a, b, c] = p;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // 0/8, 10/8, 127/8, 224/4, 240/4
    if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10
    if (a === 169 && b === 254) return false; // 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // 192.0.0.0/24, 192.0.2.0/24
    if (a === 192 && b === 88 && c === 99) return false; // 192.88.99.0/24
    if (a === 192 && b === 168) return false; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15
    if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24
    if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24
    return true;
  }
  if (fam === 6) {
    const groups = parseIpv6Groups(cleanIp);
    if (!groups) return false;
    // Global unicast 2000::/3 only; rejects ::, ::1, ::ffff:0:0/96, 64:ff9b::/96, 100::/64, fc00::/7, fe80::/10, ff00::/8
    if ((groups[0] & 0xe000) !== 0x2000) return false;
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return false; // 2001:db8::/32
    if (groups[0] === 0x2001 && groups[1] === 0x0000) return false; // 2001:0::/32 (Teredo)
    if (groups[0] === 0x2001 && groups[1] === 0x0002 && groups[2] === 0x0000) return false; // 2001:2::/48
    if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0010) return false; // 2001:10::/28
    if (groups[0] === 0x2001 && (groups[1] & 0xfff0) === 0x0020) return false; // 2001:20::/28
    if (groups[0] === 0x2002) return false; // 2002::/16 (6to4)
    return true;
  }
  return false;
}

function parseIpv6Groups(ip) {
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || net.isIP(tok) !== 4) return null;
        const oct = tok.split('.').map(Number);
        out.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parseSide(halves[0]);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parseSide(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function parseDirectAudioUrl(raw) {
  if (typeof raw !== 'string') return { error: INVALID_URL_MSG, status: 400 };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return { error: INVALID_URL_MSG, status: 400 };
  let url;
  try { url = new URL(trimmed); } catch { return { error: INVALID_URL_MSG, status: 400 }; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: INVALID_URL_MSG, status: 400 };
  if (url.username || url.password) return { error: INVALID_URL_MSG, status: 400 };
  const validPort = !url.port || (url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80');
  if (!validPort) return { error: INVALID_URL_MSG, status: 400 };
  try { decodeURIComponent(url.pathname); } catch { return { error: INVALID_URL_MSG, status: 400 }; }

  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { error: PRIVATE_ADDR_MSG, status: 400 };
  }
  const bare = stripBrackets(host);
  if (net.isIP(bare)) {
    if (!isPublicIp(bare)) return { error: PRIVATE_ADDR_MSG, status: 400 };
  } else if (!host.includes('.')) {
    return { error: PRIVATE_ADDR_MSG, status: 400 };
  }
  return { url, bareHost: bare };
}

async function resolvePublicAddresses(bareHost) {
  const ipFam = net.isIP(bareHost);
  if (ipFam) {
    if (!isPublicIp(bareHost)) return { error: PRIVATE_ADDR_MSG, status: 400 };
    return { addresses: [{ address: bareHost, family: ipFam }], isIpLiteral: true };
  }
  let records;
  try {
    records = await dns.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    return { error: 'Không phân giải được tên miền của link audio', status: 502 };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { error: 'Không phân giải được tên miền của link audio', status: 502 };
  }
  for (const r of records) {
    if (!r?.address || !isPublicIp(r.address)) {
      return { error: PRIVATE_ADDR_MSG, status: 400 };
    }
  }
  const seen = new Set();
  const deduped = [];
  for (const r of records) {
    const cleanAddr = stripBrackets(r.address.trim()).toLowerCase();
    if (seen.has(cleanAddr)) continue;
    seen.add(cleanAddr);
    deduped.push({ address: cleanAddr, family: r.family || net.isIP(cleanAddr) });
  }
  // IPv4 before IPv6 so hosts without IPv6 egress connect immediately over IPv4
  deduped.sort((a, b) => a.family - b.family);
  return { addresses: deduped, isIpLiteral: false };
}

function detectAudioFormat(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return { mime: 'audio/mpeg', ext: 'mp3' };
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii');
    if (MP4_BRANDS.has(brand)) return { mime: 'audio/mp4', ext: 'm4a' };
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WAVE') {
    return { mime: 'audio/wav', ext: 'wav' };
  }
  if (bytes.subarray(0, 4).toString('ascii') === 'OggS') {
    return { mime: 'audio/ogg', ext: 'ogg' };
  }
  if (bytes.subarray(0, 4).toString('ascii') === 'fLaC') {
    return { mime: 'audio/flac', ext: 'flac' };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { mime: 'audio/webm', ext: 'webm' };
  }
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return { mime: 'audio/aac', ext: 'aac' };
  }
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x18) !== 0x08 && (bytes[1] & 0x06) !== 0x00) {
    return { mime: 'audio/mpeg', ext: 'mp3' };
  }
  return null;
}

function sanitizeAudioName(pathname, ext) {
  const seg = decodeURIComponent(String(pathname || '').split('/').pop() || '');
  const cleaned = seg.replace(/[\u0000-\u001f\u007f\\/]+/g, '_').replace(/^\.+/, '').trim().slice(0, 180);
  if (!cleaned) return `audio.${ext}`;
  return /\.(mp3|m4a|mp4|wav|ogg|opus|flac|webm|aac)$/i.test(cleaned) ? cleaned : `${cleaned}.${ext}`;
}

function makeHopError(error, status) {
  const err = new Error(error);
  err.httpStatus = status;
  return err;
}

function requestSingleHop(currentUrl, addresses, isIpLiteral, deadlineMs) {
  return new Promise((resolve, reject) => {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) return reject(makeHopError('Tải file audio quá thời gian', 502));
    const client = currentUrl.protocol === 'https:' ? https : http;
    let settled = false;
    let req;
    const finishErr = (msg, status = 502) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req?.destroy();
      reject(makeHopError(msg, status));
    };
    const timer = setTimeout(() => finishErr('Tải file audio quá thời gian', 502), remaining);

    const reqOpts = {
      protocol: currentUrl.protocol,
      hostname: stripBrackets(currentUrl.hostname),
      port: currentUrl.port ? Number(currentUrl.port) : (currentUrl.protocol === 'https:' ? 443 : 80),
      path: `${currentUrl.pathname}${currentUrl.search}`,
      method: 'GET',
      autoSelectFamily: true,
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'function') return opts(null, addresses[0].address, addresses[0].family);
        if (opts?.all) return cb(null, addresses);
        return cb(null, addresses[0].address, addresses[0].family);
      },
      headers: {
        Accept: 'audio/*, */*;q=0.5',
        'Accept-Encoding': 'identity',
      },
    };
    if (currentUrl.protocol === 'https:' && !isIpLiteral) {
      reqOpts.servername = currentUrl.hostname;
    }

    req = client.request(reqOpts, (res) => {
      const status = res.statusCode || 0;
      if (REDIRECT_STATUSES.has(status)) {
        res.resume();
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        return resolve({ redirectLocation: res.headers.location || null });
      }
      if (status !== 200) {
        res.resume();
        return finishErr(`Nguồn trả về HTTP ${status}`, 422);
      }
      const rawLen = res.headers['content-length'];
      if (rawLen !== undefined) {
        const len = Number(Array.isArray(rawLen) ? rawLen[0] : rawLen);
        if (Number.isFinite(len) && len > MAX_BYTES) {
          res.destroy();
          return finishErr('File audio vượt quá giới hạn 40 MB', 413);
        }
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (!buf.byteLength) return;
        total += buf.byteLength;
        if (total > MAX_BYTES) {
          res.destroy();
          return finishErr('File audio vượt quá giới hạn 40 MB', 413);
        }
        chunks.push(buf);
      });
      res.on('aborted', () => finishErr('Không đọc được dữ liệu từ link audio', 502));
      res.on('error', () => finishErr('Không đọc được dữ liệu từ link audio', 502));
      res.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!res.complete) return reject(makeHopError('Không đọc được dữ liệu từ link audio', 502));
        if (!total) return reject(makeHopError('Link không trả về dữ liệu audio', 422));
        resolve({ bytes: Buffer.concat(chunks, total) });
      });
    });
    req.on('error', () => finishErr(`Không kết nối được tới ${currentUrl.hostname}`, 502));
    req.end();
  });
}

async function fetchPublicAudio(initialParsed) {
  const deadlineMs = Date.now() + FETCH_TIMEOUT_MS;
  let current = initialParsed;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const resolved = await resolvePublicAddresses(current.bareHost);
    if (resolved.error) {
      const msg = hop === 0 ? resolved.error : 'Link chuyển hướng không hợp lệ hoặc trỏ tới địa chỉ nội bộ';
      return { error: msg, status: resolved.status };
    }
    let hopResult;
    try {
      hopResult = await requestSingleHop(current.url, resolved.addresses, resolved.isIpLiteral, deadlineMs);
    } catch (e) {
      return { error: e?.message || 'Không đọc được dữ liệu từ link audio', status: e?.httpStatus || 502 };
    }
    if (hopResult.bytes) {
      return { bytes: hopResult.bytes, finalUrl: current.url };
    }
    if (!hopResult.redirectLocation) {
      return { error: 'Link chuyển hướng không hợp lệ hoặc trỏ tới địa chỉ nội bộ', status: 400 };
    }
    if (hop === MAX_REDIRECTS) {
      return { error: 'Link chuyển hướng quá nhiều lần', status: 422 };
    }
    let nextRaw;
    try {
      nextRaw = new URL(hopResult.redirectLocation, current.url).toString();
    } catch {
      return { error: 'Link chuyển hướng không hợp lệ hoặc trỏ tới địa chỉ nội bộ', status: 400 };
    }
    const nextParsed = parseDirectAudioUrl(nextRaw);
    if (nextParsed.error) {
      return { error: 'Link chuyển hướng không hợp lệ hoặc trỏ tới địa chỉ nội bộ', status: 400 };
    }
    current = nextParsed;
  }
  return { error: 'Link chuyển hướng quá nhiều lần', status: 422 };
}

async function readBoundedStream(stream, maxBytes, timeoutMs, emptyStatus, emptyError, tooLargeError) {
  const reader = stream?.getReader?.();
  if (!reader) return { error: emptyError, status: emptyStatus };
  const chunks = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    reader.cancel(new DOMException('Read timed out', 'TimeoutError')).catch(() => {});
  }, timeoutMs);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { error: tooLargeError, status: 413 };
      }
      chunks.push(value);
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    if (timedOut) {
      const err = new Error('Read timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) {
    const err = new Error('Read timed out');
    err.name = 'TimeoutError';
    throw err;
  }
  if (!total) return { error: emptyError, status: emptyStatus };
  return { bytes: Buffer.concat(chunks, total) };
}

async function readBoundedRequestJson(request) {
  const rawLen = request.headers.get('content-length');
  if (rawLen !== null) {
    const len = Number(rawLen);
    if (Number.isFinite(len) && len > MAX_REQ_BYTES) {
      await request.body?.cancel?.().catch(() => {});
      return { error: 'Dữ liệu quá dài', status: 413 };
    }
  }
  const result = await readBoundedStream(
    request.body,
    MAX_REQ_BYTES,
    REQ_READ_TIMEOUT_MS,
    400,
    'Dữ liệu JSON không hợp lệ',
    'Dữ liệu quá dài'
  );
  if (result.error) return result;
  try {
    return { data: JSON.parse(result.bytes.toString('utf8')) };
  } catch {
    return { error: 'Dữ liệu JSON không hợp lệ', status: 400 };
  }
}

export async function POST(request) {
  const owner = cacheOwner(request);
  if (!owner) return reply({ error: 'Cần đăng nhập qua Kong' }, 401);
  const secFetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'cross-site') return reply({ error: 'Invalid origin' }, 403);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin && origin !== 'https://english.nimtechnology.com') {
    return reply({ error: 'Invalid origin' }, 403);
  }
  if (inFlight.count >= MAX_CONCURRENT) return reply({ error: 'Đang bận, thử lại sau' }, 429);
  inFlight.count++;
  try {
    clean();
    let reqBody;
    try {
      reqBody = await readBoundedRequestJson(request);
    } catch (e) {
      return reply({ error: e?.name === 'TimeoutError' ? 'Đọc yêu cầu quá thời gian' : 'Dữ liệu JSON không hợp lệ' }, e?.name === 'TimeoutError' ? 408 : 400);
    }
    if (reqBody.error) return reply({ error: reqBody.error }, reqBody.status);
    const body = reqBody.data;

    const targetLang = normalizeTargetLang(body?.targetLang);
    if (!targetLang) return reply({ error: 'Invalid targetLang' }, 400);
    const parsedUrl = parseDirectAudioUrl(body?.url);
    if (parsedUrl.error) return reply({ error: parsedUrl.error }, parsedUrl.status);

    const fetched = await fetchPublicAudio(parsedUrl);
    if (fetched.error) return reply({ error: fetched.error }, fetched.status);

    const bytes = fetched.bytes;
    const detected = detectAudioFormat(bytes);
    if (!detected) return reply({ error: 'Link không trả về file audio hợp lệ (MP3, M4A, WAV, OGG, FLAC, WebM)' }, 422);

    const audioId = randomUUID();
    const name = sanitizeAudioName(fetched.finalUrl.pathname, detected.ext);
    const audio = {
      id: audioId,
      name,
      type: detected.mime,
      size: bytes.length,
      playbackOnly: true,
      sourceHost: fetched.finalUrl.hostname.toLowerCase(),
    };
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
    fs.writeFileSync(path.join(AUDIO_DIR, `${owner}-${audioId}.${detected.ext}`), bytes);

    const lesson = { audio, result: null, playbackOnly: true, targetLang };
    saveSession(owner, { listening: lesson, listeningTargetLang: targetLang });
    const latest = history(owner).find(x => x.lesson?.audio?.id === audioId);
    const res = reply({ audio, playbackOnly: true, historyId: latest?.id || null, targetLang }, 200);
    res.cookies.set('vocab_sid', owner, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 86400 });
    return res;
  } catch {
    return reply({ error: 'Nhập link audio thất bại' }, 400);
  } finally {
    inFlight.count = Math.max(0, inFlight.count - 1);
  }
}
