import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureLesson, previousVietnamDate, readSources, saveQuiz, savedQuiz, validateQuiz } from '../src/lib/daily-test.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'daily-test-'));
process.env.CACHE_DIR = dir;
try {
  assert.equal(previousVietnamDate(new Date('2026-12-07T17:01:00Z')), '2026-12-07');
  assert.equal(previousVietnamDate(new Date('2026-12-07T16:59:00Z')), '2026-12-06');
  assert.equal(previousVietnamDate(new Date('2027-01-01T00:00:00+07:00')), '2026-12-31');
  const d = new Date('2026-12-07T17:01:00Z');
  captureLesson('alice', 'vocab', [{ word: 'apple', meaning: 'táo' }], d);
  captureLesson('alice', 'grammar', { title: 'Past', rules: [{ rule: 'Use the past form.', examples: [{ english: 'She went home.', attachment: 'do not retain' }] }], gPreview: 'do not retain' }, d);
  captureLesson('bob', 'vocab', [{ word: 'pending', pending: true }], d);
  assert.deepEqual(readSources('alice', '2026-12-08').grammar.rules[0].examples, ['She went home.']);
  assert.equal(readSources('alice', '2026-12-08').grammar.gPreview, undefined);
  assert.deepEqual(Object.keys(readSources('alice', '2026-12-08')).sort(), ['grammar', 'vocab']);
  assert.deepEqual(readSources('bob', '2026-12-08'), {});
  assert.deepEqual(readSources('alice', '2026-12-07'), {});
  const q = Array.from({ length: 10 }, (_, i) => ({ type: i < 4 ? 'Từ vựng' : i < 7 ? 'Đọc hiểu' : 'Ngữ pháp', prompt: 'Q', choices: ['a','b','c','d'], answer: 0, explanation: 'e', extra: 'stripped' }));
  const clean = validateQuiz(q);
  assert.equal(clean.length, 10);
  assert.equal('extra' in clean[0], false);
  assert.throws(() => validateQuiz(q.slice(1)));
  assert.throws(() => validateQuiz([{ ...q[0], choices: ['a', ' A ', 'c', 'd'] }, ...q.slice(1)]));
  assert.throws(() => validateQuiz([{ ...q[0], explanation: ' ' }, ...q.slice(1)]));
  assert.deepEqual(saveQuiz('alice', '2026-12-08', { questions: clean }), savedQuiz('alice', '2026-12-08'));
  assert.equal(savedQuiz('bob', '2026-12-08'), null);
  console.log('daily-test data checks passed');
} finally { rmSync(dir, { recursive: true, force: true }); }
