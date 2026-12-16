import assert from 'node:assert/strict';
import { progress, runPipeline, seedMissingVocabulary } from '../src/lib/vocabulary/pipeline.js';

const original = { word: 'intact', meaning: 'known', example: 'saved example' };
const saved = { word: 'saved', meaning: 'kept meaning', definition: 'kept definition', example: 'kept example' };
const missingA = { word: 'missing-a', meaning: '' };
const missingB = { word: 'missing-b', pending: true };
const job = seedMissingVocabulary({}, [original, missingA, saved, missingB]);
assert.deepEqual(job.entries.map(entry => entry.word), ['missing-a', 'missing-b']);
assert.deepEqual(job.batches.map(batch => batch.positions), [[1, 3]]);
assert.deepEqual(progress(job), { completed: 0, total: 2 });

let extractCalls = 0;
const persisted = [];
await runPipeline(job, {
  image: 'unused',
  call: async (input, options) => {
    if (options.stage === 'extract') extractCalls++;
    assert.match(input, /Input:/);
    const inputRows = JSON.parse(input.slice(input.indexOf('Input:') + 6));
    assert.deepEqual(inputRows.map(row => row.word), ['missing-a', 'missing-b']);
    return inputRows.map(row => ({ word: row.word, meaning: `meaning for ${row.word}` }));
  },
  persist: words => persisted.push(words.map(word => ({ ...word }))),
});
assert.equal(extractCalls, 0);
assert.deepEqual(job.words[0], original);
assert.equal(job.words[1].meaning, 'meaning for missing-a');
assert.equal(job.words[2].definition, 'kept definition');
assert.equal(job.words[2].example, 'kept example');
assert.equal(job.words[2].meaning, 'kept meaning');
assert.equal(job.words[3].meaning, 'meaning for missing-b');
assert.equal(job.status, 'completed');
assert.deepEqual(progress(job), { completed: 2, total: 2 });
assert.equal(persisted.length, 1);

const blank = seedMissingVocabulary({}, [{ word: 'blank', meaning: '' }]);
await runPipeline(blank, {
  image: 'unused',
  call: async () => [{ word: 'blank', meaning: '  ' }],
  persist: () => assert.fail('blank meaning must not persist'),
});
assert.equal(blank.status, 'partial');
assert.equal(blank.batches[0].status, 'failed');
assert.equal(blank.words[0].meaning, '');

const retry = { id: 'ocr-retry', entries: [], words: [], batches: [] };
let retryCalls = 0;
await runPipeline(retry, {
  image: 'image',
  call: async (_input, options) => {
    if (options.stage === 'extract' && retryCalls++ === 0) return [{ word: 'unclear', unclear: ['word'] }];
    if (options.stage === 'extract') return [{ word: 'readable', context: 'context' }];
    return [{ word: 'readable', meaning: 'clear meaning' }];
  },
  persist() {},
});
assert.equal(retry.status, 'failed');
assert.match(retry.error, /không đọc rõ/);
assert.deepEqual(retry.entries, []);
await runPipeline(retry, {
  image: 'image',
  call: async (_input, options) => {
    if (options.stage === 'extract') return [{ word: 'readable', context: 'context' }];
    return [{ word: 'readable', meaning: 'clear meaning' }];
  },
  persist() {},
});
assert.equal(retry.status, 'completed');
assert.equal(retry.words[0].meaning, 'clear meaning');
console.log('vocab missing retry: passed');
