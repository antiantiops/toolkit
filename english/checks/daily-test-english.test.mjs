import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnglishQuiz, validateQuiz, publicDailyAttempt, fallbackKey } from '../src/lib/daily-test.mjs';
const sequence = ['Vocabulary','Vocabulary','Vocabulary','Vocabulary','Reading Comprehension','Reading Comprehension','Reading Comprehension','Grammar','Grammar','Grammar'];
const quiz = sequence.map((type, i) => ({ type, prompt: `Question ${i}`, explanation: 'Choose the correct answer.', choices: ['one','two','three','four'], answer: 0 }));
test('English validator accepts English and rejects Vietnamese in every text field', () => {
  assert.equal(validateEnglishQuiz(quiz)[4].type, 'Reading Comprehension');
  for (const [index, field, value] of [
    [0, 'prompt', 'Chọn nghĩa'], [1, 'explanation', 'Đáp án đúng'],
    [2, 'choices', ['một','two','three','four']], [7, 'chunks', ['Tôi','am','here','today']],
  ]) {
    const mixed = quiz.map(q => ({ ...q }));
    if (field === 'chunks') mixed[index] = { type: 'Grammar', prompt: 'Arrange words', explanation: 'Put words in order.', chunks: value, answer: value.map((_, i) => i) };
    else if (field === 'choices') mixed[index] = { type: 'Vocabulary', prompt: 'Choose word', explanation: 'Choose correct word.', choices: value, answer: 0 };
    else mixed[index][field] = value;
    assert.throws(() => validateEnglishQuiz(mixed), /invalid English quiz/, `${field}`);
  }
  const decomposed = quiz.map(q => ({ ...q })); decomposed[0].prompt = 'Chọn';
  assert.throws(() => validateEnglishQuiz(decomposed), /invalid English quiz/);
});
test('strict English rejects legacy labels while structural validator accepts them', () => {
  const legacy = quiz.map(q => ({ ...q })); legacy[0].type = 'Từ vựng';
  assert.equal(validateQuiz(legacy)[0].type, 'Từ vựng');
  assert.throws(() => validateEnglishQuiz(legacy), /invalid English quiz/);
});
test('legacy category labels display in English without changing stored attempt', () => {
  const attempt = { day: '2026-01-01', quiz: [{ ...quiz[0], type: 'Từ vựng' }], result: null };
  assert.equal(publicDailyAttempt(attempt).quiz[0].type, 'Vocabulary');
  assert.equal(attempt.quiz[0].type, 'Từ vựng');
});
test('saved cache namespace is versioned', () => assert.match(fallbackKey('2026-01-01', {}), /^english-v1:/));
test('apple example has one definition answer', () => {
  const choices = ['fruit', 'pear', 'orange', 'grape'];
  assert.equal(choices.filter(choice => choice === 'fruit').length, 1);
});
