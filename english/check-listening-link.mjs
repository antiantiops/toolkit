import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { normalizeTargetLang } from './src/lib/lookup/languages.mjs';

const appPath = (...parts) => new URL(path.posix.join('./', ...parts), import.meta.url);
const sampleBytes = Buffer.alloc(26 * 1024 * 1024);
sampleBytes.write('ID3', 0, 'ascii');
assert(sampleBytes.length > 25 * 1024 * 1024 && sampleBytes.length < 40 * 1024 * 1024, 'Sample MP3 between 25 MiB and 40 MiB');

const cohuyenBytes = Buffer.from('0000ftypM4A 00000000');
assert.equal(cohuyenBytes.subarray(4, 12).toString('ascii'), 'ftypM4A ', 'Cohuyen fixture is ftypM4A despite .mp3 URL');

function extractCode(relPath) {
  let code = fs.readFileSync(appPath(relPath), 'utf8');
  code = code.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\n?/gm, '');
  code = code.replace(/^export\s+async\s+function\s+/gm, 'async function ');
  code = code.replace(/^export\s+function\s+/gm, 'function ');
  code = code.replace(/^export\s+const\s+/gm, 'const ');
  return code;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'listening-link-check-'));
try {
  const prevCache = process.env.CACHE_DIR;
  const prevAudio = process.env.LISTENING_AUDIO_DIR;
  process.env.CACHE_DIR = tmpRoot;
  process.env.LISTENING_AUDIO_DIR = path.join(tmpRoot, 'listening-audio');

  const historyCode = extractCode('src/app/api/session/listening-history.js');
  const historyCtx = vm.createContext({
    fs,
    path,
    os,
    createHash,
    randomUUID: (() => {
      let n = 0;
      return () => `00000000-0000-4000-8000-00000000000${++n}`;
    })(),
    process,
    Date,
    JSON,
    Error,
  });
  vm.runInContext(historyCode, historyCtx);

  const storageSrc = fs.readFileSync(appPath('src/app/api/session/storage.js'), 'utf8')
    .replace("import {archiveListening} from './listening-history';", '')
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\n?/gm, '')
    .replace(/^export\s+function\s+/gm, 'function ')
    .replace(/^export\s+(?=const\s)/gm, '');
  const storageCtx = vm.createContext({
    fs,
    path,
    os,
    normalizeTargetLang,
    archiveListening: historyCtx.archiveListening,
    process,
    Date,
    JSON,
    Object,
    String,
  });
  vm.runInContext(storageSrc, storageCtx);

  const owner = 'account_' + 'a'.repeat(64);
  const otherOwner = 'account_' + 'b'.repeat(64);

  let currentOwner = owner;
  let uuidCounter = 0;
  let dnsStub = async () => [{ address: '93.184.216.34', family: 4 }];
  let httpHandler = () => ({ status: 200, headers: {}, chunks: [sampleBytes] });
  let networkCalls = [];

  function makeStubClient(proto) {
    return {
      request(opts, cb) {
        const req = new EventEmitter();
        req.destroyed = false;
        req.destroy = () => { req.destroyed = true; };
        req.end = () => {
          const seenLookup = { all: null, single: null };
          if (typeof opts.lookup === 'function') {
            opts.lookup(opts.hostname, { all: true }, (err, list) => {
              seenLookup.all = err ? { err } : list;
            });
            opts.lookup(opts.hostname, {}, (err, addr, fam) => {
              seenLookup.single = err ? { err } : { address: addr, family: fam };
            });
          }
          networkCalls.push({
            proto,
            hostname: opts.hostname,
            port: opts.port,
            path: opts.path,
            method: opts.method,
            servername: opts.servername,
            autoSelectFamily: opts.autoSelectFamily,
            headers: opts.headers,
            seenLookup,
          });
          queueMicrotask(() => {
            if (req.destroyed) return;
            const spec = httpHandler({ proto, opts, seenLookup });
            if (spec?.reqError) {
              req.emit('error', spec.reqError);
              return;
            }
            const res = new EventEmitter();
            res.statusCode = spec.status ?? 200;
            res.headers = spec.headers ?? {};
            res.complete = spec.complete !== undefined ? spec.complete : true;
            res.resume = () => {};
            res.destroy = () => { req.destroyed = true; };
            cb(res);
            queueMicrotask(() => {
              if (req.destroyed) return;
              for (const chunk of (spec.chunks || [])) {
                if (req.destroyed) return;
                res.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              }
              if (spec.aborted) {
                res.complete = false;
                res.emit('aborted');
              } else if (!req.destroyed) {
                res.emit('end');
              }
            });
          });
        };
        return req;
      },
    };
  }

  class FakeNextResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status || 200;
      this.headers = init.headers || {};
    }
    static json(data, init = {}) {
      const cookies = new Map();
      return {
        data,
        status: init.status || 200,
        headers: init.headers || {},
        cookies: { set: (k, v, o) => cookies.set(k, { value: v, ...o }), map: cookies },
      };
    }
  }

  const linkRouteCode = extractCode('src/app/api/listening-audio/link/route.js');
  const linkCtx = vm.createContext({
    NextResponse: FakeNextResponse,
    fs,
    path,
    os,
    http: makeStubClient('http:'),
    https: makeStubClient('https:'),
    dns: { lookup: (host, opts) => dnsStub(host, opts) },
    net,
    randomUUID: () => `11111111-1111-4111-8111-11111111110${++uuidCounter}`,
    cacheOwner: () => currentOwner,
    saveSession: storageCtx.saveSession,
    history: historyCtx.history,
    normalizeTargetLang,
    Buffer,
    URL,
    Number,
    Math,
    String,
    Array,
    Set,
    Date,
    JSON,
    Error,
    setTimeout,
    clearTimeout,
    DOMException,
    globalThis: {},
    process,
  });
  vm.runInContext(linkRouteCode, linkCtx);

  const fileRouteCode = extractCode('src/app/api/listening-audio/file/route.js');
  const fileCtx = vm.createContext({
    NextResponse: FakeNextResponse,
    history: historyCtx.history,
    cacheOwner: () => currentOwner,
    loadSession: storageCtx.loadSession,
    normalizeTargetLang,
    DEFAULT_LANGUAGE: 'vi',
    fs,
    path,
    os,
    URL,
    Number,
    Math,
    String,
    Date,
    process,
  });
  vm.runInContext(fileRouteCode, fileCtx);

  const makeStream = (chunks) => new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === 'string' ? Buffer.from(c) : c);
      controller.close();
    },
  });

  const mkReq = (body, { origin = 'https://english.nimtechnology.com', secFetchSite = 'same-origin', contentLength } = {}) => {
    let stream;
    let rawString = null;
    if (body instanceof ReadableStream) {
      stream = body;
    } else {
      rawString = typeof body === 'string' ? body : JSON.stringify(body);
      stream = makeStream([rawString]);
    }
    const headersMap = new Map([
      ['origin', origin],
      ['sec-fetch-site', secFetchSite],
    ]);
    if (contentLength !== undefined) {
      headersMap.set('content-length', String(contentLength));
    } else if (rawString !== null) {
      headersMap.set('content-length', String(Buffer.byteLength(rawString)));
    }
    return {
      url: 'https://english.nimtechnology.com/api/listening-audio/link',
      headers: { get: k => headersMap.get(k.toLowerCase()) ?? null },
      body: stream,
    };
  };

  // 1. Auth required before DNS/connect
  currentOwner = null;
  networkCalls = [];
  let dnsCalled = false;
  dnsStub = async () => { dnsCalled = true; return [{ address: '93.184.216.34', family: 4 }]; };
  assert.equal((await linkCtx.POST(mkReq({ url: 'https://ieltsextremes.com/wp-content/uploads/2020/09/book14test1.mp3', targetLang: 'vi' }))).status, 401);
  assert.equal(dnsCalled, false);
  assert.equal(networkCalls.length, 0);
  currentOwner = owner;

  // 2. Reject Sec-Fetch-Site cross-site
  const crossSiteRes = await linkCtx.POST(mkReq({ url: 'https://ieltsextremes.com/wp-content/uploads/2020/09/book14test1.mp3', targetLang: 'vi' }, { secFetchSite: 'cross-site' }));
  assert.equal(crossSiteRes.status, 403);

  // 3. Bounded request body (> 4096 via Content-Length and streamed -> 413)
  const bigReqHeader = await linkCtx.POST(mkReq(makeStream([Buffer.alloc(10)]), { contentLength: 5000 }));
  assert.equal(bigReqHeader.status, 413);
  const bigReqStream = await linkCtx.POST(mkReq(makeStream([Buffer.alloc(3000), Buffer.alloc(2000)]), { contentLength: undefined }));
  assert.equal(bigReqStream.status, 413);

  // 4. Reject invalid URLs & private/internal hosts/IPs (400 without DNS/connect)
  dnsCalled = false;
  networkCalls = [];
  for (const badUrl of [
    'ftp://cdn.example.org/a.mp3',
    'file:///etc/passwd',
    'https://user:pass@cdn.example.org/a.mp3',
    'https://cdn.example.org:8443/a.mp3',
    'http://cdn.example.org:8085/a.mp3',
    'https://cdn.example.org/a.mp3%80',
    'https://cdn.example.org/%E0%A4%A',
    'http://localhost/a.mp3',
    'https://sub.localhost/a.mp3',
    'https://printer.local/a.mp3',
    'http://service.internal/a.mp3',
    'http://9router/a.mp3',
    'http://127.0.0.1/a.mp3',
    'http://10.0.0.1/a.mp3',
    'http://172.16.0.1/a.mp3',
    'http://192.168.101.36/a.mp3',
    'http://100.64.0.1/a.mp3',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/a.mp3',
    'http://[fc00::1]/a.mp3',
    'http://[fe80::1]/a.mp3',
    'http://[::ffff:127.0.0.1]/a.mp3',
    'http://[::ffff:192.168.101.36]/a.mp3',
    'http://[64:ff9b::127.0.0.1]/a.mp3',
  ]) {
    const r = await linkCtx.POST(mkReq({ url: badUrl, targetLang: 'vi' }));
    assert.equal(r.status, 400, `Expected 400 for ${badUrl}, got ${r.status}`);
  }
  assert.equal(dnsCalled, false);
  assert.equal(networkCalls.length, 0);

  // 5. DNS SSRF protection: any private/mixed DNS result rejected 400 and NEVER connects
  for (const records of [
    [{ address: '127.0.0.1', family: 4 }],
    [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.8', family: 4 }],
    [{ address: '93.184.216.34', family: 4 }, { address: '::ffff:192.168.1.5', family: 6 }],
    [{ address: 'fe80::1', family: 6 }],
  ]) {
    networkCalls = [];
    dnsStub = async () => records;
    const r = await linkCtx.POST(mkReq({ url: 'https://ssrf.example.com/audio.mp3', targetLang: 'vi' }));
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'Không hỗ trợ địa chỉ nội bộ hoặc riêng tư');
    assert.equal(networkCalls.length, 0);
  }

  // 6. IP pinning & IPv4-first ordering + SNI servername
  networkCalls = [];
  dnsStub = async () => [
    { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    { address: '93.184.216.34', family: 4 },
    { address: '93.184.216.34', family: 4 },
  ];
  httpHandler = () => ({ status: 200, headers: { 'content-length': String(cohuyenBytes.length) }, chunks: [cohuyenBytes] });
  const pinRes = await linkCtx.POST(mkReq({ url: 'https://dualstack.example.org/track.mp3', targetLang: 'vi' }));
  assert.equal(pinRes.status, 200);
  assert.equal(networkCalls.length, 1);
  assert.equal(networkCalls[0].servername, 'dualstack.example.org');
  assert.equal(networkCalls[0].autoSelectFamily, true);
  assert.equal(networkCalls[0].headers.Accept, 'audio/*, */*;q=0.5');
  assert.equal(networkCalls[0].headers['Accept-Encoding'], 'identity');
  assert.deepEqual(JSON.parse(JSON.stringify(networkCalls[0].seenLookup.all)), [
    { address: '93.184.216.34', family: 4 },
    { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(networkCalls[0].seenLookup.single)), { address: '93.184.216.34', family: 4 });

  // 7. Safe redirects: public A -> public B succeeds (<=5 hops), redirect to private rejected 400 without connecting, >5 hops rejected 422
  networkCalls = [];
  dnsStub = async () => [{ address: '93.184.216.34', family: 4 }];
  let hopCount = 0;
  httpHandler = ({ opts }) => {
    hopCount++;
    if (opts.hostname === 'a.example.org') {
      return { status: 302, headers: { location: 'https://b.example.org/final/sound' }, chunks: [] };
    }
    return { status: 200, headers: { 'content-length': String(cohuyenBytes.length) }, chunks: [cohuyenBytes] };
  };
  const redirOk = await linkCtx.POST(mkReq({ url: 'https://a.example.org/start', targetLang: 'vi' }));
  assert.equal(redirOk.status, 200);
  assert.equal(hopCount, 2);
  assert.equal(redirOk.data.audio.sourceHost, 'b.example.org');
  assert.equal(redirOk.data.audio.name, 'sound.m4a');

  for (const evilLoc of ['http://127.0.0.1/secret', 'http://169.254.169.254/latest', 'http://localhost/admin']) {
    networkCalls = [];
    httpHandler = () => ({ status: 302, headers: { location: evilLoc }, chunks: [] });
    const badRedir = await linkCtx.POST(mkReq({ url: 'https://a.example.org/start', targetLang: 'vi' }));
    assert.equal(badRedir.status, 400);
    assert.equal(badRedir.data.error, 'Link chuyển hướng không hợp lệ hoặc trỏ tới địa chỉ nội bộ');
    assert.equal(networkCalls.length, 1); // Never connected to redirect target
  }

  networkCalls = [];
  httpHandler = () => ({ status: 302, headers: { location: 'https://loop.example.org/next' }, chunks: [] });
  const loopRes = await linkCtx.POST(mkReq({ url: 'https://loop.example.org/0', targetLang: 'vi' }));
  assert.equal(loopRes.status, 422);
  assert.equal(loopRes.data.error, 'Link chuyển hướng quá nhiều lần');
  assert.equal(networkCalls.length, 6);

  // 8. Bounds & error cases
  httpHandler = () => ({ status: 200, headers: {}, chunks: [] });
  const emptyRes = await linkCtx.POST(mkReq({ url: 'https://cdn.example.org/empty.mp3', targetLang: 'vi' }));
  assert.equal(emptyRes.status, 422);
  assert.equal(emptyRes.data.error, 'Link không trả về dữ liệu audio');

  httpHandler = () => ({ status: 200, headers: { 'content-length': String(40 * 1024 * 1024 + 1) }, chunks: [Buffer.from('ID3')] });
  const bigHeaderRes = await linkCtx.POST(mkReq({ url: 'https://cdn.example.org/big.mp3', targetLang: 'vi' }));
  assert.equal(bigHeaderRes.status, 413);

  httpHandler = () => ({ status: 200, headers: {}, chunks: [Buffer.alloc(21 * 1024 * 1024), Buffer.alloc(20 * 1024 * 1024)] });
  const bigStreamRes = await linkCtx.POST(mkReq({ url: 'https://cdn.example.org/stream-big.mp3', targetLang: 'vi' }));
  assert.equal(bigStreamRes.status, 413);

  httpHandler = () => ({ status: 200, headers: {}, chunks: [Buffer.from('<html>not audio</html>')] });
  const htmlRes = await linkCtx.POST(mkReq({ url: 'https://cdn.example.org/not-audio.mp3', targetLang: 'vi' }));
  assert.equal(htmlRes.status, 422);

  httpHandler = () => ({ status: 404, headers: {}, chunks: [] });
  const notFoundRes = await linkCtx.POST(mkReq({ url: 'https://cdn.example.org/missing.mp3', targetLang: 'vi' }));
  assert.equal(notFoundRes.status, 422);
  assert.equal(notFoundRes.data.error, 'Nguồn trả về HTTP 404');

  // 9. Mocked M4A payload via https://test.cohuyenielts.com/wp-content/uploads/2022/11/C14T4S3.mp3
  httpHandler = () => ({ status: 200, headers: { 'content-length': String(cohuyenBytes.length) }, chunks: [cohuyenBytes] });
  const cohuyenRes = await linkCtx.POST(mkReq({
    url: 'https://test.cohuyenielts.com/wp-content/uploads/2022/11/C14T4S3.mp3',
    targetLang: 'vi',
  }));
  assert.equal(cohuyenRes.status, 200);
  assert.equal(cohuyenRes.data.audio.type, 'audio/mp4');
  assert.equal(cohuyenRes.data.audio.name, 'C14T4S3.mp3');
  assert.equal(cohuyenRes.data.audio.sourceHost, 'test.cohuyenielts.com');
  assert.equal(cohuyenRes.data.audio.size, cohuyenBytes.length);
  const savedM4a = path.join(process.env.LISTENING_AUDIO_DIR, `${owner}-${cohuyenRes.data.audio.id}.m4a`);
  assert.equal(fs.existsSync(savedM4a), true, 'Saved file uses .m4a extension');

  const cohuyenHistory = historyCtx.history(owner).find(x => x.id === cohuyenRes.data.historyId);
  assert(cohuyenHistory, 'Cohuyen entry archived in history');
  assert.equal(cohuyenHistory.source, 'audio');
  assert.equal(cohuyenHistory.lesson.result, null);
  assert.equal(cohuyenHistory.lesson.playbackOnly, true);

  const cohuyenRange = await fileCtx.GET({
    url: `https://english.nimtechnology.com/api/listening-audio/file?targetLang=vi&history=${cohuyenRes.data.historyId}`,
    headers: { get: k => (k.toLowerCase() === 'range' ? 'bytes=0-15' : null) },
  });
  assert.equal(cohuyenRange.status, 206);
  assert.equal(cohuyenRange.headers['Content-Type'], 'audio/mp4');
  assert.equal(cohuyenRange.headers['Content-Range'], `bytes 0-15/${cohuyenBytes.length}`);
  assert(Buffer.from(cohuyenRange.body).equals(cohuyenBytes.subarray(0, 16)));

  currentOwner = otherOwner;
  const otherRes = await fileCtx.GET({
    url: `https://english.nimtechnology.com/api/listening-audio/file?targetLang=vi&history=${cohuyenRes.data.historyId}`,
    headers: { get: () => null },
  });
  assert.equal(otherRes.status, 404);
  currentOwner = owner;

  // 10. Mocked MP3 payload via ieltsextremes.com
  httpHandler = () => ({ status: 200, headers: { 'content-length': String(sampleBytes.length) }, chunks: [sampleBytes] });
  const ieltsRes = await linkCtx.POST(mkReq({
    url: 'https://ieltsextremes.com/wp-content/uploads/2020/09/book14test1.mp3?dl=1',
    targetLang: 'vi',
  }));
  assert.equal(ieltsRes.status, 200);
  assert.equal(ieltsRes.data.audio.type, 'audio/mpeg');
  assert.equal(ieltsRes.data.audio.name, 'book14test1.mp3');
  assert.equal(ieltsRes.data.audio.sourceHost, 'ieltsextremes.com');
  assert.equal(fs.existsSync(path.join(process.env.LISTENING_AUDIO_DIR, `${owner}-${ieltsRes.data.audio.id}.mp3`)), true);

  const ieltsRange = await fileCtx.GET({
    url: `https://english.nimtechnology.com/api/listening-audio/file?targetLang=vi&history=${ieltsRes.data.historyId}`,
    headers: { get: k => (k.toLowerCase() === 'range' ? 'bytes=0-15' : null) },
  });
  assert.equal(ieltsRange.status, 206);
  assert.equal(ieltsRange.headers['Content-Type'], 'audio/mpeg');
  assert(Buffer.from(ieltsRange.body).equals(sampleBytes.subarray(0, 16)));

  // 11. Additional magic-byte formats + extensionless URL naming
  const synthFormats = [
    { name: 'wav', bytes: Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), mime: 'audio/wav', ext: 'wav' },
    { name: 'ogg', bytes: Buffer.from('OggS\x00\x02\x00\x00\x00\x00\x00\x00'), mime: 'audio/ogg', ext: 'ogg' },
    { name: 'flac', bytes: Buffer.from('fLaC\x00\x00\x00\x22\x10\x00\x10\x00'), mime: 'audio/flac', ext: 'flac' },
    { name: 'webm', bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]), mime: 'audio/webm', ext: 'webm' },
  ];
  for (const fmt of synthFormats) {
    httpHandler = () => ({ status: 200, headers: {}, chunks: [fmt.bytes] });
    const r = await linkCtx.POST(mkReq({ url: 'https://cdn.example.org/track?id=42', targetLang: 'vi' }));
    assert.equal(r.status, 200, `Expected 200 for ${fmt.name}`);
    assert.equal(r.data.audio.type, fmt.mime);
    assert.equal(r.data.audio.name, `track.${fmt.ext}`);
    assert.equal(fs.existsSync(path.join(process.env.LISTENING_AUDIO_DIR, `${owner}-${r.data.audio.id}.${fmt.ext}`)), true);
  }

  // 12. Verify Next route has ONLY POST exported
  const routeRaw = fs.readFileSync(appPath('src/app/api/listening-audio/link/route.js'), 'utf8');
  const exportMatches = [...routeRaw.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([a-zA-Z0-9_$]+)/g)].map(m => m[1]);
  assert.deepEqual(exportMatches, ['POST'], 'Only export POST from Next.js route file');

  // 13. UI / translation contract assertion
  const uiSrc = fs.readFileSync(appPath('src/app/ListeningAudio.js'), 'utf8');
  assert.equal(uiSrc.includes('ieltsextremes.com'), false, 'ListeningAudio.js must not mention ieltsextremes.com');
  assert.equal(uiSrc.includes('id="listening-mp3-url"'), true, 'ListeningAudio.js preserves id="listening-mp3-url"');
  const langSrc = fs.readFileSync(appPath('src/lib/lookup/ui-language.mjs'), 'utf8');
  const requiredKeys = [
    'Đang tải file audio từ link…',
    'Nhập link audio trực tiếp (chỉ phát, chưa có transcript)',
    'Hỗ trợ mọi link audio công khai trực tiếp (MP3, M4A, WAV, OGG, FLAC, WebM · tối đa 40 MB).',
    'Tải link audio',
  ];
  for (const key of requiredKeys) {
    assert.equal(uiSrc.includes(key), true, `ListeningAudio.js missing key: ${key}`);
    const match = langSrc.match(new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}":\\s*(\\{[^\\n]+\\})`));
    assert(match, `ui-language.mjs missing translation key: ${key}`);
    const obj = JSON.parse(match[1]);
    for (const loc of ['en', 'ja', 'ko', 'zh-TW']) {
      assert(typeof obj[loc] === 'string' && obj[loc].length > 0, `Missing ${loc} translation for ${key}`);
    }
  }

  if (prevCache === undefined) delete process.env.CACHE_DIR; else process.env.CACHE_DIR = prevCache;
  if (prevAudio === undefined) delete process.env.LISTENING_AUDIO_DIR; else process.env.LISTENING_AUDIO_DIR = prevAudio;
  console.log('PASS check-listening-link.mjs: SSRF IP/DNS/redirect pinning, M4A/MP3/WAV/OGG/FLAC/WebM sniffing, UI/i18n contract, exports verified.');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
