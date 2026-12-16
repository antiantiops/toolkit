// ponytail: bounded retries for transient failures; abort cancels requests and backoff.
export async function fetchWithRetry(url, options = {}, retries = 2, delay = 1000) {
  const { timeout: timeoutMs = 120000, signal, respectRetryAfter = false, ...init } = options;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let backoff = delay * 2 ** attempt;
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      const retryAfter = respectRetryAfter ? res.headers.get('Retry-After') : null;
      if (!([502, 503, 504].includes(res.status) || (respectRetryAfter && (res.status === 500 || (res.status === 429 && retryAfter)))) || attempt === retries) return res;
      if (retryAfter) {
        const wait = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
        if (wait > 15000 || (res.status === 429 && !Number.isFinite(wait))) return res;
        if (Number.isFinite(wait)) backoff = Math.max(backoff, wait);
      }
      await res.body?.cancel();
    } catch (err) {
      if (signal?.aborted) throw signal.reason;
      lastErr = new Error(`${err.message} [${init.method || "GET"} ${url}; attempt ${attempt + 1}/${retries + 1}; timeout ${timeoutMs}ms]`, { cause: err });
      if (attempt === retries) throw lastErr;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
    await new Promise((resolve, reject) => {
      const cleanup = () => signal?.removeEventListener('abort', cancel);
      const cancel = () => { clearTimeout(wait); cleanup(); reject(signal.reason); };
      const wait = setTimeout(() => { cleanup(); resolve(); }, backoff);
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
    });
  }
  throw lastErr;
}

export async function parseApiResponse(res) {
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error(`HTTP ${res.status}: response không phải JSON (${res.headers.get("content-type") || "unknown"}). ${res.redirected ? "Request bị redirect; kiểm tra phiên đăng nhập. " : ""}${text.slice(0, 500)}`);
  }
  if (!res.ok) {
    throw Object.assign(new Error(`HTTP ${res.status}: ${data?.error || data?.message || "API error"}${data?.requestId ? `\nRequest ID: ${data.requestId}` : ""}${data?.stage ? `\nStage: ${data.stage}` : ""}`), { status: res.status, code: data?.code });
  }
  if (!data || typeof data !== "object") throw new Error(`HTTP ${res.status}: JSON response rỗng hoặc sai kiểu`);
  return data;
}

export function formatErrorMessage(e) {
  if (!e) return "";
  const raw = `${e.name || "Error"}: ${e.message || String(e)}`;
  console.error("[client-api-error]", e);
  return raw + (/Failed to fetch|NetworkError/.test(raw)
    ? "\nTrình duyệt không cung cấp HTTP response. Chưa xác định được lỗi mạng, proxy hay đăng nhập."
    : "");
}

const SUPPORTED_LANG_CODES = ['vi', 'en', 'ja', 'ko', 'zh-TW'];
function validateLocale(raw) {
  if (raw === undefined || raw === null || raw === '') return 'vi';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return 'vi';
  const lower = trimmed.toLowerCase();
  for (const code of SUPPORTED_LANG_CODES) {
    if (code.toLowerCase() === lower) return code;
  }
  return null;
}

// Shared short-request polling; failed parts retain their job ID for explicit retry.
export async function pollLesson(mode, payload = {}, onProgress = () => {}) {
  const targetLang = validateLocale(payload.targetLang);
  if (!targetLang) throw new Error(`Invalid targetLang: ${payload.targetLang}`);
  const key = targetLang === 'vi' ? `${mode}-pending-job` : `${mode}-pending-job-${targetLang}`;
  const requestPayload = { ...payload, targetLang };
  let jobId = sessionStorage.getItem(key);
  if (!jobId) {
    const started = await parseApiResponse(await fetchWithRetry(`/api/${mode}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestPayload), timeout: 15000 }, 0));
    jobId = started.jobId;
    if (!jobId) throw new Error('Missing jobId');
    sessionStorage.setItem(key, jobId);
  }
  const deadline = Date.now() + (mode === "writing" ? 20 : 10) * 60 * 1000;
  const pollUrl = `/api/${mode}?jobId=${encodeURIComponent(jobId)}&targetLang=${encodeURIComponent(targetLang)}`;
  while (Date.now() < deadline) {
    let res;
    try {
      res = await fetchWithRetry(pollUrl, { timeout: 15000, cache: 'no-store' }, 2);
    } catch (e) {
      // ponytail: retain pending job through mobile disconnects; total deadline bounds recovery.
      onProgress({ stage: 'reconnecting', jobId });
      await new Promise(resolve => setTimeout(resolve, 5000));
      continue;
    }
    if (res.status === 404) sessionStorage.removeItem(key);
    const data = await parseApiResponse(res);
    onProgress(data);
    if (data.status === 'completed') { sessionStorage.removeItem(key); return data; }
    if (['failed', 'partial'].includes(data.status)) {
      sessionStorage.removeItem(key);
      const error = new Error(`${data.error}\nJob ID: ${jobId}\nStage: ${data.stage}`);
      error.jobId = jobId;
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  throw new Error(`Task still running; reload to resume. Job ID: ${jobId}`);
}
