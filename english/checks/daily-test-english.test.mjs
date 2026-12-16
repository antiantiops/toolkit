import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'daily-english-v2-'));
process.env.CACHE_DIR = dir;
const { validateEnglishQuiz, validateQuiz, pinDailyAttempt, submitDailyAttempt, publicDailyAttempt, dailyQuizKey, fallbackKey } = await import('../src/lib/daily-test.mjs');
test.after(() => rmSync(dir, { recursive: true, force: true }));

const directions = {
  definition: 'Choose the word that matches each definition.', synonym: 'Choose the synonym for each word.',
  antonym: 'Choose the antonym for each word.', complete: 'Choose the word that completes each definition.',
  bank: 'Complete each sentence with a word or phrase from the box. Use each option at most once. One option is extra.',
  grammar: 'Choose the phrase that best completes each sentence.',
};
const makeQuiz = (kind = 'definition') => Array.from({ length: 10 }, (_, i) => {
  const base = { version: 2, hard: i === 2 || i === 8, explanation: 'English explanation.' };
  if (i < 4) return { ...base, type: 'Vocabulary', kind, ...(kind === 'complete' ? { prompt: 'Triangle: A plane figure with three straight ____.', choices: ['sides', 'corners', 'circles', 'curves'], answer: 0 } : { prompt: `Vocabulary prompt ${i}`, choices: ['apple', 'pear', 'plum', 'lime'], answer: i }) };
  if (i < 7) return { ...base, type: 'Word Bank', kind: 'bank', prompt: `Complete sentence ${i}: ____`, ...(i === 4 ? { bank: ['apple', 'pear', 'plum', 'lime'] } : {}), answer: i - 4 };
  return { ...base, type: 'Grammar in Context', kind: 'grammar', prompt: 'She ____.', choices: ['is ready', 'are ready', 'be ready'], answer: 0 };
});

test('v2 round trips all four homogeneous modes and publishes three Directions without keys', () => {
  for (const kind of ['definition', 'synonym', 'antonym', 'complete']) {
    const quiz = makeQuiz(kind), validated = validateEnglishQuiz(quiz);
    assert.deepEqual(validateQuiz(validated), validated);
    const pinned = pinDailyAttempt(kind, '2026-12-15', validated);
    assert.ok(pinned.quiz.slice(0, 4).every(q => q.kind === kind));
    const hidden = publicDailyAttempt(pinned).quiz;
    assert.ok(hidden.every(q => q.directions === directions[q.kind] && !('answer' in q) && !('explanation' in q) && !('hard' in q)));
    assert.ok(hidden.slice(0, 4).every(q => q.choices.length === 4));
    assert.equal(hidden.filter(q => q.bank).length, 1);
    assert.ok(hidden.slice(7).every(q => q.choices.length === 3));
  }
});

test('v2 rejects incorrect count, order, variant, gap, word bank or English fields', () => {
  for (const [i, field, value] of [
    [0, 'hard', true], [0, 'kind', 'synonym'], [0, 'type', 'Word Bank'], [7, 'version', 1],
    [0, 'choices', ['a', 'b', 'c']], [4, 'bank', ['a', 'A', 'b', 'c']], [5, 'bank', []],
    [5, 'choices', []], [6, 'answer', 1], [7, 'choices', ['a', 'b', 'c', 'd']],
    [4, 'prompt', 'Five _____ underscores.'], [8, 'prompt', 'Two ____ gaps ____.'],
    [0, 'prompt', 'Chọn'], [1, 'explanation', 'Đáp án'], [2, 'choices', ['một', 'a', 'b', 'c']],
    [4, 'bank', ['một', 'pear', 'plum', 'lime']],
  ]) {
    const quiz = makeQuiz(); quiz[i][field] = value;
    assert.throws(() => validateEnglishQuiz(quiz), /invalid English quiz/, `${i}:${field}`);
  }
  const quiz = makeQuiz('complete'); quiz[0].choices[1] = 'two words';
  assert.throws(() => validateQuiz(quiz), /invalid quiz/);
});

test('v2 pins once, rejects malformed answers and repeated options, and grades selected indices', () => {
  assert.match(dailyQuizKey('2026-12-15'), /^english-v3:/);
  assert.match(fallbackKey('2026-12-15', {}), /^english-v3:/);
  const day = '2026-12-15', owner = 'text-learner', quiz = makeQuiz('complete');
  const pinned = pinDailyAttempt(owner, day, quiz);
  assert.deepEqual(pinDailyAttempt(owner, day, makeQuiz('antonym')), pinned);
  const answers = [0, 0, 0, 0, 0, 1, 2, 0, 0, 0];
  for (const [i, bad] of [[0, 'sides'], [0, 4], [0, 'two words'], [5, 0], [5, 4], [8, 3]]) {
    const invalid = [...answers]; invalid[i] = bad;
    assert.equal(submitDailyAttempt(owner, day, invalid), null);
  }
  const submitted = submitDailyAttempt(owner, day, answers);
  assert.deepEqual(submitted.result, { answers, score: 10 });
  assert.deepEqual(submitDailyAttempt(owner, day, []), submitted);
  const shown = publicDailyAttempt(submitted).quiz;
  assert.equal(shown.filter(q => q.hard).length, 2);
  assert.equal(shown[0].answer, 0);
  assert.equal(shown[0].explanation, quiz[0].explanation);
});

test('legacy categories and grammar chunks keep display mapping without mutating stored attempt', () => {
  const attempt = { day: '2026-01-01', quiz: [
    { type: 'Từ vựng', prompt: 'word', choices: ['a','b','c','d'], answer: 0 },
    { type: 'Ngữ pháp', prompt: 'Arrange sentence', chunks: ['She', 'is', 'ready'], answer: [0, 1, 2] },
  ], result: null };
  const shown = publicDailyAttempt(attempt);
  assert.equal(shown.quiz[0].type, 'Vocabulary');
  assert.equal(shown.quiz[1].type, 'Grammar');
  assert.deepEqual(shown.quiz[1].chunks, ['She', 'is', 'ready']);
  assert.equal(attempt.quiz[0].type, 'Từ vựng');
});

test('only pending typed quizzes are replaced; submitted text stays reviewable', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'daily-test', 'daily-test.sqlite'));
  const day = '2026-12-16', quiz = makeQuiz('complete');
  const old = quiz.map(({ choices, ...q }, i) => i < 4 ? { ...q, answer: 'sides' } : quiz[i]);
  const result = { answers: [...Array(4).fill('sides'), 0, 1, 2, 0, 0, 0], score: 10 };
  const insert = db.prepare('INSERT INTO daily_attempts VALUES(?,?,?,?)');
  insert.run('pending', day, JSON.stringify(old), null);
  insert.run('done', day, JSON.stringify(old), JSON.stringify(result));
  db.close();
  assert.deepEqual(pinDailyAttempt('pending', day, quiz).quiz, quiz);
  const done = publicDailyAttempt(pinDailyAttempt('done', day, quiz));
  assert.deepEqual(done.result, result);
  assert.equal(done.quiz[0].answer, 'sides');
  assert.equal(submitDailyAttempt('pending', day, [1,0,0,0,0,1,2,0,0,0]).result.score, 9);
});
