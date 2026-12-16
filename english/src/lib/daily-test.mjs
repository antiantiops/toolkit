import { DatabaseSync } from 'node:sqlite';
import { createHash as createHashImpl } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';

const text = (value, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const bounded = (value, max) => Array.isArray(value) ? value.slice(0, max) : [];

const dbPath = () => path.join(process.env.CACHE_DIR || '/data/cache', 'daily-test', 'daily-test.sqlite');
let db;
function store() {
  if (db) return db;
  const file = dbPath(), dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=5000');
  chmodSync(file, 0o600);
  db.exec('CREATE TABLE IF NOT EXISTS lessons(owner TEXT NOT NULL, day TEXT NOT NULL, mode TEXT NOT NULL, data TEXT NOT NULL, captured INTEGER NOT NULL, PRIMARY KEY(owner,day,mode)); CREATE TABLE IF NOT EXISTS quizzes(owner TEXT NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,day)); CREATE TABLE IF NOT EXISTS daily_attempts(owner TEXT NOT NULL, day TEXT NOT NULL, quiz TEXT NOT NULL, result TEXT, PRIMARY KEY(owner,day))');
  return db;
}
export function vietnamDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function previousVietnamDate(now = new Date()) {
  const day = new Date(now.getTime() - 86400000);
  return vietnamDate(day);
}
export function normalizeLesson(mode, value) {
  if (mode === 'vocab') return bounded(value, 24).filter(w => !w?.pending && text(w?.word)).map(w => ({ word: text(w.word, 100), meaning: text(w.meaning, 180), definition: text(w.definition, 300), example: text(w.example, 300), synonyms: text(w.synonyms, 140), antonyms: text(w.antonyms, 140) }));
  if (mode === 'grammar') return { title: text(value?.title, 180), rules: bounded(value?.rules, 8).map(r => ({ rule: text(r?.rule), explanation: text(r?.ruleVietnamese, 300), examples: bounded(r?.examples, 3).map(e => text(e?.english, 220)).filter(Boolean) })).filter(r => r.rule || r.examples.length), mistakes: bounded(value?.commonMistakes, 6).map(m => ({ wrong: text(m?.wrong, 220), right: text(m?.right, 220), reason: text(m?.reason, 220) })).filter(m => m.wrong && m.right) };
  return null;
}
export function completeSources(sources) { return !!sources?.vocab?.length && !!(sources?.grammar?.rules?.length || sources?.grammar?.mistakes?.length); }
export function dailyQuizKey(sourceDate) { return `english-v3:${sourceDate}`; }
export function fallbackKey(sourceDate, sources) { return `${dailyQuizKey(sourceDate)}:saved:${createHash(JSON.stringify(sources))}`; }
function createHash(value) { return createHashImpl('sha256').update(value).digest('hex'); }

export function captureLesson(owner, mode, value, now = new Date()) {
  try {
    if (!owner || !['vocab', 'grammar'].includes(mode)) return;
    const data = normalizeLesson(mode, value);
    if (mode === 'vocab' ? !data.length : !data.rules.length && !data.mistakes.length) return;
    const db = store();
    db.prepare('INSERT INTO lessons VALUES(?,?,?,?,?) ON CONFLICT(owner,day,mode) DO UPDATE SET data=excluded.data,captured=excluded.captured').run(owner, vietnamDate(now), mode, JSON.stringify(data), now.getTime());
    db.prepare('DELETE FROM lessons WHERE captured < ?').run(now.getTime() - 7 * 86400000);
    db.prepare('DELETE FROM quizzes WHERE day < ?').run(previousVietnamDate(new Date(now.getTime() - 6 * 86400000)));
  } catch { console.error('[daily-test] lesson capture failed'); }
}
export function readSources(owner, day) {
  const rows = store().prepare('SELECT mode,data FROM lessons WHERE owner=? AND day=?').all(owner, day);
  return Object.fromEntries(rows.map(r => [r.mode, JSON.parse(r.data)]));
}
export function savedQuiz(owner, day) {
  const row = store().prepare('SELECT data FROM quizzes WHERE owner=? AND day=?').get(owner, day);
  return row ? JSON.parse(row.data) : null;
}
export function saveQuiz(owner, day, quiz) {
  const db = store();
  db.prepare('INSERT OR IGNORE INTO quizzes VALUES(?,?,?)').run(owner, day, JSON.stringify(quiz));
  return savedQuiz(owner, day);
}

const validDay = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
export function isExamDay(day) {
  return validDay(day);
}
function readAttempt(owner, day) {
  const row = store().prepare('SELECT day,quiz,result FROM daily_attempts WHERE owner=? AND day=?').get(owner, day);
  return row ? { day: row.day, quiz: JSON.parse(row.quiz), result: row.result === null ? null : JSON.parse(row.result) } : null;
}
export function dailyAttempt(owner, day) {
  return owner && validDay(day) ? readAttempt(owner, day) : null;
}
export function pinDailyAttempt(owner, day, quiz) {
  if (!owner || !validDay(day) || !Array.isArray(quiz)) return null;
  const snapshot = validateQuiz(quiz);
  const db = store();
  const previous = readAttempt(owner, day);
  if (previous && previous.result === null && previous.quiz[0]?.kind === 'complete' && !previous.quiz[0].choices) {
    db.prepare('UPDATE daily_attempts SET quiz=? WHERE owner=? AND day=? AND result IS NULL AND quiz=?').run(JSON.stringify(snapshot), owner, day, JSON.stringify(previous.quiz));
  }
  db.prepare('INSERT OR IGNORE INTO daily_attempts(owner,day,quiz,result) VALUES(?,?,?,NULL)').run(owner, day, JSON.stringify(snapshot));
  return readAttempt(owner, day);
}
export function submitDailyAttempt(owner, day, answers) {
  const attempt = dailyAttempt(owner, day);
  if (!attempt) return null;
  if (attempt.result) return attempt;
  if (!Array.isArray(answers) || answers.length !== attempt.quiz.length) return null;
  let score = 0;
  const usedBank = new Set();
  for (let i = 0; i < attempt.quiz.length; i++) {
    const q = attempt.quiz[i], answer = answers[i];
    if (q.choices || q.kind === 'bank') {
      const count = q.kind === 'bank' ? attempt.quiz[4].bank.length : q.choices.length;
      if (!Number.isInteger(answer) || answer < 0 || answer >= count) return null;
      if (q.kind === 'bank') {
        if (usedBank.has(answer)) return null;
        usedBank.add(answer);
      }
      if (answer === q.answer) score++;
    } else {
      if (!q.chunks || !Array.isArray(answer) || answer.length !== q.chunks.length || answer.some(x => !Number.isInteger(x) || x < 0 || x >= q.chunks.length) || new Set(answer).size !== q.chunks.length) return null;
      if (answer.every((x, j) => x === q.answer[j])) score++;
    }
  }
  store().prepare('UPDATE daily_attempts SET result=? WHERE owner=? AND day=? AND result IS NULL').run(JSON.stringify({ answers, score }), owner, day);
  return readAttempt(owner, day);
}
export function dailyHistory(owner, day) {
  if (!owner || !validDay(day)) return [];
  const start = new Date(`${day}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 9);
  return store().prepare('SELECT day,quiz,result FROM daily_attempts WHERE owner=? AND day>=? AND day<=? AND result IS NOT NULL ORDER BY day ASC').all(owner, start.toISOString().slice(0, 10), day).map(r => ({ day: r.day, quiz: JSON.parse(r.quiz), result: JSON.parse(r.result) }));
}
export function pruneDailyAttempts(day) {
  if (!validDay(day)) return;
  const cutoff = new Date(`${day}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - 9);
  store().prepare('DELETE FROM daily_attempts WHERE day<?').run(cutoff.toISOString().slice(0, 10));
}
export function publicDailyAttempt(attempt) {
  if (!attempt) return null;
  if (attempt.quiz[0]?.version === 2) {
    const directions = { definition:'Choose the word that matches each definition.', synonym:'Choose the synonym for each word.', antonym:'Choose the antonym for each word.', complete:'Choose the word that completes each definition.', bank:'Complete each sentence with a word or phrase from the box. Use each option at most once. One option is extra.', grammar:'Choose the phrase that best completes each sentence.' };
    return { day: attempt.day, quiz: attempt.quiz.map(q => ({ version: 2, kind: q.kind, directions: directions[q.kind], type: q.type, prompt: q.prompt, ...(q.bank ? { bank: q.bank } : q.choices ? { choices: q.choices } : {}), ...(attempt.result ? { hard: q.hard, answer: q.answer, explanation: q.explanation } : {}) })), result: attempt.result };
  }
  const labels = { 'Từ vựng': 'Vocabulary', 'Đọc hiểu': 'Reading Comprehension', 'Ngữ pháp': 'Grammar' };
  return { day: attempt.day, quiz: attempt.quiz.map(q => ({ type: labels[q.type] || q.type, prompt: q.prompt, ...(q.choices ? { choices: q.choices } : { chunks: q.chunks }), ...(attempt.result ? { answer: q.answer, explanation: q.explanation } : {}) })), result: attempt.result };
}
export function validateQuiz(input) {
  if (!Array.isArray(input) || input.length !== 10) throw new Error('invalid quiz');
  if (input.some(q => q?.version === 2)) {
    const validText = (x, limit) => typeof x === 'string' && !!x.trim() && x.length <= limit;
    const word = /^[A-Za-z]+(?:['-][A-Za-z]+)*$/;
    const kind = input[0]?.kind;
    if (!['definition', 'synonym', 'antonym', 'complete'].includes(kind) || ![...input].every(q => q?.version === 2 && typeof q.hard === 'boolean') || input.filter(q => q.hard).length !== 2) throw new Error('invalid quiz');
    const quiz = input.map((q, i) => {
      const type = i < 4 ? 'Vocabulary' : i < 7 ? 'Word Bank' : 'Grammar in Context';
      const expectedKind = i < 4 ? kind : i < 7 ? 'bank' : 'grammar';
      if (q.type !== type || q.kind !== expectedKind || !validText(q.prompt, 1800) || !validText(q.explanation, 800)) throw new Error('invalid quiz');
      const item = { version: 2, kind: q.kind, hard: q.hard, type, prompt: q.prompt, answer: q.answer, explanation: q.explanation };
      if (['complete', 'bank', 'grammar'].includes(q.kind)) {
        const gaps = q.prompt.match(/_+/g);
        if (!gaps || gaps.length !== 1 || gaps[0] !== '____') throw new Error('invalid quiz');
      }
      if (i !== 4 && q.bank !== undefined) throw new Error('invalid quiz');
      const count = q.kind === 'grammar' ? 3 : 4;
      if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= count) throw new Error('invalid quiz');
      const field = q.kind === 'bank' ? 'bank' : 'choices';
      if (field === 'bank' && q.choices !== undefined) throw new Error('invalid quiz');
      if (q.kind === 'bank' && i > 4) return item;
      const options = q[field];
      if (!Array.isArray(options) || options.length !== count || [...options].some(x => !validText(x, 350)) || new Set(options.map(x => x.trim().toLowerCase())).size !== count) throw new Error('invalid quiz');
      if (q.kind === 'complete' && options.some(x => x.length > 100 || !word.test(x))) throw new Error('invalid quiz');
      return { ...item, [field]: options };
    });
    if (new Set(quiz.slice(4,7).map(q => q.answer)).size !== 3) throw new Error('invalid quiz');
    return quiz;
  }
  const sequence = ['Từ vựng','Từ vựng','Từ vựng','Từ vựng','Đọc hiểu','Đọc hiểu','Đọc hiểu','Ngữ pháp','Ngữ pháp','Ngữ pháp'];
  const englishSequence = ['Vocabulary','Vocabulary','Vocabulary','Vocabulary','Reading Comprehension','Reading Comprehension','Reading Comprehension','Grammar','Grammar','Grammar'];
  const validText = (x, limit) => typeof x === 'string' && x.length <= limit && !!x.trim();
  const distinct = values => new Set(values.map(v => v.trim().toLowerCase())).size === values.length;
  return input.map((q, i) => {
    if (!q || (q.type !== sequence[i] && q.type !== englishSequence[i]) || !validText(q.prompt, 1800) || !validText(q.explanation, 800)) throw new Error('invalid quiz');
    if (Array.isArray(q.choices)) {
      if (q.choices.length !== 4 || q.choices.some(x => !validText(x, 350)) || !distinct(q.choices) || !Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) throw new Error('invalid quiz');
      return { type: q.type, prompt: q.prompt, choices: q.choices, answer: q.answer, explanation: q.explanation };
    }
    if (!['Ngữ pháp', 'Grammar'].includes(q.type) || !Array.isArray(q.chunks) || q.chunks.length < 2 || q.chunks.length > 8 || q.chunks.some(x => !validText(x, 160)) || !distinct(q.chunks) || !Array.isArray(q.answer) || q.answer.length !== q.chunks.length || new Set(q.answer).size !== q.chunks.length || q.answer.some(x => !Number.isInteger(x) || x < 0 || x >= q.chunks.length)) throw new Error('invalid quiz');
    return { type: q.type, prompt: q.prompt, chunks: q.chunks, answer: q.answer, explanation: q.explanation };
  });
}

export function validateEnglishQuiz(input) {
  let quiz;
  try { quiz = validateQuiz(input); } catch { throw new Error('invalid English quiz'); }
  // Vietnamese-specific letters and tone marks catch common mixed-language output; this is not full language detection.
  const vietnamese = /[\u00C0-\u00FF\u0102-\u0103\u0110-\u0111\u0128-\u0129\u0168-\u0169\u01A0-\u01A1\u01AF-\u01B0\u1EA0-\u1EF9]/u;
  const englishTypes = quiz[0]?.version === 2 ? ['Vocabulary', 'Word Bank', 'Grammar in Context'] : ['Vocabulary', 'Reading Comprehension', 'Grammar'];
  for (const q of quiz) {
    if (!englishTypes.includes(q.type) || [q.prompt, q.explanation, ...(q.choices || q.bank || q.chunks || []), ...(typeof q.answer === 'string' ? [q.answer] : [])].some(value => vietnamese.test(value.normalize('NFC')))) throw new Error('invalid English quiz');
  }
  return quiz;
}
