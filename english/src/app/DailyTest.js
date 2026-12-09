"use client";

import { useEffect, useRef, useState } from "react";

export const isCorrect = (question, answer) => Array.isArray(question.answer)
  ? answer?.length === question.chunks.length && JSON.stringify(answer) === JSON.stringify(question.answer)
  : answer === question.answer;
export const answersCorrect = (answers, quiz = []) => quiz.reduce((score, q, i) => score + Number(isCorrect(q, answers[i])), 0);
export { answersCorrect as grade };

export default function DailyTest({ open, onClose, targetLang }) {
  const dialog = useRef(null);
  const opener = useRef(null);
  const closeTimer = useRef(null);
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [quiz, setQuiz] = useState(null);
  const [sourceDate, setSourceDate] = useState("");
  const [sourceKind, setSourceKind] = useState("dated");
  const [missing, setMissing] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) { opener.current = document.activeElement; el.showModal(); }
    if (!open && el.open) el.close();
    return () => { clearTimeout(closeTimer.current); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setMissing([]); setQuiz(null); setAnswers({}); setSubmitted(false); setSourceDate("");
    fetch(`/api/daily-test?targetLang=${encodeURIComponent(targetLang || "")}`, { method: "POST", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(`Yêu cầu thất bại (${response.status})`);
      return response.json();
    }).then(data => {
      if (!controller.signal.aborted) {
        setSourceDate(data.sourceDate || ""); setSourceKind(data.sourceKind || "dated"); setMissing(data.missing || []);
        if (!data.missing?.length && Array.isArray(data.questions)) setQuiz(data.questions);
      }
    }).catch(err => { if (!controller.signal.aborted) setError(err.message || "Không tải được bài kiểm tra."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, retry]);

  function finishClose() {
    const el = dialog.current;
    if (!el?.open) return;
    clearTimeout(closeTimer.current);
    closeTimer.current = null;
    el.close();
  }
  function close() {
    const el = dialog.current;
    if (!el?.open || el.dataset.closing === "true") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { finishClose(); return; }
    el.dataset.closing = "true";
    closeTimer.current = setTimeout(finishClose, 300);
  }
  function handleCancel(event) { event.preventDefault(); close(); }
  function handleAnimationEnd(event) {
    if (event.target === dialog.current && event.animationName === "ai-study-dialog-exit") finishClose();
  }
  function handleClose() {
    clearTimeout(closeTimer.current);
    closeTimer.current = null;
    delete dialog.current?.dataset.closing;
    onClose();
    requestAnimationFrame(() => opener.current?.focus?.());
  }
  function setAnswer(i, value) { setAnswers(prev => ({ ...prev, [i]: value })); }
  function addChunk(i, chunk) { setAnswer(i, [...(answers[i] || []), chunk]); }
  function reset() { setAnswers({}); setSubmitted(false); }
  const answered = (quiz || []).reduce((n, q, i) => n + Number(q.chunks ? (answers[i]?.length === q.chunks.length) : answers[i] !== undefined), 0);
  const missingNames = missing.map(item => item === "vocab" ? "Vocabulary" : item === "grammar" ? "Grammar" : item).join(" và ");

  return <dialog ref={dialog} onClose={handleClose} onCancel={handleCancel} onAnimationEnd={handleAnimationEnd} aria-labelledby="daily-test-title" className="ai-study-dialog mx-auto w-[calc(100%-1.5rem)] max-w-2xl max-h-[90dvh] rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/75">
    <div className="p-4 sm:p-6">
      <header className="mb-5 flex items-start justify-between gap-3">
        <div><h2 id="daily-test-title" className="text-xl font-bold">Daily Test</h2><p className="mt-1 text-sm text-slate-300">Bài kiểm tra 10 câu. Chọn một đáp án mỗi câu; câu sắp xếp thì chạm các cụm theo thứ tự đúng. Không cần nhập chữ.</p></div>
        <button type="button" onClick={close} aria-label="Đóng bài kiểm tra" className="rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800">Đóng</button>
      </header>
      {loading ? <p role="status" aria-live="polite" className="py-8 text-center">Đang tải bài kiểm tra…</p> : error ? <div role="alert" className="py-6 text-center"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)} className="mt-3 rounded-xl bg-sky-600 px-4 py-2 font-semibold">Thử lại</button></div> : missing.length ? <p role="status" className="py-8 text-center">Thiếu dữ liệu đang lưu: {missingNames}.</p> : quiz ? <>
        <p className="mb-4 text-sm text-slate-300">{sourceKind === "saved" ? "Từ bài đang lưu" : `Bài kiểm tra ngày ${sourceDate}`}</p>
        <p aria-live="polite" className="mb-4 text-sm font-medium text-sky-300">{submitted ? `Kết quả: ${answersCorrect(answers, quiz)}/${quiz.length}` : `Đã trả lời ${answered}/${quiz.length}`}</p>
        <div className="max-h-[58dvh] space-y-4 overflow-y-auto pr-1">
          {quiz.map((q, i) => <fieldset key={i} className="rounded-xl border border-slate-700 p-4" disabled={submitted}>
            <legend className="px-1 text-xs font-semibold text-sky-300">Câu {i + 1} · {q.type}</legend>
            <p className="mb-3 text-sm font-medium">{q.prompt}</p>
            {q.chunks ? <div className="flex flex-wrap gap-2" aria-label={`Các cụm từ câu ${i + 1}`}>
              {q.chunks.map((chunk, n) => <button key={n} type="button" disabled={(answers[i] || []).includes(n)} onClick={() => addChunk(i, n)} className="rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40">{chunk}</button>)}
              <span aria-live="polite" className="basis-full min-h-6 text-slate-200">{(answers[i] || []).map(n => q.chunks[n]).join(" ")}</span>
              <button type="button" disabled={submitted} onClick={() => setAnswer(i, [])} className="text-xs text-slate-400 underline">Xóa thứ tự</button>
            </div> : <div className="grid gap-2 sm:grid-cols-2">
              {q.choices.map((choice, n) => <label key={n} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${answers[i] === n ? "border-sky-400 bg-sky-950" : "border-slate-700 hover:bg-slate-800"}`}><input type="radio" name={`daily-test-${i}`} value={n} checked={answers[i] === n} onChange={() => setAnswer(i, n)} />{choice}</label>)}
            </div>}
            {submitted && <p className={`mt-3 text-sm ${isCorrect(q, answers[i]) ? "text-emerald-300" : "text-amber-200"}`}>Đáp án: {Array.isArray(q.answer) ? q.answer.map(n => q.chunks[n]).join(" ") : q.choices[q.answer]}. {q.explanation}</p>}
          </fieldset>)}
        </div>
        <footer className="mt-5 flex flex-wrap justify-end gap-2">
          {submitted ? <button type="button" onClick={reset} className="rounded-xl bg-sky-600 px-4 py-2 font-semibold hover:bg-sky-500">Làm lại</button> : <button type="button" disabled={answered !== quiz.length} onClick={() => setSubmitted(true)} className="rounded-xl bg-sky-600 px-4 py-2 font-semibold hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40">Nộp bài</button>}
        </footer>
      </> : null}
    </div>
  </dialog>;
}
