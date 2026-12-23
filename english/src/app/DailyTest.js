"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RobotHead } from "robot-heads";

function Trend({ history, selected, onSelect }) {
  const drag = useRef(null);
  const W = 320, H = 176, L = 24, R = 20, T = 46, B = 24, PW = W - L - R, PH = H - T - B;
  const times = history.map(item => {
    const [y, m, d] = item.day.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  });
  const minT = Math.min(...times), spanT = Math.max(...times) - minT;
  const pts = history.map((item, i) => ({
    i,
    day: item.day,
    label: `${item.day.slice(8, 10)}/${item.day.slice(5, 7)}`,
    score: item.result.score,
    x: spanT ? L + ((times[i] - minT) / spanT) * PW : L + PW / 2,
    y: T + (1 - Math.max(0, Math.min(10, item.result.score)) / 10) * PH
  }));
  const byTime = [...pts].sort((a, b) => a.x - b.x);
  const line = byTime.reduce((d, p, idx) => {
    if (!idx) return `M${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    const prev = byTime[idx - 1], mx = ((prev.x + p.x) / 2).toFixed(1);
    return `${d} C${mx},${prev.y.toFixed(1)} ${mx},${p.y.toFixed(1)} ${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }, "");
  const area = byTime.length > 1 ? `${line} L${byTime[byTime.length - 1].x.toFixed(1)},${T + PH} L${byTime[0].x.toFixed(1)},${T + PH} Z` : "";
  const active = pts[Math.max(0, Math.min(pts.length - 1, selected))];
  const xTicks = [];
  for (let k = 0; k < byTime.length; k++) {
    const p = byTime[k], first = k === 0, last = k === byTime.length - 1;
    if (first || last || (p.x - xTicks[xTicks.length - 1].x >= 40 && byTime[byTime.length - 1].x - p.x >= 40)) xTicks.push(p);
  }
  const pickAt = (clientX, el) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width) return;
    const x = ((clientX - rect.left) / rect.width) * W;
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
    if (best.i !== selected) onSelect(best.i);
  };
  const onPointerDown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onPointerMove = e => {
    const s = drag.current;
    if (s?.id !== e.pointerId) return;
    if (!s.scrubbing) {
      const dx = Math.abs(e.clientX - s.x), dy = Math.abs(e.clientY - s.y);
      if (dx < 6 || dy > dx) return;
      s.scrubbing = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    pickAt(e.clientX, e.currentTarget);
  };
  const onPointerEnd = e => {
    if (drag.current?.id !== e.pointerId) return;
    if (e.type === "pointerup" && drag.current.scrubbing) pickAt(e.clientX, e.currentTarget);
    drag.current = null;
  };
  const tipLeft = Math.max(21, Math.min(79, (active.x / W) * 100));
  return <>
    <style>{`
      @media (prefers-reduced-motion: no-preference) {
        @keyframes trend-draw { from { stroke-dashoffset: 1 } to { stroke-dashoffset: 0 } }
        @keyframes trend-fill { from { opacity: 0 } }
        .trend-line { animation: trend-draw 500ms ease-out }
        .trend-area { animation: trend-fill 500ms ease-out }
      }
    `}</style>
    <h3 className="font-semibold">10-day trend</h3>
    <div role="group" aria-label="Select a day to review" className="mt-3 rounded-2xl border border-slate-700 bg-slate-950 p-2 pt-3">
      <div className="relative touch-pan-y select-none overflow-hidden" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden="true">
          <defs>
            <linearGradient id="daily-trend-mint" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 5, 10].map(v => {
            const y = T + (1 - v / 10) * PH;
            return <g key={v}>
              <line x1={L} y1={y} x2={W - R} y2={y} stroke={v ? "#334155" : "#475569"} strokeDasharray={v ? "3 3" : undefined} strokeWidth="1" />
              <text x={L - 6} y={y} textAnchor="end" dominantBaseline="middle" fill="#94a3b8" fontSize="12">{v}</text>
            </g>;
          })}
          {area && <path d={area} fill="url(#daily-trend-mint)" className="trend-area" />}
          {byTime.length > 1 && <path d={line} fill="none" stroke="#34d399" strokeWidth="2.2" strokeLinecap="round" pathLength="1" strokeDasharray="1" className="trend-line" />}
          {pts.map(p => <circle key={p.day} cx={p.x} cy={p.y} r="3" fill="#10b981" />)}
          {xTicks.map(p => <text key={p.day} x={p.x} y={H - 6} textAnchor="middle" fill="#94a3b8" fontSize="12">{p.label}</text>)}
        </svg>
        <div aria-hidden="true" className="pointer-events-none absolute border-l border-dashed border-emerald-400/50 transition-[left] duration-200 ease-out motion-reduce:transition-none" style={{ left: `${(active.x / W) * 100}%`, top: `${(T / H) * 100}%`, height: `${(PH / H) * 100}%` }} />
        <div aria-hidden="true" className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-300 ring-4 ring-emerald-400/30 transition-[left,top] duration-200 ease-out motion-reduce:transition-none" style={{ left: `${(active.x / W) * 100}%`, top: `${(active.y / H) * 100}%` }} />
        <div aria-hidden="true" className={`pointer-events-none absolute whitespace-nowrap rounded-md border border-emerald-500/40 bg-slate-900/95 px-1.5 py-0.5 text-[11px] font-medium text-emerald-200 shadow transition-[left,top] duration-200 ease-out motion-reduce:transition-none -translate-x-1/2 top-0`} style={{ left: `${tipLeft}%` }}>{active.label} · {active.score}/10</div>
        {byTime.map((p, i) => {
          const left = i ? (byTime[i-1].x + p.x) / 2 : 0;
          const right = i + 1 < byTime.length ? (p.x + byTime[i+1].x) / 2 : W;
          return <button key={p.day} type="button" aria-pressed={p.i === selected} aria-label={`${p.day}: ${p.score} of 10`} onClick={() => onSelect(p.i)} className="absolute inset-y-0 rounded focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400" style={{left: `${100*left/W}%`, width: `${100*(right-left)/W}%`}} />;
        })}
      </div>
    </div>
    <p className="mt-1 text-xs text-slate-400">Tap or drag across the chart to review a day.</p>
  </>;
}

function wordFrame(el) {
  const rect = el?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return;
  const css = getComputedStyle(el);
  const { backgroundColor, borderTopColor, borderRightColor, borderBottomColor, borderLeftColor, borderRadius, color, fontSize, fontWeight, lineHeight, padding, borderWidth, borderStyle } = css;
  return { rect, text: el.textContent, style: { backgroundColor, borderTopColor, borderRightColor, borderBottomColor, borderLeftColor, borderRadius, color, fontSize, fontWeight, lineHeight, padding, borderWidth, borderStyle } };
}

async function flyWord(layer, start, end, signal) {
  if (signal.aborted || !start || !end) return;
  const token = document.createElement("span");
  token.setAttribute("aria-hidden", "true");
  token.dataset.bankFlight = "";
  token.textContent = start.text;
  token.className = "pointer-events-none absolute z-50 flex items-center justify-center break-words text-center [overflow-wrap:anywhere]";
  const { rect: from } = start, { rect: to } = end;
  const frame = layer.getBoundingClientRect();
  const size = rect => ({ width: `${rect.width}px`, height: `${rect.height}px` });
  const origin = { transform: "translate(0, 0)", ...size(from), ...start.style };
  const travel = fraction => `translate(${(to.left - from.left) * fraction}px, ${(to.top - from.top) * fraction}px)`;
  Object.assign(token.style, origin, { left: `${from.left - frame.left - layer.clientLeft + layer.scrollLeft}px`, top: `${from.top - frame.top - layer.clientTop + layer.scrollTop}px` });
  layer.append(token);
  const animation = token.animate([
    origin,
    { ...origin, transform: travel(0.72), offset: 0.55 },
    { transform: travel(1), ...size(to), ...end.style },
  ], { duration: 230, easing: "cubic-bezier(.22,.75,.3,1)" });
  const cancel = () => { token.remove(); animation.cancel(); };
  signal.addEventListener("abort", cancel, { once: true });
  try { await animation.finished; } catch { /* Interrupted by navigation or another choice. */ }
  finally { signal.removeEventListener("abort", cancel); token.remove(); }
}

export default function DailyTest({ open, onClose, targetLang }) {
  const resultDialog = useRef(null);
  const [reduced, setReduced] = useState(true);
  const dialog = useRef(null), opener = useRef(null), closeTimer = useRef(null), request = useRef(null);
  const [attempt, setAttempt] = useState(null), [history, setHistory] = useState(null), [offDay, setOffDay] = useState(false), [selected, setSelected] = useState(null);
  const scroller = useRef(null);
  const wordBank = useRef(null), flight = useRef(null), reviewScroll = useRef(0);
  const [current, setCurrent] = useState(0), [panel, setPanel] = useState(null);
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
    setLoading(true); setPending(false); setError(""); setMissing([]); setAttempt(null); setHistory(null); setOffDay(false); setAnswers({}); setBankTarget(null); setCelebrate(false); setCurrent(0); setPanel(null);
    fetch(`/api/daily-test?targetLang=${encodeURIComponent(targetLang || "")}`, { method: "POST", signal: controller.signal }).then(async r => {
      if (!r.ok) throw new Error(`Request failed (${r.status})`); return r.json();
    }).then(data => { if (!controller.signal.aborted) { setAttempt(data.attempt); setHistory(data.history); setOffDay(!!data.offDay); setMissing(data.missing || []); setAnswers(data.attempt?.result?.answers || {}); setSelected(null); } })
      .catch(e => { if (!controller.signal.aborted) setError(e.message || "Unable to load test."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, retry, targetLang]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const cancel = () => flight.current?.abort();
    const sync = () => { cancel(); setReduced(media.matches); };
    sync(); media.addEventListener("change", sync);
    window.addEventListener("resize", cancel);
    return () => { cancel(); media.removeEventListener("change", sync); window.removeEventListener("resize", cancel); };
  }, []);
  useEffect(() => () => flight.current?.abort(), [open, targetLang, retry]);
  useEffect(() => {
    if (celebrate && open) resultDialog.current?.showModal();
  }, [celebrate, open]);
  function dismissResult() {
    resultDialog.current?.close();
    setCelebrate(false);
    dialog.current?.querySelector("[data-daily-close]")?.focus();
  }
  function finishClose() { const el = dialog.current; if (!el?.open) return; clearTimeout(closeTimer.current); closeTimer.current = null; el.close(); }
  function close() { const el = dialog.current; if (!el?.open || el.dataset.closing === "true") return; flight.current?.abort(); request.current?.abort(); if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { finishClose(); return; } el.dataset.closing = "true"; closeTimer.current = setTimeout(finishClose, 300); }
  function handleCancel(event) { if (event.target !== dialog.current) return; event.preventDefault(); close(); }
  function handleAnimationEnd(event) { if (event.target === dialog.current && event.animationName === "ai-study-dialog-exit") finishClose(); }
  function handleClose(event) { if (event.target !== dialog.current) return; clearTimeout(closeTimer.current); closeTimer.current = null; delete dialog.current?.dataset.closing; onClose(); requestAnimationFrame(() => opener.current?.focus?.()); }
  const quiz = attempt?.quiz || [];
  const isAnswered = (q, i) => q.chunks ? answers[i]?.length === q.chunks.length : Number.isInteger(answers[i]);
  const answered = quiz.filter(isAnswered).length;
  const active = !loading && !offDay && !missing.length && attempt && !attempt.result && quiz.length > 0;
  function goTo(i) {
    flight.current?.abort();
    setCurrent(i); setPanel(null); setBankTarget(null);
    requestAnimationFrame(() => {
      if (scroller.current) scroller.current.scrollTop = 0;
      dialog.current?.querySelector(`[data-mobile-question="${i}"]`)?.focus({ preventScroll: true });
    });
  }
  const isBank = q => q?.version === 2 && q.kind === "bank";
  const words = quiz[4]?.bank || [];
  const showBank = active && isBank(quiz[current]);
  const taken = n => [4, 5, 6].some(i => i !== current && answers[i] === n);
  async function chooseWord(n, i = current) {
    const previous = answers[i];
    if (!showBank || i !== current || pending || n === previous || (n !== undefined && taken(n))) return;
    flight.current?.abort();
    const layer = dialog.current;
    const inline = () => layer.querySelector(`[data-bank-slot="${i}"]`);
    const tile = index => wordBank.current?.querySelector(`[data-bank-word="${index}"]`);
    const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches && typeof layer.animate === "function";
    const outgoing = animate && previous !== undefined && wordFrame(inline());
    const incoming = animate && n !== undefined && wordFrame(tile(n));
    flushSync(() => setAnswers(prev => ({ ...prev, [i]: n })));
    if (n === undefined) tile(previous)?.focus({ preventScroll: true });
    else inline()?.querySelector("button")?.focus({ preventScroll: true });
    if (!animate) return;
    const controller = new AbortController(); flight.current = controller;
    const returned = tile(previous), filled = n === undefined ? null : inline();
    const returnFrame = outgoing && wordFrame(returned), fillFrame = incoming && wordFrame(filled);
    const hidden = [fillFrame && filled, returnFrame && returned].filter(Boolean);
    const reveal = () => hidden.forEach(el => { el.style.opacity = ""; });
    controller.signal.addEventListener("abort", reveal, { once: true });
    hidden.forEach(el => { el.style.opacity = "0"; });
    try {
      if (returnFrame) await flyWord(layer, outgoing, returnFrame, controller.signal);
      if (!controller.signal.aborted && returned) returned.style.opacity = "";
      if (fillFrame) await flyWord(layer, incoming, fillFrame, controller.signal);
    } finally {
      if (flight.current === controller) { reveal(); flight.current = null; }
    }
  }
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
  function reviewAnswer(item, q, answer) {
    if (q.chunks) return Array.isArray(answer) ? answer.map(n => q.chunks[n]).join(" ") : null;
    if (q.version === 2 && q.kind === "bank") return item.quiz[4]?.bank?.[answer] ?? null;
    return q.choices ? q.choices[answer] ?? null : answer ?? null;
  }
  const currentHistoryIndex = history?.findIndex(item => item.day === attempt?.day) ?? -1;
  const mobileReview = selected === null ? (currentHistoryIndex >= 0 ? currentHistoryIndex : (history?.length || 0) - 1) : selected;
  const mobileAttempt = mobileReview >= 0 ? history?.[mobileReview] : null;
  const mobileResult = mobileAttempt?.result;
  const mobileCorrect = mobileAttempt?.quiz.map((q, i) => {
    const answer = mobileResult.answers[i];
    return q.chunks ? Array.isArray(answer) && answer.length === q.answer.length && answer.every((n, j) => n === q.answer[j]) : Number.isInteger(answer) && answer === q.answer;
  }) || [];
  const mobileWrong = mobileCorrect.flatMap((correct, i) => correct ? [] : [i]);
  const mobileQuestion = mobileAttempt?.quiz[panel?.question ?? 0];
  const mobileOrder = panel?.wrongOnly ? mobileWrong : mobileAttempt?.quiz.map((_, i) => i) || [];
  const mobilePos = mobileOrder.indexOf(panel?.question ?? 0);
  const mobilePrev = mobilePos > 0 ? mobileOrder[mobilePos - 1] : null;
  const mobileNext = mobilePos >= 0 && mobilePos < mobileOrder.length - 1 ? mobileOrder[mobilePos + 1] : null;
  const deckRef = useRef(null);
  const swipeRef = useRef(null);
  const deckTimer = useRef(null);
  const [deck, setDeck] = useState({ x: 0, dir: 0, phase: "idle" });
  const clearDeckTimers = () => clearTimeout(deckTimer.current);
  const scheduleDeck = (fn, ms) => { deckTimer.current = setTimeout(fn, ms); };
  const resetDeck = () => { clearDeckTimers(); swipeRef.current = null; setDeck({ x: 0, dir: 0, phase: "idle" }); };
  const goDeck = dir => {
    const target = dir === 1 ? mobileNext : mobilePrev;
    if (target === null || deck.phase === "throw") return;
    clearDeckTimers();
    swipeRef.current = null;
    if (reduced) {
      setDeck({ x: 0, dir: 0, phase: "idle" });
      setPanel(p => ({ ...p, question: target }));
      return;
    }
    const w = deckRef.current?.offsetWidth || 320;
    setDeck({ x: -dir * (w + 48), dir, phase: "throw" });
    scheduleDeck(() => {
      setDeck({ x: 0, dir: 0, phase: "idle" });
      setPanel(p => ({ ...p, question: target }));
    }, 260);
  };
  const handleDeckDown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    if (deck.phase === "throw") return;
    swipeRef.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, lt: performance.now(), vx: 0, axis: null, w: deckRef.current?.offsetWidth || 320 };
  };
  const handleDeckMove = e => {
    const g = swipeRef.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (!g.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { g.axis = "y"; return; }
      g.axis = "x";
      clearDeckTimers();
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch {}
    }
    if (g.axis !== "x") return;
    const now = performance.now();
    g.vx = (e.clientX - g.lx) / Math.max(now - g.lt, 1);
    g.lx = e.clientX;
    g.lt = now;
    const dir = dx < 0 ? 1 : dx > 0 ? -1 : 0;
    const canMove = (dir === 1 && mobileNext !== null) || (dir === -1 && mobilePrev !== null);
    setDeck({ x: canMove ? dx : dx * 0.22, dir: canMove ? dir : 0, phase: "drag" });
  };
  const handleDeckUp = e => {
    const g = swipeRef.current;
    if (!g || g.id !== e.pointerId) return;
    swipeRef.current = null;
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch {}
    if (g.axis !== "x") return;
    const dx = e.clientX - g.x0;
    const dir = dx < 0 ? 1 : dx > 0 ? -1 : 0;
    const canMove = (dir === 1 && mobileNext !== null) || (dir === -1 && mobilePrev !== null);
    const fast = Math.abs(dx) >= 28 && performance.now() - g.lt < 85 && Math.abs(g.vx) > 0.55 && Math.sign(g.vx) === Math.sign(dx);
    if (e.type !== "pointercancel" && canMove && (Math.abs(dx) > g.w * 0.28 || fast)) {
      goDeck(dir);
      return;
    }
    clearDeckTimers();
    if (reduced) { setDeck({ x: 0, dir: 0, phase: "idle" }); return; }
    setDeck(d => ({ ...d, x: 0, phase: "snap" }));
    scheduleDeck(() => setDeck({ x: 0, dir: 0, phase: "idle" }), 260);
  };
  useEffect(() => {
    if (!open || panel?.view !== "question" || !mobileQuestion || reduced) {
      resetDeck();
      return;
    }
    const dir = mobileNext !== null ? 1 : mobilePrev !== null ? -1 : 0;
    if (!dir) return;
    scheduleDeck(() => {
      setDeck({ x: -dir * 21, dir, phase: "hint" });
      scheduleDeck(() => {
        setDeck({ x: 0, dir, phase: "snap" });
        scheduleDeck(() => setDeck({ x: 0, dir: 0, phase: "idle" }), 260);
      }, 280);
    }, 160);
    return clearDeckTimers;
  }, [open, panel?.view, Boolean(mobileQuestion), reduced]);
  const deckProgress = deck.phase === "throw" ? 1 : Math.min(1, Math.abs(deck.x) / 240);
  const deckUnder = deck.dir === 1 ? mobileNext : deck.dir === -1 ? mobilePrev : null;
  const deckTransition = reduced || deck.phase === "drag" || deck.phase === "idle" ? "none" : deck.phase === "snap" ? "transform 260ms cubic-bezier(.22,1.4,.44,1), box-shadow 260ms ease, opacity 260ms ease" : "transform 260ms cubic-bezier(.22,1,.36,1), box-shadow 260ms ease, opacity 260ms ease";
  const renderCard = index => {
    const q = mobileAttempt.quiz[index];
    return <article key={`${mobileReview}-${index}`} className="rounded-2xl border border-slate-700 bg-slate-950 p-4">
      <p className="text-xs text-slate-400">Question {index + 1} of {mobileAttempt.quiz.length}</p>
      <p className="mt-1 text-xs text-slate-400">{q.type || q.kind || "Question"}</p>
      {q.prompt.length > 220 ? <details key={`${mobileReview}-${index}-prompt`} className="mt-2"><summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">Show full question</summary><p className="mt-2 break-words text-lg">{q.prompt}</p></details> : <h3 className="mt-2 break-words text-lg font-semibold">{q.prompt}</h3>}
      {q.directions && <p className="mt-2 text-sm text-slate-300">{q.directions}</p>}
      <p className="mt-4 font-semibold text-sm">{mobileCorrect[index] ? <span className="text-emerald-300">✓ Correct</span> : <span className="text-rose-300">× Incorrect</span>}</p>
      <p className="mt-2 break-words text-sm"><span className="text-slate-400">Your answer: </span><span className={mobileCorrect[index] ? "text-emerald-300" : "text-rose-300"}>{reviewAnswer(mobileAttempt, q, mobileResult.answers[index]) ?? "Not answered"}</span></p>
      {!mobileCorrect[index] && <p className="mt-2 break-words text-sm"><span className="text-slate-400">Correct answer: </span><span className="text-emerald-300">{reviewAnswer(mobileAttempt, q, q.answer) ?? "Not available"}</span></p>}
      {q.explanation && <details key={`${mobileReview}-${index}`} className="mt-4 rounded-xl border border-slate-700 p-3"><summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">Show explanation</summary><p className="break-words text-sm text-slate-300">{q.explanation}</p></details>}
    </article>;
  };
  return <dialog ref={dialog} onClose={handleClose} onCancel={handleCancel} onAnimationEnd={handleAnimationEnd} aria-label="Daily Test" className={`ai-study-dialog mx-auto w-[calc(100%-1.5rem)] max-w-2xl max-h-[90dvh] rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/75 ${active ? "max-sm:m-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-full max-sm:max-w-none max-sm:overflow-hidden max-sm:rounded-none max-sm:border-0" : ""}`}>
    <div className={`relative p-4 sm:p-6 ${active ? "max-sm:flex max-sm:h-full max-sm:flex-col max-sm:p-0" : ""}`}>
      <header className={`mb-5 flex items-start justify-between gap-3 ${active ? "max-sm:hidden" : ""}`}><div><h2 id={active ? "daily-test-desktop-title" : "daily-test-title"} className="text-xl font-bold">Daily Test</h2>{!attempt?.result && <><p className="mt-1 text-sm text-slate-300">10 questions. One point per question.</p><p className="text-xs text-slate-400">A test is available every day on the Vietnam calendar.</p></>}</div><button type="button" onClick={close} data-daily-close aria-label="Close test" className="rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800">Close</button></header>
      {active && <header className="shrink-0 border-b border-slate-700 px-4 pb-3 pt-[calc(.75rem+env(safe-area-inset-top))] sm:hidden">
        <div className="flex items-center gap-2"><h2 id="daily-test-mobile-title" className="mr-auto text-2xl font-semibold">Daily Test</h2>
          <button type="button" aria-label="Test help" aria-expanded={panel === "help"} onClick={() => setPanel(p => p === "help" ? null : "help")} className="min-h-11 min-w-11 rounded-xl bg-slate-800">?</button>
          <button type="button" aria-label="Close test" onClick={close} className="min-h-11 min-w-11 rounded-xl bg-slate-800">×</button>
        </div>
        <div className="flex items-center justify-between gap-2 text-sm"><p aria-live="polite" className="text-slate-300">{answered} of {quiz.length} answered</p><button type="button" aria-expanded={panel === "list"} onClick={() => setPanel(p => p === "list" ? null : "list")} className="min-h-11 text-sky-300">Question list <span aria-hidden="true">›</span></button></div>
        <div aria-hidden="true" className="flex gap-1">{quiz.map((q, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${isAnswered(q, i) ? "bg-sky-400" : "bg-slate-700"}`} />)}</div>
      </header>}
      {loading ? <p role="status" className="py-8 text-center">Loading test…</p> : offDay ? <><p role="status" className="py-8 text-center">No test is available today. Please try again later.</p>{history?.length ? <p className="text-sm">{history.length} results in history to review below.</p> : <p className="text-sm text-slate-300">No tests in history yet.</p>}</> : error && !attempt ? <div role="alert" className="py-6 text-center"><p>{error}</p><button type="button" onClick={() => setRetry(x => x + 1)} className="mt-3 rounded-xl bg-sky-600 px-4 py-2 font-semibold">Reload</button></div> : missing.length ? <p role="status" className="py-8 text-center">Missing saved data: {missingNames}.</p> : attempt && !attempt.result ? <>
          <p className="mb-2 hidden text-sm text-slate-300 sm:block">Test for {attempt.day}</p>
          <p aria-live="polite" className="mb-3 hidden text-sky-300 sm:block">Answered {answered}/{quiz.length}</p>
          <section ref={wordBank} data-mobile-bank aria-label="Part II word bank" inert={!showBank} aria-hidden={!showBank} className={`grid shrink-0 transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none sm:hidden ${showBank ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
            <div className="min-h-0 overflow-hidden px-4"><div className="mt-2 rounded-xl border border-slate-700 bg-slate-800/60 p-2">
              <h3 className="mb-1 px-1 text-xs font-semibold text-sky-300">Part II · Word Bank</h3>
              <div className="grid grid-cols-2 gap-2">{words.map((word, n) => {
                const used = taken(n), placed = answers[current] === n;
                return <button key={n} data-bank-word={n} type="button" aria-label={word} disabled={!showBank || pending || used || placed} onClick={() => chooseWord(n)} className={`min-h-11 min-w-0 rounded-lg border border-slate-600 px-2 py-1 text-sm font-medium break-words enabled:bg-slate-800 enabled:hover:border-sky-400 disabled:border-dashed ${used || placed ? "bg-transparent" : "bg-slate-800"}`}><span className={used || placed ? "invisible" : ""}>{word}</span></button>;
              })}</div>
            </div></div>
          </section>
          <div ref={scroller} onScroll={() => flight.current?.abort()} className="min-h-0 flex-1 space-y-4 overflow-y-auto max-sm:px-4 max-sm:py-3 sm:max-h-[48dvh] sm:pr-1">
          {panel === "help" && <aside className="rounded-xl border border-slate-700 bg-slate-800 p-3 text-sm sm:hidden"><p>10 questions. One point per question.</p><p>A test is available every day on the Vietnam calendar.</p><p className="mt-1">Test for {attempt.day}</p></aside>}
          {panel === "list" && <nav aria-label="Question navigation" className="grid grid-cols-5 gap-2 sm:hidden">{quiz.map((q, i) => <button key={i} type="button" aria-current={i === current ? "step" : undefined} aria-label={`Question ${i + 1}: ${isAnswered(q, i) ? "answered" : "unanswered"}`} onClick={() => goTo(i)} className={`min-h-11 rounded-lg border ${isAnswered(q, i) ? "border-sky-400 bg-sky-950 text-sky-200" : "border-slate-600"}`}>{i + 1}</button>)}</nav>}
          {quiz.map((q, i) => {
            const [beforeBlank, afterBlank] = isBank(q) ? q.prompt.split("____", 2) : [];
            const part = q.version === 2 && ({ 0: "I", 4: "II", 7: "III" })[i];
            return <fieldset key={i} className={`min-w-0 sm:rounded-xl sm:border sm:border-slate-700 sm:p-4 ${i === current ? "" : "hidden sm:block"}`} disabled={pending}>
            <legend className="sr-only px-1 text-xs font-semibold text-sky-300 sm:not-sr-only">Question {i + 1} · {q.type}</legend>
            <h3 data-mobile-question={i} tabIndex={-1} className="mb-2 flex items-center justify-between gap-2 text-xs uppercase tracking-wider text-sky-300 sm:hidden"><span>Question {i + 1} / {quiz.length}</span><span className="rounded-full bg-slate-800 px-3 py-1 normal-case tracking-normal">{q.type}</span></h3>
            {part && <><h3 className={`mb-1 text-sm font-semibold ${isBank(q) ? "hidden sm:block" : ""}`}>Part {part} · {q.type}</h3><p className={`mb-3 text-sm text-slate-300 ${isBank(q) ? "hidden sm:block" : ""}`}>Directions: {q.directions}</p></>}
            {q.bank && <section aria-label="Word bank options" className="hidden rounded-xl border border-slate-700 p-4 sm:block"><div className="flex flex-wrap gap-2">{quiz[4].bank.map((word, n) => <button key={n} type="button" disabled={pending || bankTarget === null || [4, 5, 6].some(i => i !== bankTarget && answers[i] === n)} onClick={() => { if (bankTarget === null) return; setAnswers(prev => ({ ...prev, [bankTarget]: n })); setBankTarget(null); }} className="rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-40">{word}</button>)}</div></section>}
            <p className={`mb-3 text-sm font-medium max-sm:mt-3 max-sm:text-xl max-sm:leading-snug ${isBank(q) ? "hidden sm:block" : ""}`}>{q.prompt}</p>
            {isBank(q) && <p className="mt-3 text-xl leading-relaxed sm:hidden">{beforeBlank}<span data-bank-slot={i} className="inline-flex min-h-11 min-w-16 max-w-full items-center justify-center align-middle rounded-md border-b-2 border-sky-400 bg-sky-950 px-2 text-sky-200">{Number.isInteger(answers[i]) ? <button type="button" className="min-h-11 break-words" aria-label={`Blank for question ${i + 1}: ${words[answers[i]]}`} title="Remove answer" onClick={() => chooseWord(undefined, i)}>{words[answers[i]]}</button> : <span aria-label="Empty blank">____</span>}</span>{afterBlank}</p>}
            {q.chunks ? <div className="flex flex-wrap gap-2" aria-label={`Phrases for question ${i + 1}`}>{q.chunks.map((chunk, n) => <button key={n} type="button" disabled={(answers[i] || []).includes(n)} onClick={() => setAnswers(prev => ({ ...prev, [i]: [...(prev[i] || []), n] }))} className="rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40">{chunk}</button>)}<span aria-live="polite" className="basis-full min-h-6">{(answers[i] || []).map(n => q.chunks[n]).join(" ")}</span><button type="button" disabled={pending} onClick={() => setAnswers(prev => ({ ...prev, [i]: [] }))} className="text-xs underline">Clear order</button></div> : isBank(q) ? <div className="hidden space-y-2 sm:block"><button type="button" aria-label={`Blank for question ${i + 1}: ${quiz[4].bank[answers[i]] ?? "empty"}`} aria-pressed={bankTarget === i} onClick={() => setBankTarget(i)} className="rounded-lg border border-slate-600 px-3 py-2 aria-pressed:border-sky-400 aria-pressed:bg-sky-950">{Number.isInteger(answers[i]) ? quiz[4]?.bank?.[answers[i]] : "Choose blank"}</button>{Number.isInteger(answers[i]) && <button type="button" onClick={() => setAnswers(prev => { const next = { ...prev }; delete next[i]; return next; })} className="ml-2 text-xs underline">Clear answer</button>}</div> : <div className="grid gap-2 sm:grid-cols-2">{q.choices.map((choice, n) => <label key={n} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm max-sm:min-h-12 max-sm:rounded-xl max-sm:py-3 max-sm:text-base ${answers[i] === n ? "border-sky-400 bg-sky-950" : "border-slate-700 hover:bg-slate-800 max-sm:bg-slate-800/50"}`}><input className="max-sm:h-5 max-sm:w-5 max-sm:shrink-0 max-sm:accent-sky-400" type="radio" name={`daily-test-${i}`} value={n} checked={answers[i] === n} onChange={() => setAnswers(prev => ({ ...prev, [i]: n }))} />{q.version === 2 ? `${String.fromCharCode(65 + n)}. ` : ""}{choice}</label>)}</div>}
          </fieldset>; })}</div>
          {error && <p role="alert" className="mt-3 max-sm:px-4">{error} <button type="button" onClick={() => setRetry(x => x + 1)} className="underline">Reload to sync</button></p>}
          <footer className="shrink-0 border-t border-slate-700 px-4 pt-3 pb-[calc(.75rem+env(safe-area-inset-bottom))] sm:hidden">
            {current === quiz.length - 1 && answered < quiz.length && <button type="button" className="mb-2 min-h-8 text-sm text-sky-300 underline" onClick={() => goTo(quiz.findIndex((q, i) => !isAnswered(q, i)))}>{quiz.length - answered} unanswered · Go to first</button>}
            <div className="grid grid-cols-2 gap-3">
              <button type="button" disabled={current === 0 || pending} onClick={() => goTo(current - 1)} className="min-h-12 rounded-xl border border-slate-700 bg-slate-800 font-semibold disabled:opacity-40">‹ Previous</button>
              {current < quiz.length - 1 ? <button type="button" disabled={pending} onClick={() => goTo(current + 1)} className="min-h-12 rounded-xl bg-[#7dd3fc] font-bold text-[#082032]">Next ›</button> : <button type="button" disabled={answered !== quiz.length || pending} onClick={submit} className="min-h-12 rounded-xl bg-[#7dd3fc] font-bold text-[#082032] disabled:opacity-40">{pending ? "Submitting…" : "Submit"}</button>}
            </div>
          </footer>
          <p className="mt-2 hidden text-xs text-slate-400 sm:block">Answer every question to unlock submission.</p><footer className="mt-5 hidden justify-end sm:flex"><button type="button" disabled={answered !== quiz.length || pending} onClick={submit} className="rounded-xl bg-sky-600 px-4 py-2 font-semibold disabled:opacity-40">{pending ? "Submitting…" : "Submit"}</button></footer>
      </> : null}
      {!loading && !error && history && (attempt?.result || offDay) && <><section className="mt-6 border-t border-slate-700 pt-4 sm:hidden" aria-label="Mobile test review">
        {panel?.view === "question" && mobileAttempt && mobileQuestion ? <div>
          <button type="button" onClick={() => { resetDeck(); setPanel({ view: "summary" }); requestAnimationFrame(() => { if (dialog.current) dialog.current.scrollTop = reviewScroll.current; }); }} className="min-h-11 rounded-lg px-3 text-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">‹ Back to summary</button>
          <button type="button" hidden={!mobileWrong.length} aria-pressed={panel.wrongOnly} onClick={() => { resetDeck(); setPanel(p => { const next = !p.wrongOnly ? (mobileWrong.includes(p.question) ? p.question : mobileWrong[0]) : p.question; return { ...p, wrongOnly: !p.wrongOnly, question: next }; }); }} className="ml-2 min-h-11 rounded-lg px-3 text-sm text-slate-300 underline">{panel.wrongOnly ? "Show all questions" : "Wrong only"}</button>
          <div ref={deckRef} className="relative mt-3 -mx-3 px-3 overflow-x-clip">
            {deckUnder !== null && <div aria-hidden="true" inert className="pointer-events-none absolute inset-y-0 inset-x-3 overflow-hidden rounded-2xl" style={{ transform: `scale(${(0.97 + deckProgress * 0.03).toFixed(4)})`, opacity: (0.65 + deckProgress * 0.35).toFixed(3), transition: deckTransition }}>{renderCard(deckUnder)}</div>}
            <div onPointerDown={handleDeckDown} onPointerMove={handleDeckMove} onPointerUp={handleDeckUp} onPointerCancel={handleDeckUp} className="relative z-10 rounded-2xl" style={{ touchAction: "pan-y pinch-zoom", transformOrigin: "50% 85%", transform: deck.x ? `translate3d(${deck.x}px, 0, 0) rotate(${(deck.phase === "hint" ? 0 : Math.max(-11, Math.min(11, deck.x / 29))).toFixed(2)}deg)` : undefined, boxShadow: deckProgress > 0 ? `0 ${Math.round(8 + deckProgress * 16)}px ${Math.round(20 + deckProgress * 24)}px rgba(2, 6, 23, ${(0.3 + deckProgress * 0.35).toFixed(2)})` : undefined, transition: deckTransition }}>{renderCard(panel.question ?? 0)}</div>
          </div>
          <div className="sticky bottom-0 mt-4 flex gap-3 border-t border-slate-700 bg-slate-900 p-3 pb-[calc(.75rem+env(safe-area-inset-bottom))]">
            <button type="button" disabled={mobilePrev === null || deck.phase === "throw"} onClick={() => goDeck(-1)} className="min-h-12 flex-1 rounded-xl border border-slate-600 transition-colors duration-300 motion-reduce:transition-none disabled:opacity-40">‹ Previous</button>
            <button type="button" disabled={mobileNext === null || deck.phase === "throw"} onClick={() => goDeck(1)} className="min-h-12 flex-1 rounded-xl bg-emerald-700 font-semibold transition-colors duration-300 motion-reduce:transition-none disabled:opacity-40">Next ›</button>
          </div>
        </div> : <div key="summary" className={!reduced && panel?.view === "summary" ? "review-prev" : ""}>
          {history.length > 0 && <Trend history={history} selected={mobileReview} onSelect={setSelected} />}
          {mobileAttempt ? <><div className="mt-3 rounded-2xl border border-slate-700 bg-slate-950 p-4 transition-colors duration-300 motion-reduce:transition-none"><p className="text-xs text-slate-400">{mobileAttempt.day}</p><p key={mobileAttempt.day} className={`mt-1 text-3xl font-bold text-emerald-300 transition-colors duration-300 motion-reduce:transition-none ${reduced ? "" : "review-fade"}`}>{mobileResult.score}<span className="text-lg text-slate-400">/10</span></p><div role="img" aria-label={`${mobileResult.score} of ${mobileAttempt.quiz.length} correct`} className="mt-3 flex h-3 overflow-hidden rounded-full bg-slate-700">{mobileCorrect.map((ok, i) => <span key={i} className={`h-full flex-1 transition-colors duration-300 motion-reduce:transition-none ${ok ? "bg-emerald-400" : "bg-rose-400"}`} />)}</div><p className="mt-2 text-xs text-slate-400">{mobileCorrect.filter(Boolean).length} correct · {mobileWrong.length} incorrect</p></div>
            {mobileWrong.length > 0 && <button type="button" onClick={() => { reviewScroll.current = dialog.current?.scrollTop ?? 0; setPanel({ view: "question", question: mobileWrong[0], wrongOnly: true }); }} className="mt-4 min-h-12 w-full rounded-xl bg-emerald-700 px-4 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300">Wrong answers ({mobileWrong.length})</button>}
            <h4 className="mt-5 font-semibold">Answer grid</h4><div className="mt-2 grid grid-cols-5 gap-2">{mobileAttempt.quiz.map((q, i) => <button key={i} type="button" onClick={() => { reviewScroll.current = dialog.current?.scrollTop ?? 0; setPanel({ view: "question", question: i, wrongOnly: false }); }} aria-label={`Question ${i + 1}, ${mobileCorrect[i] ? "correct" : "incorrect"}`} className={`min-h-12 rounded-xl border font-semibold transition-colors duration-300 motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 ${mobileCorrect[i] ? "border-emerald-600 bg-emerald-950 text-emerald-200" : "border-rose-700 bg-rose-950 text-rose-200"}`}>{mobileCorrect[i] ? "✓" : "×"} {i + 1}<span className="sr-only"> {mobileCorrect[i] ? "correct" : "incorrect"}</span></button>)}</div>
            {mobileWrong.length === 0 && <p className="mt-3 text-sm text-emerald-300">No wrong answers. Perfect score.</p>}
          </> : <p className="mt-3 text-sm text-slate-300">No completed attempts to review.</p>}
        </div>}
        <style jsx>{`
          .review-prev { animation: review-prev 270ms ease-out both; }
          .review-fade { animation: review-fade 270ms ease-out both; }
          @keyframes review-prev { from { opacity:0; transform:translateX(-16px); } to { opacity:1; transform:translateX(0); } }
          @keyframes review-fade { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:translateY(0); } }
          @media (prefers-reduced-motion: reduce) { .review-prev, .review-fade { animation:none; } }
        `}</style>
      </section><section className="mt-6 hidden border-t border-slate-700 pt-4 sm:block"><h3 className="font-semibold">Performance trends (last 10 exams)</h3><p className="text-xs text-slate-400">Only the last 10 Vietnam-calendar days are kept.</p>{history.length ? <><div className="mt-3 rounded-xl bg-slate-950 p-3 sm:p-4">
        <div className="flex flex-wrap justify-between gap-x-3 text-xs text-slate-300"><span>Score</span>{delta !== null && <span className={delta > 0 ? "text-emerald-300" : "text-slate-300"}>{delta > 0 ? "+" : ""}{delta} points from first test</span>}</div>
        <svg role="img" aria-label="Recent test score chart" viewBox={`0 0 ${chartWidth} 140`} className="mx-auto mt-2 block h-auto max-h-52 w-full">
          {[0, 2, 4, 6, 8, 10].map(score => <g key={score}><line x1="28" x2={chartWidth - 8} y1={chartY(score)} y2={chartY(score)} stroke="#334155"/><text x="20" y={chartY(score) + 4} textAnchor="end" fill="#94a3b8" fontSize="11">{score}</text></g>)}
          {history.length > 1 && <polyline fill="none" stroke="#34d399" strokeWidth="2" points={history.map((item, i) => `${chartX(i)},${chartY(item.result.score)}`).join(" ")} />}
          {history.map((item, i) => <g key={item.day}><circle cx={chartX(i)} cy={chartY(item.result.score)} r="4" fill="#34d399"/><text x={chartX(i)} y={chartY(item.result.score) - 9} textAnchor="middle" fill="#d1fae5" fontSize="12">{item.result.score}/10</text></g>)}
        </svg>
      </div><h4 className="mt-4 text-sm font-semibold">Review answers</h4><div role="group" aria-label="Recent test scores" className="mt-3 flex flex-wrap gap-2">{history.map((item, i) => <button key={item.day} type="button" aria-pressed={selected === i} onClick={() => setSelected(current => current === i ? null : i)} className="rounded-lg border border-slate-600 px-3 py-2 text-xs aria-pressed:border-emerald-400 aria-pressed:bg-emerald-950">{item.day}: {item.result.score}/10</button>)}</div></> : <p className="mt-2 text-sm text-slate-300">No results to display.</p>}{review && <div className="mt-3"><h4 className="font-medium">Review {review.day} · {review.result.score}/10</h4>{review.quiz.map((q, i) => <p key={i} className="mt-2 text-sm">Question {i + 1}: {q.prompt}<br />Your answer: {reviewAnswer(review, q, review.result.answers[i]) ?? "Not answered"}<br />Correct answer: {reviewAnswer(review, q, q.answer)}. {q.explanation}</p>)}</div>}</section></>}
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
