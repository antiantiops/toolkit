const directions = [
  ['amber', /“[^”\n]+”|"[^"\n]+"/gi],
  ['violet', /\b(?:compare and contrast|compare|contrast|discuss both (?:views|sides)|discuss|summari[sz]e|describe|explain|outline)\b/gi],
  ['green', /\b(?:which [^?.\n]{1,120}\?|(?:to what extent do you (?:agree or disagree|agree)|do you agree or disagree|give your (?:own )?opinion|in your opinion)\b\??)/gi],
  ['pink', /\b(?:reasons?|examples?)\b/gi],
  ['blue', /\b(?:from|through) (?:personal )?experience\b|\bfrom (?:reading )?books\b|\badvantages and disadvantages\b/gi],
];

export function compactRequirement(point) {
  const clean = point.trim().replace(/^(?:Bạn (?:cần|phải)|Cần phải|Cần|Hãy)\s+/i, '').replace(/\s+/g, ' ');
  const match = clean.match(/^([^:]{1,45}):\s*(.+)$/);
  const action = match ? match[1] : clean.match(/^(So sánh(?:\s*(?:&|và)\s*đối chiếu)?|Nêu (?:ý kiến|quan điểm)|Giải thích|Thảo luận|Mô tả|Tóm tắt|Trình bày|Đưa ra (?:lý do|ví dụ))(?=\s|$)/i)?.[0] || '';
  const label = action ? action[0].toLocaleUpperCase('vi') + action.slice(1) : '';
  const content = match ? match[2] : clean.slice(action.length).trim();
  const words = content.split(' ');
  const color = /^(nêu (?:ý kiến|quan điểm)|quan điểm|ý kiến)/i.test(label) ? 'green' : /^(giải thích|lý do|ví dụ|đưa ra)/i.test(label) ? 'pink' : 'violet';
  // ponytail: keep legacy long guidance available; new guides generate short obligations directly.
  return { label, color, text: words.length > 16 ? words.slice(0, 16).join(' ') + '…' : content, detail: words.length > 16 ? content : '' };
}

export function ieltsQuestion(guide) {
  const original = guide.promptText;
  const task = guide.taskType === 'Task 2' ? 2 : guide.taskType?.endsWith('Task 1') ? 1 : 0;
  const standard = task ? new RegExp(`^(?:you should spend about ${task === 2 ? 40 : 20} minutes on this task\\.|write at least ${task === 2 ? 250 : 150} words\\.|write about the following topic:)$`, 'i') : null;
  const text = original.split(/\r?\n/).filter((line, i) => {
    const trimmed = line.trim();
    return !(i === 0 && task && (trimmed.toLowerCase() === guide.taskType.toLowerCase() || trimmed.toLowerCase() === `task ${task}`)) && !standard?.test(trimmed);
  }).join('\n').trim() || original;

  const ranges = [];
  function add(start, end, color) {
    if (!ranges.some(([a, b]) => start < b && end > a)) ranges.push([start, end, color]);
  }
  for (const [color, pattern] of directions) {
    for (const m of text.matchAll(pattern)) add(m.index, m.index + m[0].length, color);
  }
  for (const { source } of guide.paraphrases || []) {
    if (!source) continue;
    const match = new RegExp(`(?<![\\p{L}\\p{N}])${source.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of text.matchAll(match)) if (m[0]) add(m.index, m.index + m[0].length, 'blue');
  }
  let cursor = 0;
  const parts = ranges.sort(([a], [b]) => a - b).flatMap(([start, end, color]) => {
    const pair = [{ text: text.slice(cursor, start) }, { text: text.slice(start, end), color }];
    cursor = end;
    return pair;
  });
  parts.push({ text: text.slice(cursor) });

  const points = (guide.requirements || []).filter(item => !/^(?:(?:đây là|bài này (?:là|thuộc)|this is)\b|(?:write at least|viết ít nhất|tối thiểu)\s+\d+\s+(?:words?|từ)[.!]?\s*$)/i.test(item));
  const fallback = [
    [/\bcompare and contrast\b/i, 'So sánh và đối chiếu các đối tượng được nêu trong đề.'],
    [/\bdiscuss both (?:views|sides)\b/i, 'Thảo luận cả hai quan điểm trong đề.'],
    [/\b(?:in your opinion|your (?:own )?opinion|do you agree|which [^?.\n]{1,120}\?)/i, 'Nêu quan điểm và trả lời câu hỏi trong đề.'],
    [/\bgive reasons\b/i, /\bexamples?\b/i.test(text) ? 'Giải thích lý do và đưa ví dụ phù hợp.' : 'Giải thích lý do cho câu trả lời.'],
  ].filter(([pattern]) => pattern.test(text)).map(([, point]) => point);
  const unique = [...new Set(points.length ? points : fallback)];
  // Derive these three explicit obligations from the question, even for incomplete legacy guides.
  if (/\bcompare and contrast\b/i.test(text) && /\bin your opinion\b/i.test(text) && /\bgive reasons\b/i.test(text)) {
    const booksAndExperience = /\bcompare and contrast\b[^?]*\bknowledge\b[^?]*\bfrom (?:personal )?experience\b[^?]*\bfrom (?:reading )?books\b/i.test(text);
    return { text, parts, points: [
      `So sánh & đối chiếu: ${booksAndExperience ? 'kiến thức từ kinh nghiệm và từ sách vở.' : 'hai đối tượng được nêu trong đề.'}`,
      `Nêu ý kiến: ${/\bwhich source is more important\s*\?/i.test(text) ? 'nguồn nào quan trọng hơn.' : 'trả lời câu hỏi quan điểm trong đề.'}`,
      `Giải thích: ${/\bexamples?\b/i.test(text) ? 'đưa ra lý do và ví dụ cụ thể.' : 'đưa ra lý do cụ thể.'}`,
    ] };
  }
  return { text, parts, points: unique.slice(0, 3) };
}
