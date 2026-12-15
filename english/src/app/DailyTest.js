"use client";

import { useEffect, useRef, useState } from "react";
import { RobotHead } from "robot-heads";

export default function DailyTest({ open, onClose, targetLang }) {
  const resultDialog = useRef(null);
  const [reduced, setReduced] = useState(true);
  const dialog = useRef(null), opener = useRef(null), closeTimer = useRef(null), request = useRef(null);
  const [attempt, setAttempt] = useState(null), [history, setHistory] = useState(null), [offDay, setOffDay] = useState(false), [selected, setSelected] = useState(null);
  const [bankTarget, setBankTarget] = useState(null);
  const [answers, setAnswers] = useState({}), [missing, setMissing] = useState([]), [error, setError] = useState("");
  const [loading, setLoading] = useState(false), [pending, setPending] = useState(false), [retry, setRetry] = useState(0), [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) { opener.current = document.activeElement; el.showModal(); }
    if (!open && el.open) el.close();
    return () => { clearTimeout(closeTimer.current); request.current?.abort(); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); request.current?.abort(); request.current = controller;
    setLoading(true); setPending(false); setError(""); setMissing([]); setAttempt(null); setHistory(null); setOffDay(false); setAnswers({}); setBankTarget(null); setCelebrate(false);
    fetch(`/api/daily-test?targetLang=${encodeURIComponent(targetLang || "")}`, { method: "POST", signal: controller.signal }).then(async r => {
      if (!r.ok) throw new Error(`Request failed (${r.status})`); return r.json();
    }).then(data => { if (!controller.signal.aborted) { setAttempt(data.attempt); setHistory(data.history); setOffDay(!!data.offDay); setMissing(data.missing || []); setAnswers(data.attempt?.result?.answers || {}); setSelected(null); } })
      .catch(e => { if (!controller.signal.aborted) setError(e.message || "Unable to load test."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, retry, targetLang]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync(); media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    if (celebrate && open) resultDialog.current?.showModal();
  }, [celebrate, open]);
  function dismissResult() {
    resultDialog.current?.close();
    setCelebrate(false);
    dialog.current?.querySelector("[data-daily-close]")?.focus();
  }
  function finishClose() { const el = dialog.current; if (!el?.open) return; clearTimeout(closeTimer.current); closeTimer.current = null; el.close(); }
  function close() { const el = dialog.current; if (!el?.open || el.dataset.closing === "true") return; request.current?.abort(); if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { finishClose(); return; } el.dataset.closing = "true"; closeTimer.current = setTimeout(finishClose, 300); }
  function handleCancel(event) { if (event.target !== dialog.current) return; event.preventDefault(); close(); }
  function handleAnimationEnd(event) { if (event.target === dialog.current && event.animationName === "ai-study-dialog-exit") finishClose(); }
  function handleClose(event) { if (event.target !== dialog.current) return; clearTimeout(closeTimer.current); closeTimer.current = null; delete dialog.current?.dataset.closing; onClose(); requestAnimationFrame(() => opener.current?.focus?.()); }
  const validWord = value => typeof value === "string" && value.trim().length <= 100 && /^[A-Za-z]+(?:['-][A-Za-z]+)*$/.test(value.trim());
  const quiz = attempt?.quiz || [], answered = quiz.reduce((n, q, i) => n + Number(q.chunks ? answers[i]?.length === q.chunks.length : q.version === 2 && q.kind === "complete" ? validWord(answers[i]) : q.version === 2 && q.kind === "bank" ? Number.isInteger(answers[i]) : answers[i] !== undefined), 0);
  const isText = q => q.version === 2 && q.kind === "complete";
  const isBank = q => q.version === 2 && q.kind === "bank";
  const missingNames = missing.map(x => x === "vocab" ? "Vocabulary" : x === "grammar" ? "Grammar" : x).join(" and ");
  async function submit() {
    if (!attempt || answered !== quiz.length || pending) return;
    const controller = request.current;
    if (!controller || controller.signal.aborted) return;
    setPending(true); setError("");
    try {
      const response = await fetch("/api/daily-test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ day: attempt.day, answers: quiz.map((_, i) => answers[i]) }), signal: controller.signal });
      if (response.status === 409) throw new Error("Test changed. Reload to sync.");
      if (!response.ok) throw new Error(`Submission failed (${response.status})`);
      const data = await response.json(); if (request.current !== controller || controller.signal.aborted) return;
      setAttempt(data.attempt); setHistory(data.history); setAnswers(data.attempt?.result?.answers || {}); setSelected(null); setCelebrate(true);
    } catch (e) { if (request.current === controller && !controller.signal.aborted) setError(e.message || "Unable to submit. Your answers were kept."); }
    finally { if (request.current === controller && !controller.signal.aborted) setPending(false); }
  }
  const delta = history?.length > 1 ? history.at(-1).result.score - history[0].result.score : null;
  const chartWidth = Math.max(250, (history?.length || 0) * 48);
  const chartX = i => history.length === 1 ? (chartWidth + 22) / 2 : 44 + i * (chartWidth - 66) / (history.length - 1);
  const chartY = score => 128 - score * 10;
  const review = selected === null ? null : history?.[selected];
  function reviewAnswer(q, answer) {
    if (q.chunks) return (answer || []).map(n => q.chunks[n]).join(" ");
    if (isBank(q)) return review.quiz[4].bank[answer];
    return isText(q) ? answer : q.choices?.[answer];
  }
  return <dialog ref={dialog} onClose={handleClose} onCancel={handleCancel} onAnimationEnd={handleAnimationEnd} aria-labelledby="daily-test-title" className="ai-study-dialog mx-auto w-[calc(100%-1.5rem)] max-w-2xl max-h-[90dvh] rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/75">
    <div className="p-4 sm:p-6 relative">
      <header className="mb-5 flex items-start justify-between gap-3"><div><h2 id="daily-test-title" className="text-xl font-bold">Daily Test</h2>{!attempt?.result && <><p className="mt-1 text-sm text-slate-300">10 questions. One point per question.</p><p className="text-xs text-slate-400">A test is available every day on the Vietnam calendar.</p></>}</div><button type="button" onClick={close} data-daily-close aria-label="Close test" className="rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800">Close</button></header>
      {loading ? <p role="status" className="py-8 text-center">Loading test…</p> : offDay ? <><p role="status" className="py-8 text-center">No test is available today. Please try again later.</p>{history?.length ? <p className="text-sm">{history.length} results in history to review below.</p> : <p className="text-sm text-slate-300">No tests in history yet.</p>}</> : error && !attempt ? <div role="alert" className="py-6 text-center"><p>{error}</p><button type="button" onClick={() => setRetry(x => x + 1)} className="mt-3 rounded-xl bg-sky-600 px-4 py-2 font-semibold">Reload</button></div> : missing.length ? <p role="status" className="py-8 text-center">Missing saved data: {missingNames}.</p> : attempt && !attempt.result ? <>
          <p className="mb-2 text-sm text-slate-300">Test for {attempt.day}</p>
          <p aria-live="polite" className="mb-3 text-sky-300">Answered {answered}/{quiz.length}</p>
          <div className="max-h-[48dvh] space-y-4 overflow-y-auto pr-1">{quiz.map((q, i) => {
            const part = q.version === 2 && ({ 0: "I", 4: "II", 7: "III" })[i];
            return <fieldset key={i} className="rounded-xl border border-slate-700 p-4" disabled={pending}>
            <legend className="px-1 text-xs font-semibold text-sky-300">Question {i + 1} · {q.type}</legend>
            {part && <><h3 className="mb-1 text-sm font-semibold">Part {part} · {q.type}</h3><p className="mb-3 text-sm text-slate-300">Directions: {q.directions}</p></>}
            {q.bank && <section aria-label="Word bank options" className="rounded-xl border border-slate-700 p-4"><div className="flex flex-wrap gap-2">{quiz[4].bank.map((word, n) => <button key={n} type="button" disabled={pending || bankTarget === null || [4, 5, 6].some(i => i !== bankTarget && answers[i] === n)} onClick={() => { if (bankTarget === null) return; setAnswers(prev => ({ ...prev, [bankTarget]: n })); setBankTarget(null); }} className="rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-40">{word}</button>)}</div></section>}
            <p className="mb-3 text-sm font-medium">{q.prompt}</p>
            {q.chunks ? <div className="flex flex-wrap gap-2" aria-label={`Phrases for question ${i + 1}`}>{q.chunks.map((chunk, n) => <button key={n} type="button" disabled={(answers[i] || []).includes(n)} onClick={() => setAnswers(prev => ({ ...prev, [i]: [...(prev[i] || []), n] }))} className="rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40">{chunk}</button>)}<span aria-live="polite" className="basis-full min-h-6">{(answers[i] || []).map(n => q.chunks[n]).join(" ")}</span><button type="button" disabled={pending} onClick={() => setAnswers(prev => ({ ...prev, [i]: [] }))} className="text-xs underline">Clear order</button></div> : isText(q) ? <label className="grid gap-1 text-sm">Your answer<input aria-label={`Answer for question ${i + 1}`} maxLength={100} autoComplete="off" value={answers[i] || ""} onChange={e => setAnswers(prev => ({ ...prev, [i]: e.target.value }))} className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2" /></label> : isBank(q) ? <div className="space-y-2"><button type="button" aria-label={`Blank for question ${i + 1}: ${quiz[4].bank[answers[i]] ?? "empty"}`} aria-pressed={bankTarget === i} onClick={() => setBankTarget(i)} className="rounded-lg border border-slate-600 px-3 py-2 aria-pressed:border-sky-400 aria-pressed:bg-sky-950">{Number.isInteger(answers[i]) ? quiz[4]?.bank?.[answers[i]] : "Choose blank"}</button>{Number.isInteger(answers[i]) && <button type="button" onClick={() => setAnswers(prev => { const next = { ...prev }; delete next[i]; return next; })} className="ml-2 text-xs underline">Clear answer</button>}</div> : <div className="grid gap-2 sm:grid-cols-2">{q.choices.map((choice, n) => <label key={n} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${answers[i] === n ? "border-sky-400 bg-sky-950" : "border-slate-700 hover:bg-slate-800"}`}><input type="radio" name={`daily-test-${i}`} value={n} checked={answers[i] === n} onChange={() => setAnswers(prev => ({ ...prev, [i]: n }))} />{q.version === 2 ? `${String.fromCharCode(65 + n)}. ` : ""}{choice}</label>)}</div>}
          </fieldset>; })}</div>
          {error && <p role="alert" className="mt-3">{error} <button type="button" onClick={() => setRetry(x => x + 1)} className="underline">Reload to sync</button></p>}
          <p className="mt-2 text-xs text-slate-400">Answer every question to unlock submission.</p><footer className="mt-5 flex justify-end"><button type="button" disabled={answered !== quiz.length || pending} onClick={submit} className="rounded-xl bg-sky-600 px-4 py-2 font-semibold disabled:opacity-40">{pending ? "Submitting…" : "Submit"}</button></footer>
      </> : null}
      {!loading && !error && history && (attempt?.result || offDay) && <section className="mt-6 border-t border-slate-700 pt-4"><h3 className="font-semibold">Performance trends (last 10 exams)</h3><p className="text-xs text-slate-400">Only the last 10 Vietnam-calendar days are kept.</p>{history.length ? <><div className="mt-3 rounded-xl bg-slate-950 p-3 sm:p-4">
        <div className="flex flex-wrap justify-between gap-x-3 text-xs text-slate-300"><span>Score</span>{delta !== null && <span className={delta > 0 ? "text-emerald-300" : "text-slate-300"}>{delta > 0 ? "+" : ""}{delta} points from first test</span>}</div>
        <svg role="img" aria-label="Recent test score chart" viewBox={`0 0 ${chartWidth} 140`} className="mx-auto mt-2 block h-auto max-h-52 w-full">
          {[0, 2, 4, 6, 8, 10].map(score => <g key={score}><line x1="28" x2={chartWidth - 8} y1={chartY(score)} y2={chartY(score)} stroke="#334155"/><text x="20" y={chartY(score) + 4} textAnchor="end" fill="#94a3b8" fontSize="11">{score}</text></g>)}
          {history.length > 1 && <polyline fill="none" stroke="#34d399" strokeWidth="2" points={history.map((item, i) => `${chartX(i)},${chartY(item.result.score)}`).join(" ")} />}
          {history.map((item, i) => <g key={item.day}><circle cx={chartX(i)} cy={chartY(item.result.score)} r="4" fill="#34d399"/><text x={chartX(i)} y={chartY(item.result.score) - 9} textAnchor="middle" fill="#d1fae5" fontSize="12">{item.result.score}/10</text></g>)}
        </svg>
      </div><h4 className="mt-4 text-sm font-semibold">Review answers</h4><div role="group" aria-label="Recent test scores" className="mt-3 flex flex-wrap gap-2">{history.map((item, i) => <button key={item.day} type="button" aria-pressed={selected === i} onClick={() => setSelected(current => current === i ? null : i)} className="rounded-lg border border-slate-600 px-3 py-2 text-xs aria-pressed:border-emerald-400 aria-pressed:bg-emerald-950">{item.day}: {item.result.score}/10</button>)}</div></> : <p className="mt-2 text-sm text-slate-300">No results to display.</p>}{review && <div className="mt-3"><h4 className="font-medium">Review {review.day} · {review.result.score}/10</h4>{review.quiz.map((q, i) => <p key={i} className="mt-2 text-sm">Question {i + 1}: {q.prompt}<br />Your answer: {reviewAnswer(q, review.result.answers[i]) ?? "Not answered"}<br />Correct answer: {reviewAnswer(q, q.answer)}. {q.explanation}</p>)}</div>}</section>}
      {celebrate && attempt?.result && <dialog ref={resultDialog} aria-labelledby="celebration-title" onCancel={event => { event.preventDefault(); event.stopPropagation(); dismissResult(); }} onClose={event => event.stopPropagation()} className="daily-result relative m-auto w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-2xl border border-sky-800 bg-slate-950 p-6 text-center text-slate-100 shadow-2xl backdrop:bg-slate-950/70">
        <div className="relative z-10 flex flex-col items-center gap-2">
          <div aria-hidden="true"><RobotHead state={attempt.result.score >= 7 ? "happy" : "idle"} size={96} interactive={false} paused={reduced} /></div>
          <h3 id="celebration-title" className="text-lg font-semibold">{attempt.result.score === 10 ? "Excellent!" : attempt.result.score >= 7 ? "Congratulations!" : "No problem. Let's review it."}</h3>
          <p className="text-4xl font-bold text-emerald-300">{attempt.result.score}/10</p>
          <button autoFocus type="button" onClick={dismissResult} className="mt-2 rounded-lg bg-sky-600 px-4 py-2">Close results</button>
        </div>
        {attempt.result.score === 10 && !reduced && <div aria-hidden="true" data-daily-fireworks className="pointer-events-none absolute inset-0">{[21, 78, 50].map((left, burst) => Array.from({ length: 12 }, (_, i) => {
          const angle = i * Math.PI / 6, distance = 36 + i % 3 * 12;
          return <i key={`${burst}-${i}`} className="spark" style={{ left: `${left}%`, top: `${22 + burst * 12}%`, color: ["#facc15", "#38bdf8", "#f472b6"][i % 3], "--x": `${Math.cos(angle) * distance}px`, "--y": `${Math.sin(angle) * distance}px`, animationDelay: `${burst * .3}s` }} />;
        }))}</div>}
        <style jsx>{`
          .daily-result[open] { animation: daily-result-in .26s ease-out both; }
          .spark { position:absolute; width:5px; height:5px; border-radius:50%; background:currentColor; box-shadow:0 0 8px currentColor; opacity:0; animation:daily-firework 1.2s ease-out 2; }
          @keyframes daily-result-in { from { opacity:0; transform:translateY(12px) scale(.97); } }
          @keyframes daily-firework { 15% { opacity:1; } to { opacity:0; transform:translate(var(--x),var(--y)) scale(.3); } }
          @media (prefers-reduced-motion: reduce) { .daily-result[open], .spark { animation:none; } }
        `}</style>
      </dialog>}
    </div>
  </dialog>;
}
