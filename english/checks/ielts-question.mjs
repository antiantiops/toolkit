import assert from 'node:assert/strict';
import { ieltsQuestion } from '../src/lib/ielts-question.mjs';

const prompt = 'It is said, “Not everything that is learned is contained in books.”\nCompare and contrast knowledge from experience and from books.\nIn your opinion, which source is more important? Why?\nGive reasons and examples.';
const guide = { taskType: 'Task 2', promptText: `Task 2\nYou should spend about 40 minutes on this task.\nWrite about the following topic:\n${prompt}\nWrite at least 250 words.`, requirements: ['So sánh kiến thức từ sách và trải nghiệm.'], paraphrases: [{ source: 'knowledge' }] };
const result = ieltsQuestion(guide);
assert.equal(result.text, prompt);
assert.equal(result.parts.map(p => p.text).join(''), prompt);
for (const color of ['amber', 'violet', 'blue', 'green', 'pink']) assert(result.parts.some(p => p.color === color));
assert(result.parts.some(p => p.color === 'green' && p.text === 'which source is more important?'));
assert.deepEqual(result.points, guide.requirements);
assert(guide.promptText.startsWith('Task 2\n'));
const letter = 'Write a letter to your manager.\nExplain why you need leave.\nDo not write any addresses.';
assert.equal(ieltsQuestion({ taskType: 'General Training Task 1', promptText: letter }).text, letter);
assert.equal(ieltsQuestion({ taskType: 'uncertain', promptText: 'Task 2\nWrite at least 250 words.' }).text, 'Task 2\nWrite at least 250 words.');
console.log('ielts-question: pass');
