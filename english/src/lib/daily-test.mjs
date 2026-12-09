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
  chmodSync(file, 0o600);
  db.exec('CREATE TABLE IF NOT EXISTS lessons(owner TEXT NOT NULL, day TEXT NOT NULL, mode TEXT NOT NULL, data TEXT NOT NULL, captured INTEGER NOT NULL, PRIMARY KEY(owner,day,mode)); CREATE TABLE IF NOT EXISTS quizzes(owner TEXT NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,day))');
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
export function fallbackKey(sourceDate, sources) { return `${sourceDate}:saved:${createHash(JSON.stringify(sources))}`; }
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
export function validateQuiz(input) {
  if (!Array.isArray(input) || input.length !== 10) throw new Error('invalid quiz');
  const sequence = ['Từ vựng','Từ vựng','Từ vựng','Từ vựng','Đọc hiểu','Đọc hiểu','Đọc hiểu','Ngữ pháp','Ngữ pháp','Ngữ pháp'];
  const validText = (x, limit) => typeof x === 'string' && x.length <= limit && !!x.trim();
  const distinct = values => new Set(values.map(v => v.trim().toLowerCase())).size === values.length;
  return input.map((q, i) => {
    if (!q || q.type !== sequence[i] || !validText(q.prompt, 1800) || !validText(q.explanation, 800)) throw new Error('invalid quiz');
    if (Array.isArray(q.choices)) {
      if (q.choices.length !== 4 || q.choices.some(x => !validText(x, 350)) || !distinct(q.choices) || !Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) throw new Error('invalid quiz');
      return { type: q.type, prompt: q.prompt, choices: q.choices, answer: q.answer, explanation: q.explanation };
    }
    if (q.type !== 'Ngữ pháp' || !Array.isArray(q.chunks) || q.chunks.length < 2 || q.chunks.length > 8 || q.chunks.some(x => !validText(x, 160)) || !distinct(q.chunks) || !Array.isArray(q.answer) || q.answer.length !== q.chunks.length || new Set(q.answer).size !== q.chunks.length || q.answer.some(x => !Number.isInteger(x) || x < 0 || x >= q.chunks.length)) throw new Error('invalid quiz');
    return { type: q.type, prompt: q.prompt, chunks: q.chunks, answer: q.answer, explanation: q.explanation };
  });
}
