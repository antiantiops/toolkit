import assert from 'node:assert/strict';
import { compactRequirement, ieltsQuestion } from '../src/lib/ielts-question.mjs';

const prompt = 'It is said, “Not everything that is learned is contained in books.”\nCompare and contrast knowledge from experience and from books.\nIn your opinion, which source is more important? Why?\nGive reasons and examples.';
const guide = { taskType: 'Task 2', promptText: `Task 2\nYou should spend about 40 minutes on this task.\nWrite about the following topic:\n${prompt}\nWrite at least 250 words.`, requirements: ['So sánh kiến thức từ sách và trải nghiệm.'], paraphrases: [{ source: 'knowledge' }] };
const result = ieltsQuestion(guide);
assert.equal(result.text, prompt);
assert.equal(result.parts.map(p => p.text).join(''), prompt);
for (const color of ['amber', 'violet', 'blue', 'green', 'pink']) assert(result.parts.some(p => p.color === color));
assert(result.parts.some(p => p.color === 'green' && p.text === 'which source is more important?'));
const comparison = 'So sánh & đối chiếu: kiến thức từ kinh nghiệm và từ sách vở.';
const opinion = 'Nêu ý kiến: nguồn nào quan trọng hơn.';
const explanation = 'Giải thích: đưa ra lý do và ví dụ cụ thể.';
const expected = [comparison, opinion, explanation];
assert.deepEqual(result.points, expected);
assert(guide.promptText.startsWith('Task 2\n'));
const letter = 'Write a letter to your manager.\nExplain why you need leave.\nDo not write any addresses.';
assert.equal(ieltsQuestion({ taskType: 'General Training Task 1', promptText: letter }).text, letter);
assert.equal(ieltsQuestion({ taskType: 'uncertain', promptText: 'Task 2\nWrite at least 250 words.' }).text, 'Task 2\nWrite at least 250 words.');
assert.deepEqual(compactRequirement('So sánh & đối chiếu: kiến thức từ kinh nghiệm và từ sách vở.'), { label: 'So sánh & đối chiếu', color: 'violet', text: 'kiến thức từ kinh nghiệm và từ sách vở.', detail: '' });
assert.equal(compactRequirement('Nêu ý kiến: nguồn nào quan trọng hơn.').color, 'green');
assert.equal(compactRequirement('Bạn cần giải thích lý do và ví dụ.').color, 'pink');
const long = 'Nêu những ưu điểm và nhược điểm của việc đi làm ở nước ngoài đối với người lao động và gia đình của họ.';
assert.equal(compactRequirement(long).detail, long);
assert(compactRequirement(long).text.endsWith('…'));
const legacy = ['Trình bày: mở bài và kết luận.', comparison,  'Thảo luận: trình bày các luận điểm.', opinion, explanation, 'Trình bày: kết luận.'];
assert.deepEqual(ieltsQuestion({ ...guide, requirements: legacy }).points, expected);
assert.equal(legacy.length, 6);
assert.equal(ieltsQuestion({ taskType: 'General Training Task 1', promptText: letter, requirements: legacy }).points.length, 3);
for (const requirements of [[], [comparison], ['Trình bày: mở bài.', 'Thảo luận: cấu trúc.', 'Kết luận: tóm tắt.'], [explanation, opinion, comparison]]) {
  assert.deepEqual(ieltsQuestion({ ...guide, requirements }).points, expected);
}
const other = ieltsQuestion({ taskType: 'Task 2', promptText: 'Compare and contrast cities and villages. In your opinion, which place is better? Give reasons.', requirements: legacy });
assert.deepEqual(other.points, ['So sánh & đối chiếu: hai đối tượng được nêu trong đề.', 'Nêu ý kiến: trả lời câu hỏi quan điểm trong đề.', 'Giải thích: đưa ra lý do cụ thể.']);
assert.deepEqual(ieltsQuestion({ taskType: 'General Training Task 1', promptText: letter, requirements: [comparison] }).points, [comparison]);
console.log('ielts-question: pass');
