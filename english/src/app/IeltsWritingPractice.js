"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLanguage } from "./LanguageContext";
import { translatePage } from "../lib/lookup/page-ui.mjs";
import SpeakBtn from "./SpeakBtn";

const MAX_LIST_ITEMS = 12;
const MAX_LIST_ITEM_CHARS = 400;
const MAX_PROMPT_CHARS = 3000;
const MAX_ANSWER_CHARS = 4000;

const STAGE_LABELS = {
  "Academic Task 1": {
    analyzeHint: "Xác định dạng biểu đồ/bảng/quy trình/bản đồ, đối tượng đo, đơn vị, mốc thời gian và xu hướng chính cần nêu ở overview.",
    draftTitle: "Thực hành viết thử đoạn Overview (hoặc Mở bài + Overview)",
    draftHint: "Tóm tắt 2–3 xu hướng/điểm nổi bật nhất của Academic Task 1; chưa cần liệt kê số liệu chi tiết.",
    draftPlaceholder: "Ví dụ: Overall, ...",
  },
  "General Training Task 1": {
    analyzeHint: "Xác định đối tượng nhận thư, văn phong (formal / semi-formal / informal), mục đích lá thư và đủ các gạch đầu dòng đề yêu cầu.",
    draftTitle: "Thực hành viết thử đoạn mở đầu thư hoặc 1 đoạn thân bài",
    draftHint: "Giữ đúng văn phong theo người nhận và nêu rõ mục đích lá thư hoặc xử lý trọn vẹn 1 bullet point.",
    draftPlaceholder: "Ví dụ: Dear ..., I am writing to ...",
  },
  "Task 2": {
    analyzeHint: "Xác định dạng câu hỏi (opinion / discussion / advantages-disadvantages / problem-solution), từ khóa giới hạn chủ đề và nghĩa vụ trả lời đủ các vế.",
    draftTitle: "Thực hành viết thử Mở bài (Thesis) hoặc 1 đoạn Thân bài",
    draftHint: "Nêu rõ lập trường/quan điểm trả lời trực tiếp câu hỏi hoặc phát triển 1 ý chính kèm giải thích ngắn.",
    draftPlaceholder: "Ví dụ: While some argue that ..., I believe ...",
  },
};

const PRACTICE_TASKS = new Set(Object.keys(STAGE_LABELS));

function isValidSampleDraft(d) {
  return Boolean(
    d &&
      typeof d === "object" &&
      Array.isArray(d.paragraphs) &&
      d.paragraphs.length > 0 &&
      d.paragraphs.every(
        (p) =>
          p &&
          Array.isArray(p.sentences) &&
          p.sentences.length > 0 &&
          p.sentences.every(
            (s) => s && typeof s.en === "string" && s.en.trim() && typeof s.vi === "string" && s.vi.trim()
          )
      )
  );
}

function clampList(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((x) => (typeof x === "string" ? x.trim().slice(0, MAX_LIST_ITEM_CHARS) : ""))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS);
}

function flattenStrategy(strategy) {
  if (!Array.isArray(strategy)) return [];
  const out = [];
  for (const item of strategy) {
    if (typeof item === "string") {
      const s = item.trim().slice(0, MAX_LIST_ITEM_CHARS);
      if (s) out.push(s);
    } else if (item && typeof item === "object") {
      const parts = [item.step, item.goal].filter((v) => typeof v === "string" && v.trim());
      if (Array.isArray(item.tips) && item.tips.length) {
        parts.push(item.tips.filter((t) => typeof t === "string" && t.trim()).join("; "));
      }
      const line = parts.join(" — ").trim().slice(0, MAX_LIST_ITEM_CHARS);
      if (line) out.push(line);
    }
    if (out.length >= MAX_LIST_ITEMS) break;
  }
  return out;
}

function FeedbackBlock({ title, feedback, ptext }) {
  if (!feedback) return null;
  const groups = [
    { key: "strengths", label: ptext("Điểm làm tốt"), items: feedback.strengths, tone: "text-emerald-300" },
    { key: "gaps", label: ptext("Điểm còn thiếu / cần chỉnh"), items: feedback.gaps, tone: "text-amber-300" },
    { key: "nextSteps", label: ptext("Bước tiếp theo"), items: feedback.nextSteps, tone: "text-sky-300" },
  ];
  return (
    <div aria-live="polite" className="mt-3 rounded-xl border border-slate-700/80 bg-slate-950/70 p-3.5 space-y-2.5">
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">{title}</div>
      {groups.map((g) =>
        Array.isArray(g.items) && g.items.length > 0 ? (
          <div key={g.key}>
            <div className={`text-xs font-semibold ${g.tone}`}>{g.label}</div>
            <ul className="mt-1 list-disc pl-5 space-y-1 text-sm text-slate-200">
              {g.items.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null
      )}
    </div>
  );
}

const SAMPLE_URL = "/api/ielts-writing-practice";

async function pollSample(guide, targetLang, signal, onRunning, jobId) {
  const params = new URLSearchParams({ targetLang: targetLang || "vi" });
  if (guide.exerciseId) params.set("exerciseId", guide.exerciseId);
  else {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
      guide.taskType, guide.promptText.trim(), typeof guide.band === "number" ? guide.band : null,
      guide.personalizationId?.trim().toLowerCase() || null,
    ])));
    params.set("contextKey", [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join(""));
  }
  if (jobId) params.set("jobId", jobId);
  for (let i = 0; i < 180; i += 1) {
    if (i > 0 || jobId) await new Promise((resolve) => setTimeout(resolve, 2000));
    signal.throwIfAborted();
    let response;
    try {
      response = await fetch(`${SAMPLE_URL}?${params}`, { signal, cache: "no-store" });
    } catch (err) {
      signal.throwIfAborted();
      if (err instanceof TypeError) continue;
      throw err;
    }
    if ([502, 503, 504].includes(response.status)) continue;
    const data = await response.json().catch(() => null);
    signal.throwIfAborted();
    if ((!params.has("jobId") && response.status === 404) || data?.status === "idle") return null;
    if (!response.ok || data?.status === "failed") throw new Error(data?.error || "Không tải được trạng thái bài mẫu.");
    if (data?.status === "complete" && isValidSampleDraft(data.sampleDraft)) return data.sampleDraft;
    if (data?.status !== "running" || !data.jobId) throw new Error("Không tải được trạng thái bài mẫu.");
    params.set("jobId", data.jobId);
    onRunning();
  }
  throw new Error("Chưa nhận được bài mẫu. Tải lại trang để kiểm tra tiến độ.");
}

export default function IeltsWritingPractice(props) {
  const { targetLang } = useLanguage();
  const { guide } = props;
  const key = JSON.stringify([targetLang, guide?.exerciseId, guide?.taskType, guide?.promptText, guide?.band, guide?.personalizationId]);
  return <WritingPractice key={key} {...props} targetLang={targetLang} />;
}

function WritingPractice({ guide, activeSection = "brief", children, targetLang, clickableText }) {
  const ptext = (text) => translatePage(text, targetLang);

  const analyzeId = useId();
  const draftId = useId();
  const abortRef = useRef(null);
  const reqSeq = useRef(0);
  const sampleAbortRef = useRef(null);
  const sampleSeq = useRef(0);
  const mountedRef = useRef(true);
  const dialogRef = useRef(null);
  const lastTriggerRef = useRef(null);

  const [analysisText, setAnalysisText] = useState("");
  const [analyzeBusy, setAnalyzeBusy] = useState(false);
  const [analyzeError, setAnalyzeError] = useState(null);
  const [analyzeFeedback, setAnalyzeFeedback] = useState(null);

  const [draftText, setDraftText] = useState("");
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState(null);
  const [draftFeedback, setDraftFeedback] = useState(null);

  const [sampleDraft, setSampleDraft] = useState(() => (isValidSampleDraft(guide?.sampleDraft) ? guide.sampleDraft : null));
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState(null);
  const [sampleLang, setSampleLang] = useState("vi");
  const [selectedSentence, setSelectedSentence] = useState(null);
  const [copiedSentence, setCopiedSentence] = useState(false);

  const promptText = useMemo(
    () => (typeof guide?.promptText === "string" ? guide.promptText.trim().slice(0, MAX_PROMPT_CHARS) : ""),
    [guide?.promptText]
  );
  const taskType = PRACTICE_TASKS.has(guide?.taskType) ? guide.taskType : null;
  const canPractice = Boolean(guide?.readable && taskType && promptText);
  const copy = taskType ? STAGE_LABELS[taskType] : null;
  const band = typeof guide?.band === "number" && Number.isFinite(guide.band) ? guide.band : null;

  useEffect(() => {
    reqSeq.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setAnalysisText("");
    setAnalyzeBusy(false);
    setAnalyzeError(null);
    setAnalyzeFeedback(null);
    setDraftText("");
    setDraftBusy(false);
    setDraftError(null);
    setDraftFeedback(null);
    setSampleDraft(isValidSampleDraft(guide?.sampleDraft) ? guide.sampleDraft : null);
    setSampleBusy(false);
    setSampleError(null);
    setSampleLang("vi");
    setSelectedSentence(null);
    setCopiedSentence(false);
    sampleSeq.current += 1;
    sampleAbortRef.current?.abort();
    sampleAbortRef.current = null;
  }, [guide]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      sampleAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!canPractice || !copy) return;
    const seq = ++sampleSeq.current;
    sampleAbortRef.current?.abort();
    const controller = new AbortController();
    sampleAbortRef.current = controller;
    const lookup = async () => {
      try {
        const draft = await pollSample(guide, targetLang, controller.signal, () => setSampleBusy(true));
        if (draft && !controller.signal.aborted && seq === sampleSeq.current) setSampleDraft(draft);
      } catch (err) {
        if (!controller.signal.aborted && seq === sampleSeq.current) setSampleError(ptext(err.message));
      } finally {
        if (!controller.signal.aborted && seq === sampleSeq.current) setSampleBusy(false);
      }
    };
    lookup();
    return () => controller.abort();
  }, [guide, canPractice, copy, taskType, promptText, band, targetLang]);

  useEffect(() => {
    if (activeSection !== "sample") {
      setSelectedSentence(null);
      setCopiedSentence(false);
    }
  }, [activeSection]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (selectedSentence) {
      if (!dlg.open && typeof dlg.showModal === "function") {
        dlg.showModal();
      }
    } else if (dlg.open && typeof dlg.close === "function") {
      dlg.close();
    }
  }, [selectedSentence]);

  const closeModal = () => {
    setSelectedSentence(null);
    setCopiedSentence(false);
    const trigger = lastTriggerRef.current;
    lastTriggerRef.current = null;
    if (trigger && typeof trigger.focus === "function") {
      requestAnimationFrame(() => trigger.focus());
    }
  };

  const openSentenceModal = (st, targetEl) => {
    lastTriggerRef.current = targetEl || document.activeElement;
    setSelectedSentence(st);
    setCopiedSentence(false);
  };

  const handleCopySentence = async () => {
    if (!selectedSentence?.en || typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      setCopiedSentence(false);
      return;
    }
    try {
      await navigator.clipboard.writeText(selectedSentence.en);
      setCopiedSentence(true);
    } catch {
      setCopiedSentence(false);
    }
  };

  if (!canPractice || !copy) return children ?? null;

  const requirements = clampList(guide?.requirements);
  const strategy = flattenStrategy(guide?.strategy);

  const submitStage = async (stage) => {
    const isAnalyze = stage === "analyze";
    const answer = (isAnalyze ? analysisText : draftText).trim();
    if (!answer) {
      if (isAnalyze) setAnalyzeError(ptext("Vui lòng nhập phần phân tích đề trước khi gửi."));
      else setDraftError(ptext("Vui lòng nhập đoạn viết nháp trước khi gửi."));
      return;
    }
    if (answer.length > MAX_ANSWER_CHARS) {
      const msg = ptext(`Nội dung tối đa ${MAX_ANSWER_CHARS} ký tự.`);
      if (isAnalyze) setAnalyzeError(msg);
      else setDraftError(msg);
      return;
    }

    const seq = ++reqSeq.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isAnalyze) {
      setAnalyzeBusy(true);
      setAnalyzeError(null);
    } else {
      setDraftBusy(true);
      setDraftError(null);
    }

    try {
      const res = await fetch("/api/ielts-writing-practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          stage,
          taskType,
          promptText,
          requirements,
          strategy,
          band,
          answer,
          targetLang: targetLang || "vi",
          ...(typeof guide?.personalizationId === "string" && guide.personalizationId.trim()
            ? { personalizationId: guide.personalizationId.trim() }
            : {}),
        }),
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (seq !== reqSeq.current) return;
      if (!res.ok || !data?.feedback) {
        throw new Error(data?.error || ptext("Không nhận được phản hồi lúc này. Vui lòng thử lại."));
      }
      if (isAnalyze) {
        setAnalyzeFeedback(data.feedback);
      } else {
        setDraftFeedback(data.feedback);
      }
    } catch (err) {
      if (err?.name === "AbortError" || seq !== reqSeq.current) return;
      const msg = err?.message || ptext("Không nhận được phản hồi lúc này. Vui lòng thử lại.");
      if (isAnalyze) setAnalyzeError(msg);
      else setDraftError(msg);
    } finally {
      if (seq === reqSeq.current) {
        setAnalyzeBusy(false);
        setDraftBusy(false);
      }
    }
  };

  const fetchSampleDraft = async () => {
    const seq = ++sampleSeq.current;
    sampleAbortRef.current?.abort();
    const controller = new AbortController();
    sampleAbortRef.current = controller;

    setSampleBusy(true);
    setSampleError(null);

    try {
      const res = await fetch(SAMPLE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          stage: "sample",
          taskType,
          promptText,
          requirements,
          strategy,
          band,
          targetLang: targetLang || "vi",
          ...(typeof guide?.exerciseId === "string" && guide.exerciseId.trim() ? { exerciseId: guide.exerciseId.trim() } : {}),
          ...(typeof guide?.personalizationId === "string" && guide.personalizationId.trim()
            ? { personalizationId: guide.personalizationId.trim() }
            : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (controller.signal.aborted || seq !== sampleSeq.current) return;
      const draft = res.status === 202 && data?.jobId
        ? await pollSample(guide, targetLang, controller.signal, () => {}, data.jobId)
        : data?.sampleDraft;
      if (controller.signal.aborted || seq !== sampleSeq.current) return;
      if (!res.ok || !isValidSampleDraft(draft)) {
        throw new Error(data?.error || "Không tạo được bài mẫu IELTS lúc này. Vui lòng thử lại.");
      }
      setSampleDraft(draft);
      setSampleLang("vi");
      setSelectedSentence(null);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== sampleSeq.current || !mountedRef.current) return;
      const msg = err?.message || ptext("Không tạo được bài mẫu IELTS lúc này. Vui lòng thử lại.");
      setSampleError(msg);
    } finally {
      if (seq === sampleSeq.current && mountedRef.current) {
        setSampleBusy(false);
      }
    }
  };

  return (
    <div className="space-y-4">
      {children}

      {(!activeSection || activeSection === "write") && (
      <div className="space-y-4 rounded-xl border border-sky-800/60 bg-slate-950/60 p-4">
        <details className="group">
          <summary className="cursor-pointer list-none flex items-center justify-between gap-2 text-sm font-semibold text-sky-300">
            <span>{ptext("Tự phân tích đề để AI kiểm tra lại (tuỳ chọn)")}</span>
            <span className="text-xs font-normal text-slate-400 group-open:hidden">{ptext("Mở rộng")}</span>
          </summary>

          <p className="mt-2 text-xs text-slate-300 leading-relaxed">{ptext(copy.analyzeHint)}</p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitStage("analyze");
            }}
            className="mt-3 space-y-2.5"
          >
            <label htmlFor={analyzeId} className="block text-xs font-medium text-slate-200">
              {ptext("Dạng bài, từ khóa và nghĩa vụ cần trả lời theo bạn")}
            </label>
            <textarea
              id={analyzeId}
              rows={3}
              maxLength={MAX_ANSWER_CHARS}
              value={analysisText}
              onChange={(e) => setAnalysisText(e.target.value)}
              placeholder={ptext("Ví dụ: Dạng bài..., từ khóa..., cần nêu...")}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-400">
                {analysisText.length}/{MAX_ANSWER_CHARS}
              </span>
              <button
                type="submit"
                disabled={analyzeBusy || draftBusy || !analysisText.trim()}
                aria-busy={analyzeBusy}
                className="min-h-11 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-4 py-2 text-xs sm:text-sm font-semibold text-white transition-colors"
              >
                {analyzeBusy ? ptext("Đang chấm phân tích...") : ptext("Gửi phân tích đề")}
              </button>
            </div>
          </form>

          {analyzeError && (
            <p role="alert" className="mt-2 text-xs text-red-300">
              {analyzeError}
            </p>
          )}
          <FeedbackBlock title={ptext("Phản hồi phần phân tích đề")} feedback={analyzeFeedback} ptext={ptext} />
        </details>

        <div className="border-t border-slate-800 pt-4">
          <h3 className="text-sm font-semibold text-emerald-300">{ptext(copy.draftTitle)}</h3>
          <p className="mt-1 text-xs text-slate-300 leading-relaxed">{ptext(copy.draftHint)}</p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitStage("draft");
            }}
            className="mt-3 space-y-2.5"
          >
            <label htmlFor={draftId} className="block text-xs font-medium text-slate-200">
              {ptext("Đoạn viết nháp ngắn")}
            </label>
            <textarea
              id={draftId}
              rows={4}
              maxLength={MAX_ANSWER_CHARS}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder={ptext(copy.draftPlaceholder)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-400">
                {draftText.length}/{MAX_ANSWER_CHARS}
              </span>
              <button
                type="submit"
                disabled={analyzeBusy || draftBusy || !draftText.trim()}
                aria-busy={draftBusy}
                className="min-h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-4 py-2 text-xs sm:text-sm font-semibold text-white transition-colors"
              >
                {draftBusy ? ptext("Đang góp ý đoạn viết...") : ptext("Gửi đoạn viết để góp ý")}
              </button>
            </div>
          </form>

          {draftError && (
            <p role="alert" className="mt-2 text-xs text-red-300">
              {draftError}
            </p>
          )}
          <FeedbackBlock title={ptext("Phản hồi đoạn viết")} feedback={draftFeedback} ptext={ptext} />
        </div>
      </div>
      )}

      {activeSection === "sample" && (
      <>
      <div className="rounded-xl border border-teal-800/70 bg-slate-950/70 p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-teal-300">
            {ptext("Bài mẫu IELTS tham khảo (song ngữ từng câu)")}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {sampleDraft ? (
              <>
                <div className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setSampleLang("vi")}
                    aria-pressed={sampleLang === "vi"}
                    className={`min-h-[36px] px-3 py-1 rounded-lg transition-colors ${
                      sampleLang === "vi" ? "bg-teal-600 text-white shadow" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {ptext("🇻🇳 Tiếng Việt")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSampleLang("en")}
                    aria-pressed={sampleLang === "en"}
                    className={`min-h-[36px] px-3 py-1 rounded-lg transition-colors ${
                      sampleLang === "en" ? "bg-teal-600 text-white shadow" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {ptext("🇬🇧 English")}
                  </button>
                </div>
                <SpeakBtn
                  text={sampleDraft.paragraphs
                    .flatMap((p) => (p.sentences || []).map((s) => s.en))
                    .filter(Boolean)
                    .join(" ")}
                  lang="en-US"
                  preferOxford={false}
                  lockWhilePlaying
                  aria-label={ptext("Nghe bài mẫu IELTS tiếng Anh")}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 text-slate-200 hover:bg-slate-800 hover:text-white"
                />
              </>
            ) : (
              <button
                type="button"
                onClick={fetchSampleDraft}
                disabled={sampleBusy}
                aria-busy={sampleBusy}
                className="min-h-11 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow transition-colors inline-flex items-center gap-1.5"
              >
                {sampleBusy ? ptext("Đang soạn bài mẫu...") : ptext("✨ Tạo bài mẫu IELTS")}
              </button>
            )}
          </div>
        </div>

        {sampleBusy && <p role="status" aria-live="polite" className="text-xs text-teal-300">{ptext("Bài mẫu đang được tạo nền...")}</p>}

        {sampleError && (
          <p role="alert" className="text-xs text-red-300">
            {sampleError}
          </p>
        )}

        {sampleDraft && (
          <>
            <p className="text-xs text-slate-300 italic">
              {ptext(
                "💡 Mặc định hiển thị tiếng Việt để nắm luồng ý. Bấm vào bất kỳ câu nào để xem câu tiếng Anh tương ứng và cụm từ ăn điểm, hoặc chuyển sang tab 🇬🇧 English."
              )}
            </p>
            <div className="space-y-3">
              {sampleDraft.paragraphs.map((p, pi) => (
                <div key={pi} className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 sm:p-4 space-y-2">
                  {p.part && (
                    <div className="text-xs font-bold text-teal-400 uppercase tracking-wide flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-teal-400 inline-block" />
                      {p.part}
                    </div>
                  )}
                  <div className="text-sm sm:text-base leading-relaxed text-slate-100 space-x-1.5">
                    {(p.sentences || []).map((st, si) => {
                      const displayText = sampleLang === "en" ? st.en : st.vi;
                      return (
                        <span
                          key={si}
                          role="button"
                          tabIndex={0}
                          onClick={(e) => openSentenceModal(st, e.currentTarget)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openSentenceModal(st, e.currentTarget);
                            }
                          }}
                          className="inline cursor-pointer rounded px-1.5 py-0.5 transition-colors hover:bg-teal-900/60 hover:text-teal-200 underline decoration-teal-500/40 decoration-dotted underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950"
                          title={ptext("Bấm để xem đối chiếu song ngữ")}
                        >
                          {displayText}{" "}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <dialog
        ref={dialogRef}
        aria-label={ptext("Chi tiết đối chiếu câu & từ vựng")}
        onCancel={(e) => {
          e.preventDefault();
          closeModal();
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeModal();
        }}
        className="m-auto w-full max-w-xl rounded-t-2xl sm:rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm"
      >
        {selectedSentence && (
          <div className="max-h-[85vh] overflow-y-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <h4 className="text-sm font-semibold text-teal-300">
                {ptext("🔍 Chi tiết đối chiếu câu & từ vựng")}
              </h4>
              <button
                type="button"
                onClick={closeModal}
                aria-label={ptext("Đóng")}
                className="min-h-[36px] min-w-[36px] rounded-lg bg-slate-800 px-2.5 text-sm text-slate-300 hover:bg-slate-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
              >
                ✕
              </button>
            </div>

            <div className="rounded-xl border border-teal-800/60 bg-slate-950/80 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-teal-300">{ptext("🇬🇧 Tiếng Anh:")}</span>
                <div className="flex items-center gap-1.5">
                  <SpeakBtn
                    text={selectedSentence.en}
                    lang="en-US"
                    preferOxford={false}
                    lockWhilePlaying
                    aria-label={ptext("Nghe câu tiếng Anh")}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg bg-teal-900/80 px-2.5 py-1 text-xs text-white hover:bg-teal-800"
                  />
                  <button
                    type="button"
                    onClick={handleCopySentence}
                    aria-label={ptext("Sao chép câu tiếng Anh")}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                  >
                    {copiedSentence ? "✓" : "📋"}
                  </button>
                </div>
              </div>
              <p className="text-sm sm:text-base text-slate-100 leading-relaxed">{clickableText?.(selectedSentence.en, undefined, selectedSentence.en) ?? selectedSentence.en}</p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-1.5">
              <div className="text-xs font-semibold text-slate-300">{ptext("🇻🇳 Nghĩa tiếng Việt:")}</div>
              <p className="text-sm text-slate-200 leading-relaxed">{selectedSentence.vi}</p>
            </div>

            {(selectedSentence.phrases || []).length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2">
                <div className="text-xs font-semibold text-amber-300">{ptext("🧩 Các cụm từ ăn điểm trong câu:")}</div>
                <ul className="space-y-2">
                  {selectedSentence.phrases.map((ph, idx) => (
                    <li key={idx} className="rounded-lg border border-slate-800/80 bg-slate-900/80 p-2.5 text-xs space-y-1">
                      <div className="font-semibold text-teal-200">{clickableText?.(ph.en, undefined, selectedSentence.en) ?? ph.en}</div>
                      {ph.vi && <div className="text-slate-200">{ph.vi}</div>}
                      {ph.note && <div className="text-slate-400 italic">{ph.note}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={closeModal}
                className="min-h-10 rounded-xl bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
              >
                {ptext("Đóng")}
              </button>
            </div>
          </div>
        )}
      </dialog>
      </>
      )}
    </div>
  );
}
