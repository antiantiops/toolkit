import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'daily-attempt-'));
process.env.CACHE_DIR = dir;
const api = await import('../src/lib/daily-test.mjs');
test.after(() => rmSync(dir, { recursive: true, force: true }));
const quiz = Array.from({ length: 10 }, (_, i) => i < 4 ? ({ type: 'Từ vựng', prompt: `v${i}`, choices: ['a','b','c','d'], answer: i % 4, explanation: `secret${i}` }) : i < 7 ? ({ type: 'Đọc hiểu', prompt: `r${i}`, choices: ['a','b','c','d'], answer: 0, explanation: 'secret' }) : ({ type: 'Ngữ pháp', prompt: `g${i}`, chunks: ['one','two'], answer: [1,0], explanation: 'secret' }));
test('daily schedule and safe immutable one-shot persistence', () => {
  for (const day of ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12','2026-12-13']) {
    assert.equal(api.isExamDay(day), true, day);
  }
  assert.equal(api.isExamDay('2026-02-30'), false);
  const pinned = api.pinDailyAttempt('a', '2026-12-07', quiz);
  assert.equal(api.publicDailyAttempt(pinned).quiz[0].answer, undefined);
  assert.equal(api.publicDailyAttempt(pinned).quiz[0].explanation, undefined);
  assert.equal(api.submitDailyAttempt('a', '2026-12-07', [0,1,2,3,0,0,0,[0,0],[1,0],[1,0]]), null);
  const answers = [0,1,2,3,0,0,0,[1,0],[1,0],[1,0]];
  const first = api.submitDailyAttempt('a', '2026-12-07', answers);
  assert.equal(first.result.score, 10);
  assert.deepEqual(api.submitDailyAttempt('a', '2026-12-07', Array(10).fill(0)), first);
  assert.deepEqual(api.pinDailyAttempt('a', '2026-12-07', quiz.map(q => ({ ...q, prompt: 'changed' }))), first);
  assert.equal(api.dailyAttempt('b', '2026-12-07'), null);
  assert.equal(api.dailyAttempt('a', '2026-12-08'), null);
});
test('history includes inclusive ten-day boundary; pruning deletes only older days', () => {
  for (const day of ['2026-11-30','2026-12-01','2026-12-10','2026-12-11']) {
    api.pinDailyAttempt('h', day, quiz);
    api.submitDailyAttempt('h', day, [0,1,2,3,0,0,0,[1,0],[1,0],[1,0]]);
  }
  assert.deepEqual(api.dailyHistory('h', '2026-12-10').map(x => x.day), ['2026-12-01','2026-12-10']);
  api.pruneDailyAttempts('2026-12-10');
  assert.equal(api.dailyAttempt('h', '2026-11-30'), null);
  assert.ok(api.dailyAttempt('h', '2026-12-01'));
});
