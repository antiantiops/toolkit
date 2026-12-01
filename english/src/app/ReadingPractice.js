"use client";

import { useState } from "react";

const normalize = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase();

function PracticeSet({ title, data, glosses = [], passageVisible = true, onAttempt }) {
  const [values, setValues] = useState({});
  const [evidence, setEvidence] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [hintStage, setHintStage] = useState(0);
  const [showGlosses, setShowGlosses] = useState(false);
  const [helpUsed, setHelpUsed] = useState(false);
  const items = Array.isArray(data?.items) ? data.items : [];
  const sentences = Array.isArray(data?.sentences) ? data.sentences : [];
  if (!sentences.length || !items.length || !Number.isFinite(data?.wordLimit)) return <p role="status">Thiếu đoạn văn, câu hỏi hoặc giới hạn từ để luyện Reading.</p>;
  const score = items.reduce((n, item, i) => n + (normalize(values[i]) === normalize(item.answer) && evidence[i] !== undefined && evidence[i] !== "" && Number(evidence[i]) === item.evidence ? 1 : 0), 0);
  const validAttempt = items.every((item, i) => normalize(values[i]) !== "" && normalize(values[i]).split(" ").length <= data.wordLimit && evidence[i] !== undefined && evidence[i] !== "" && Number.isInteger(Number(evidence[i])) && Number(evidence[i]) >= 0 && Number(evidence[i]) < sentences.length);
  const assisted = helpUsed;
  const hint = () => { setHelpUsed(true); setHintStage(v => v === 0 ? 1 : 2); };

  return <section className="space-y-4 rounded-xl border border-slate-700 p-4" aria-label={title}>
    <h3 className="text-lg font-bold">{title}</h3>
    <p>Điền vào chỗ trống. Giới hạn mỗi câu trả lời: {data.wordLimit} từ.</p>
    {passageVisible && <div className="space-y-2 leading-relaxed">{sentences.map((s, i) => <p key={i} className={hintStage === 2 && items.some(item => Math.abs(i - item.evidence) <= 1) ? "rounded bg-sky-900/40" : ""}><strong>{i + 1}.</strong> {s}</p>)}</div>}
    {!passageVisible && <p role="status">Đoạn văn gốc đang được ẩn cho bước hồi tưởng.</p>}
    <form onSubmit={(e) => { e.preventDefault(); if (validAttempt) { setSubmitted(true); onAttempt?.(); } }} className="space-y-4">
      {items.map((item, i) => <fieldset key={i} className="min-w-0 space-y-2 rounded-lg border border-slate-800 p-3">
        <legend className="px-1">Câu {i + 1}</legend>
        <label className="block break-words" htmlFor={`${title}-${i}`}>{item.prompt}</label>
        <input id={`${title}-${i}`} className="min-h-11 w-full rounded border border-slate-600 bg-slate-950 px-3" value={values[i] ?? ""} onChange={e => setValues(v => ({ ...v, [i]: e.target.value }))} disabled={submitted} />
        <label className="block">Bằng chứng — câu nguồn
          <select className="min-h-11 w-full rounded border border-slate-600 bg-slate-950 px-2" value={evidence[i] ?? ""} onChange={e => setEvidence(v => ({ ...v, [i]: e.target.value }))} disabled={submitted}>
            <option value="">Chọn câu</option>{sentences.map((_, j) => <option key={j} value={j}>{j + 1}</option>)}
          </select>
        </label>
        {submitted && <p role="status">Đáp án {normalize(values[i]) === normalize(item.answer) ? "chính xác" : "chưa chính xác"}. Bằng chứng {Number(evidence[i]) === item.evidence ? "chính xác" : "chưa chính xác"}.</p>}
        {hintStage > 0 && item.typeHint && <p>Gợi ý từ loại: {item.typeHint}</p>}
        {reveal && <div className="break-words text-sm"><p>Đáp án: {item.answer}</p><p>Bằng chứng: câu {item.evidence + 1} — {sentences[item.evidence]}</p>{item.why && <p>Lý do: {item.why}</p>}</div>}
      </fieldset>)}
      {!submitted && <><button className="min-h-11 rounded bg-sky-700 px-4" type="submit">Nộp bài</button>{!validAttempt && <p role="status">Điền câu trả lời không để trống (đúng giới hạn từ) và chọn câu bằng chứng cho từng câu.</p>}</>}
    </form>
    {submitted && <p aria-live="polite">Điểm kết hợp lần đầu: {score}/{items.length}. Lượt làm {assisted ? "có trợ giúp" : "không trợ giúp"}.</p>}
    <div className="flex flex-wrap gap-3">
      {!submitted && glosses.length > 0 && <button type="button" className="underline" onClick={() => { setHelpUsed(true); setShowGlosses(v => !v); }}>Nghĩa tiếng Việt: {showGlosses ? "ẩn" : "hiện"}</button>}
      {!submitted && title.includes("bài nguồn") && <button type="button" className="underline" onClick={hint}>{hintStage === 0 ? "Gợi ý từ loại" : hintStage === 1 ? "Gợi ý vùng bằng chứng" : "Vùng bằng chứng lân cận đã đánh dấu"}</button>}
      {submitted && !reveal && <button type="button" className="underline" onClick={() => setReveal(true)}>Hiện đáp án và bằng chứng</button>}
    </div>
    {showGlosses && <ul aria-label="Từ vựng tiếng Việt">{glosses.map((g, i) => <li key={i}>{g.term}: {g.vi}</li>)}</ul>}
  </section>;
}

export default function ReadingPractice({ reading }) {
  const [stage, setStage] = useState("source");
  const [sourceAttempted, setSourceAttempted] = useState(false);
  const [paraphrase, setParaphrase] = useState("");
  if (!reading?.source || !reading?.transfer) return <p role="status">Thiếu dữ liệu Reading: cần đoạn văn và câu hỏi cho cả bài nguồn lẫn bài chuyển giao.</p>;
  return <div className="space-y-4" key={reading.source.items?.length}>
    {stage === "source" && <>
      <PracticeSet title="IELTS Reading — bài nguồn" data={reading.source} glosses={reading.source.glosses} onAttempt={() => setSourceAttempted(true)} />
      <button type="button" disabled={!sourceAttempted} className="min-h-11 rounded border px-3 disabled:opacity-50" onClick={() => setStage("recall")}>Tiếp tục sang bước hồi tưởng</button>
    </>}
    {stage === "recall" && <section className="space-y-3 rounded-xl border border-slate-700 p-4">
      <h3 className="text-lg font-bold">Hồi tưởng và diễn đạt lại</h3>
      <p>The source is hidden. Paraphrase its main idea in English.</p>
      <textarea aria-label="Diễn đạt lại ý chính" className="min-h-28 w-full rounded border border-slate-600 bg-slate-950 p-3" value={paraphrase} onChange={e => setParaphrase(e.target.value)} />
      <button type="button" className="min-h-11 rounded border px-3" onClick={() => setStage("transfer")}>Hoàn tất hồi tưởng, sang bài chuyển giao</button>
    </section>}
    {stage === "transfer" && <PracticeSet title="Bài chuyển giao do AI tạo — không có gợi ý" data={reading.transfer} />}
  </div>;
}
