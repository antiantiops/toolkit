"use client";

import { useEffect, useRef, useState } from "react";

export const isCorrect = (question, answer) => Array.isArray(question.answer)
  ? answer?.length === question.chunks.length && JSON.stringify(answer) === JSON.stringify(question.answer)
  : answer === question.answer;
export const answersCorrect = (answers, quiz = questions) => quiz.reduce((score, q, i) => score + Number(isCorrect(q, answers[i])), 0);

export const questions = [
  { type: "Từ vựng · từ đồng nghĩa", prompt: "‘Brief’ gần nghĩa nhất với từ nào?", choices: ["Clear", "Recent", "Short", "Simple"], answer: 2, explanation: "Brief nghĩa là ngắn gọn; short là từ đồng nghĩa phù hợp." },
  { type: "Từ vựng · trái nghĩa", prompt: "‘Ancient’ trái nghĩa với từ nào?", choices: ["Historic", "Modern", "Quiet", "Distant"], answer: 1, explanation: "Ancient là cổ xưa; modern là hiện đại." },
  { type: "Từ vựng · định nghĩa", prompt: "‘Generous’ mô tả người nào?", choices: ["Sẵn lòng chia sẻ", "Thường đến muộn", "Khó nghe rõ", "Dễ bị lạc"], answer: 0, explanation: "Generous nghĩa là hào phóng, sẵn lòng cho hoặc chia sẻ." },
  { type: "Từ vựng · ví dụ", prompt: "Câu nào dùng ‘fragile’ đúng nghĩa?", choices: ["Handle the fragile glass carefully.", "The fragile bus arrived early.", "She fragile the recipe.", "We walked fragile yesterday."], answer: 0, explanation: "Fragile nghĩa là dễ vỡ; chiếc ly cần được cầm cẩn thận." },
  { type: "Đọc hiểu · từ vựng trong ngữ cảnh", prompt: "After weeks without rain, the garden soil was parched. Which word best replaces “parched”?", choices: ["dry", "fertile", "shaded", "loose"], answer: 0, explanation: "Parched means extremely dry; weeks without rain support that meaning." },
  { type: "Đọc hiểu · câu tiếp theo", prompt: "The old clock had stopped at noon, and its hands would not move. Mara opened the back and found a corroded battery. Which continuation shows she understood the clue?", choices: ["She polished the case, which restored its shine.", "She moved the clock so its hands were easier to see.", "She replaced the damaged battery, and the clock began ticking again.", "She checked the time on another clock in the room."], answer: 2, explanation: "Replacing a corroded battery logically explains the clock starting again." },
  { type: "Đọc hiểu · chọn từ thay thế", prompt: "The recipe says to simmer the soup. Lan turns the heat all the way up and the soup starts bubbling violently. What should she do instead?", choices: ["Keep it at a rolling boil.", "Remove the pot and let it cool completely.", "Cover the pot and leave it on high heat.", "Lower the heat until it bubbles gently."], answer: 3, explanation: "Simmer nghĩa là đun liu riu, chỉ để nước sủi bọt nhẹ." },
  { type: "Ngữ pháp · sửa câu", prompt: "Chọn cụm từ sửa đúng câu: ‘He go to work every day.’", choices: ["He goes to work", "He going to work", "He gone to work", "He go to works"], answer: 0, explanation: "Chủ ngữ ngôi thứ ba số ít dùng goes ở thì hiện tại đơn." },
  { type: "Ngữ pháp · sắp xếp", prompt: "Chạm các cụm theo thứ tự tạo câu đúng.", chunks: ["their work", "finished", "They", "have"], answer: [2, 3, 1, 0], explanation: "They have finished their work. dùng hiện tại hoàn thành." },
  { type: "Ngữ pháp · chọn câu", prompt: "Chọn câu đúng.", choices: ["I have lived here for two years.", "I live here since two years.", "I am live here for two years.", "I has lived here two years."], answer: 0, explanation: "Khoảng thời gian kéo dài đến hiện tại dùng hiện tại hoàn thành với for." },
];

export { answersCorrect as grade };

export default function DailyTest({ open, onClose }) {
  const dialog = useRef(null);
  const opener = useRef(null);
  const closeTimer = useRef(null);
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) { opener.current = document.activeElement; el.showModal(); }
    if (!open && el.open) el.close();
    return () => { clearTimeout(closeTimer.current); };
  }, [open]);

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
  const answered = questions.reduce((n, q, i) => n + Number(q.chunks ? (answers[i]?.length === q.chunks.length) : answers[i] !== undefined), 0);

  return <dialog ref={dialog} onClose={handleClose} onCancel={handleCancel} onAnimationEnd={handleAnimationEnd} aria-labelledby="daily-test-title" className="ai-study-dialog mx-auto w-[calc(100%-1.5rem)] max-w-2xl max-h-[90dvh] rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/75">
    <div className="p-4 sm:p-6">
      <header className="mb-5 flex items-start justify-between gap-3">
        <div><h2 id="daily-test-title" className="text-xl font-bold">Daily Test</h2><p className="mt-1 text-sm text-slate-300">Bài kiểm tra 10 câu. Chọn một đáp án mỗi câu; câu sắp xếp thì chạm các cụm theo thứ tự đúng. Không cần nhập chữ.</p></div>
        <button type="button" onClick={close} aria-label="Đóng bài kiểm tra" className="rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800">Đóng</button>
      </header>
      <p aria-live="polite" className="mb-4 text-sm font-medium text-sky-300">{submitted ? `Kết quả: ${answersCorrect(answers)}/10` : `Đã trả lời ${answered}/10`}</p>
      <div className="max-h-[58dvh] space-y-4 overflow-y-auto pr-1">
        {questions.map((q, i) => <fieldset key={i} className="rounded-xl border border-slate-700 p-4" disabled={submitted}>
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
        {submitted ? <button type="button" onClick={reset} className="rounded-xl bg-sky-600 px-4 py-2 font-semibold hover:bg-sky-500">Làm lại</button> : <button type="button" disabled={answered !== questions.length} onClick={() => setSubmitted(true)} className="rounded-xl bg-sky-600 px-4 py-2 font-semibold hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40">Nộp bài</button>}
      </footer>
    </div>
  </dialog>;
}
