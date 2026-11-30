import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(resolve(__dirname, '../src/app/IeltsWriting.js'), 'utf8');

function extractBuildProgressSteps(src) {
  // ponytail: evaluate the pure helper directly from source to avoid bundler/JSX setup; switch to direct import if extracted to a .mjs helper.
  const match = src.match(/const buildProgressSteps = \(progress\) => \{[\s\S]*?\n\};/);
  assert.ok(match, 'buildProgressSteps helper must exist in src/app/IeltsWriting.js');
  return new Function(`${match[0]}\nreturn buildProgressSteps;`)();
}

const buildProgressSteps = extractBuildProgressSteps(SRC);

// 1. Null / invalid progress produces empty list (no checklist rendered).
assert.deepEqual(buildProgressSteps(null), []);
assert.deepEqual(buildProgressSteps({}), []);
assert.deepEqual(buildProgressSteps({ phase: 'unknown', hasNewVocabUpload: false }), []);

// 2. Without new vocab upload (including saved vocab reuse), step 2 is omitted.
assert.deepEqual(
  buildProgressSteps({ phase: 'uploadTask', hasNewVocabUpload: false, dedupComplete: false }),
  [
    { key: 'uploadTask', state: 'running' },
    { key: 'submitJob', state: 'waiting' },
    { key: 'generateGuide', state: 'waiting' },
  ]
);

// 3. With new vocab file, ordered 4-step sequence appears.
assert.deepEqual(
  buildProgressSteps({ phase: 'uploadVocab', hasNewVocabUpload: true, dedupComplete: false }),
  [
    { key: 'uploadTask', state: 'completed' },
    { key: 'uploadVocab', state: 'running' },
    { key: 'submitJob', state: 'waiting' },
    { key: 'generateGuide', state: 'waiting' },
  ]
);

assert.deepEqual(
  buildProgressSteps({ phase: 'submitJob', hasNewVocabUpload: true, dedupComplete: false }),
  [
    { key: 'uploadTask', state: 'completed' },
    { key: 'uploadVocab', state: 'completed' },
    { key: 'submitJob', state: 'running' },
    { key: 'generateGuide', state: 'waiting' },
  ]
);

// 4. After 202 running -> generateGuide; after 202 dedup complete -> checkResult.
assert.deepEqual(
  buildProgressSteps({ phase: 'generateGuide', hasNewVocabUpload: false, dedupComplete: false }),
  [
    { key: 'uploadTask', state: 'completed' },
    { key: 'submitJob', state: 'completed' },
    { key: 'generateGuide', state: 'running' },
  ]
);

assert.deepEqual(
  buildProgressSteps({ phase: 'checkResult', hasNewVocabUpload: false, dedupComplete: true }),
  [
    { key: 'uploadTask', state: 'completed' },
    { key: 'submitJob', state: 'completed' },
    { key: 'checkResult', state: 'running' },
  ]
);

// 5. Complete marks all steps completed; terminal error never marks failing/later steps as completed.
assert.deepEqual(
  buildProgressSteps({ phase: 'complete', hasNewVocabUpload: true, dedupComplete: false }),
  [
    { key: 'uploadTask', state: 'completed' },
    { key: 'uploadVocab', state: 'completed' },
    { key: 'submitJob', state: 'completed' },
    { key: 'generateGuide', state: 'completed' },
  ]
);

assert.deepEqual(
  buildProgressSteps({ phase: 'submitJob', hasNewVocabUpload: true, dedupComplete: false, failed: true }),
  [
    { key: 'uploadTask', state: 'completed' },
    { key: 'uploadVocab', state: 'completed' },
    { key: 'submitJob', state: 'failed' },
    { key: 'generateGuide', state: 'waiting' },
  ]
);

// 6. Source transition and render guards in IeltsWriting.js.
assert.ok(!SRC.includes('submitPhase'), 'legacy submitPhase state should be replaced by jobProgress');
assert.ok(
  SRC.includes('const hasNewVocabUpload = Boolean(activeVocabFile);'),
  'optional vocabulary upload step must depend only on a new activeVocabFile, not saved vocab id'
);

const idxTask = SRC.indexOf('phase: "uploadTask"');
const idxVocab = SRC.indexOf('updateProgress("uploadVocab")');
const idxSubmit = SRC.indexOf('updateProgress("submitJob")');
const idx202 = SRC.indexOf('if (res.status !== 202 || !data?.jobId || typeof data.jobId !== "string")');
const idxDedup = SRC.indexOf('const dedupComplete = data.status === "complete";');
const idxPollPhase = SRC.indexOf('updateProgress(pollPhase, { dedupComplete });');
const idxCompleteGuard = SRC.indexOf('if (pollData?.status === "complete" && pollData?.guide)');
const idxCompleteUpdate = SRC.indexOf('updateProgress("complete", { dedupComplete });');
const idxCatchFail = SRC.indexOf('setJobProgress((prev) => (prev ? { ...prev, reconnecting: false, failed: true } : null));');

assert.ok(idxTask > 0 && idxVocab > idxTask && idxSubmit > idxVocab, 'uploadTask -> uploadVocab -> submitJob order');
assert.ok(idx202 > idxSubmit && idxDedup > idx202 && idxPollPhase > idxDedup, 'generateGuide/checkResult only after 202 check');
assert.ok(idxCompleteGuard > idxPollPhase && idxCompleteUpdate > idxCompleteGuard, 'complete phase only after valid complete + guide');
assert.ok(idxCatchFail > idxCompleteUpdate, 'terminal error marks failed without completing active step');

// Transient polling errors toggle reconnecting and clear on healthy running poll.
const reconnectMatches = SRC.match(/updateProgress\(pollPhase, \{ dedupComplete, reconnecting: true \}\)/g) || [];
assert.equal(reconnectMatches.length, 2, 'network error and 5xx transient poll retry should set reconnecting: true');
assert.ok(
  SRC.includes('updateProgress(pollPhase, { dedupComplete, reconnecting: false });'),
  'successful running poll should clear reconnecting'
);

// Invalidation / targetLang reset clears progress.
const resetMatches = SRC.match(/setJobProgress\(null\);/g) || [];
assert.equal(resetMatches.length, 2, 'targetLang effect and invalidateResult should reset jobProgress');

// Accessible live status + visible checklist labels without percentages.
assert.ok(SRC.includes('role="status" aria-live="polite" aria-atomic="true"'), 'accessible polite live status region');
assert.ok(SRC.includes('aria-current={isRunning ? "step" : undefined}'), 'active step exposes aria-current="step"');
assert.ok(SRC.includes('vtext("Hoàn thành", "Completed")') && SRC.includes('vtext("Đang chờ", "Waiting")') && SRC.includes('vtext("Đang thực hiện", "Running")'), 'bilingual state labels');
assert.ok(SRC.includes('vtext("Đang kết nối lại...", "Reconnecting...")'), 'bilingual reconnecting label');

console.log('ielts-writing-progress check passed');
