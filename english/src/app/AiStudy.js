"use client";
import { useEffect, useId, useRef, useState } from "react";
import { fetchWithRetry } from "./fetch-helper";
import ReadingPractice from "./ReadingPractice";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_REQUEST_CHARS = 1000;
const REQUEST_CHIPS = ["Giải thích cách làm", "Cho tôi tự làm trước"];
const POST_ACK_TIMEOUT_MS = 15000;
const POLL_INTERVAL_MS = 2500;
const POLL_REQUEST_TIMEOUT_MS = 15000;
const POLL_MAX_DURATION_MS = 4 * 60 * 1000;
const TRANSIENT_POLL_STATUSES = new Set([429, 502, 503, 504]);
const JOB_STAGE_TEXT = {
  sending: "Đang gửi yêu cầu phân tích...",
  queued: "Đã nhận yêu cầu, đang chờ trong hàng đợi...",
  "ai-request": "AI đang đọc đề và tạo hướng dẫn...",
  reconnecting: "Kết nối tạm gián đoạn, đang kiểm tra lại tiến độ...",
};

function waitAbortable(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const MAX_STUDY_BLOCKS = 8;
const MIN_VISUAL_NODES = 2;
const MAX_VISUAL_NODES = 6;
const MINDMAP_DETAIL_COLLAPSE_CHARS = 72;
const ALLOWED_BLOCK_TYPES = new Set([
  "steps",
  "note",
  "mindmap",
  "timeline",
  "chart",
  "practice",
  "matching",
  "flashcards",
]);
const STATIC_BLOCK_TYPES = new Set([
  "steps",
  "note",
  "mindmap",
  "timeline",
  "chart",
]);
const ALLOWED_TONES = new Set(["sky", "emerald", "amber", "violet"]);

const TONE_PALETTE = {
  sky: {
    card: "border-sky-700/50 bg-sky-950/20",
    heading: "text-sky-300",
    badge: "border-sky-600/70 bg-sky-950/90 text-sky-200",
    softBox: "border-sky-800/50 bg-slate-950/75",
    rootNode: "border-sky-500/70 bg-sky-900/50 text-sky-100",
    connector: "border-sky-700/60",
    line: "bg-sky-700/60",
    barFill: "bg-sky-400",
    valueText: "text-sky-200",
    detailSummary: "text-sky-300",
  },
  emerald: {
    card: "border-emerald-700/50 bg-emerald-950/20",
    heading: "text-emerald-300",
    badge: "border-emerald-600/70 bg-emerald-950/90 text-emerald-200",
    softBox: "border-emerald-800/50 bg-slate-950/75",
    rootNode: "border-emerald-500/70 bg-emerald-900/50 text-emerald-100",
    connector: "border-emerald-700/60",
    line: "bg-emerald-700/60",
    barFill: "bg-emerald-400",
    valueText: "text-emerald-200",
    detailSummary: "text-emerald-300",
  },
  amber: {
    card: "border-amber-700/50 bg-amber-950/20",
    heading: "text-amber-300",
    badge: "border-amber-600/70 bg-amber-950/90 text-amber-200",
    softBox: "border-amber-800/50 bg-slate-950/75",
    rootNode: "border-amber-500/70 bg-amber-900/50 text-amber-100",
    connector: "border-amber-700/60",
    line: "bg-amber-700/60",
    barFill: "bg-amber-400",
    valueText: "text-amber-200",
    detailSummary: "text-amber-300",
  },
  violet: {
    card: "border-violet-700/50 bg-violet-950/20",
    heading: "text-violet-300",
    badge: "border-violet-600/70 bg-violet-950/90 text-violet-200",
    softBox: "border-violet-800/50 bg-slate-950/75",
    rootNode: "border-violet-500/70 bg-violet-900/50 text-violet-100",
    connector: "border-violet-700/60",
    line: "bg-violet-700/60",
    barFill: "bg-violet-400",
    valueText: "text-violet-200",
    detailSummary: "text-violet-300",
  },
};

function getValidTone(rawTone, fallback = "sky") {
  const candidate = typeof rawTone === "string" ? rawTone.trim() : "";
  return ALLOWED_TONES.has(candidate) ? candidate : fallback;
}

function getToneStyle(tone, fallback = "sky") {
  return TONE_PALETTE[tone] || TONE_PALETTE[fallback] || TONE_PALETTE.sky;
}

function formatChartValue(value, unit) {
  if (!unit) return String(value);
  return unit === "%" ? `${value}%` : `${value} ${unit}`;
}

function normalizeText(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function getValidBlocks(rawBlocks, { allowInteractive = true } = {}) {
  if (!Array.isArray(rawBlocks)) return [];
  const allowed = allowInteractive ? ALLOWED_BLOCK_TYPES : STATIC_BLOCK_TYPES;
  const out = [];
  for (const raw of rawBlocks.slice(0, MAX_STUDY_BLOCKS)) {
    if (!raw || typeof raw !== "object") continue;
    const type = typeof raw.type === "string" ? raw.type : "";
    if (!allowed.has(type)) continue;

    if (type === "steps") {
      const items = Array.isArray(raw.items)
        ? raw.items.filter((x) => typeof x === "string" && x.trim().length > 0)
        : [];
      if (items.length === 0) continue;
      out.push({
        type: "steps",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        tone: getValidTone(raw.tone, "sky"),
        items,
      });
    } else if (type === "note") {
      const text = typeof raw.text === "string" ? raw.text.trim() : "";
      if (!text) continue;
      out.push({
        type: "note",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        text,
      });
    } else if (type === "mindmap") {
      const root = typeof raw.root === "string" ? raw.root.trim() : "";
      if (!root || !Array.isArray(raw.branches)) continue;
      const branches = raw.branches
        .filter(
          (b) =>
            b &&
            typeof b === "object" &&
            typeof b.label === "string" &&
            b.label.trim().length > 0
        )
        .slice(0, MAX_VISUAL_NODES)
        .map((b) => ({
          label: b.label.trim(),
          detail:
            typeof b.detail === "string" && b.detail.trim().length > 0
              ? b.detail.trim()
              : "",
        }));
      if (branches.length < MIN_VISUAL_NODES) continue;
      out.push({
        type: "mindmap",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        tone: getValidTone(raw.tone, "violet"),
        root,
        branches,
      });
    } else if (type === "timeline") {
      if (!Array.isArray(raw.items)) continue;
      const items = raw.items
        .filter(
          (item) =>
            item &&
            typeof item === "object" &&
            typeof item.label === "string" &&
            item.label.trim().length > 0
        )
        .slice(0, MAX_VISUAL_NODES)
        .map((item) => ({
          label: item.label.trim(),
          detail:
            typeof item.detail === "string" && item.detail.trim().length > 0
              ? item.detail.trim()
              : "",
        }));
      if (items.length < MIN_VISUAL_NODES) continue;
      out.push({
        type: "timeline",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        tone: getValidTone(raw.tone, "emerald"),
        items,
      });
    } else if (type === "chart") {
      if (!Array.isArray(raw.items)) continue;
      const items = raw.items
        .filter(
          (item) =>
            item &&
            typeof item === "object" &&
            typeof item.label === "string" &&
            item.label.trim().length > 0 &&
            typeof item.value === "number" &&
            Number.isFinite(item.value) &&
            item.value >= 0
        )
        .slice(0, MAX_VISUAL_NODES)
        .map((item) => ({
          label: item.label.trim(),
          value: item.value,
        }));
      if (items.length < MIN_VISUAL_NODES) continue;
      out.push({
        type: "chart",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        unit: typeof raw.unit === "string" ? raw.unit.trim() : "",
        tone: getValidTone(raw.tone, "amber"),
        items,
      });
    } else if (type === "practice") {
      const items = Array.isArray(raw.items)
        ? raw.items
            .filter(
              (item) =>
                item &&
                typeof item === "object" &&
                typeof item.prompt === "string" &&
                item.prompt.trim().length > 0
            )
            .map((item) => ({
              prompt: item.prompt,
              choices: Array.isArray(item.choices)
                ? item.choices.filter((c) => typeof c === "string" && c.trim().length > 0)
                : [],
              answers: Array.isArray(item.answers)
                ? item.answers.filter((a) => typeof a === "string" && normalizeText(a) !== "")
                : [],
              hint:
                typeof item.hint === "string" && item.hint.trim().length > 0
                  ? item.hint.trim()
                  : "",
              explanation:
                typeof item.explanation === "string" && item.explanation.trim().length > 0
                  ? item.explanation.trim()
                  : "",
            }))
        : [];
      if (items.length === 0) continue;
      out.push({
        type: "practice",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        items,
      });
    } else if (type === "flashcards") {
      if (!Array.isArray(raw.items) || raw.items.length < 2 || raw.items.length > 12) continue;
      const seen = new Set();
      const items = raw.items.map((item) => {
        if (!item || typeof item.en !== "string" || typeof item.vi !== "string") return null;
        const en = item.en.trim().replace(/\s+/g, " ");
        const vi = item.vi.trim().replace(/\s+/g, " ");
        if (!en || en.length > 100 || !vi || vi.length > 200 || /[<>]/.test(en + vi) || seen.has(en.toLowerCase())) return null;
        seen.add(en.toLowerCase());
        return { en, vi };
      });
      if (items.some((item) => !item)) continue;
      out.push({ type: "flashcards", title: typeof raw.title === "string" ? raw.title.trim() : "", tone: getValidTone(raw.tone, "sky"), items });
    } else if (type === "matching") {
      const m = raw.matching;
      if (
        !m ||
        typeof m !== "object" ||
        !Array.isArray(m.items) ||
        !Array.isArray(m.choices)
      ) {
        continue;
      }
      const choices = m.choices.filter(
        (c) => typeof c === "string" && c.trim().length > 0
      );
      if (choices.length === 0) continue;
      const items = m.items
        .filter(
          (item) =>
            item &&
            typeof item === "object" &&
            typeof item.prompt === "string" &&
            item.prompt.trim().length > 0 &&
            Number.isInteger(item.answerIndex) &&
            item.answerIndex >= 0 &&
            item.answerIndex < choices.length
        )
        .map((item, idx) => ({
          id:
            typeof item.id === "string" || typeof item.id === "number"
              ? String(item.id)
              : String(idx),
          prompt: item.prompt,
          answerIndex: item.answerIndex,
          explanation:
            typeof item.explanation === "string" ? item.explanation.trim() : "",
        }));
      if (items.length === 0) continue;
      out.push({
        type: "matching",
        title: typeof raw.title === "string" ? raw.title.trim() : "",
        matching: {
          instruction:
            typeof m.instruction === "string" ? m.instruction.trim() : "",
          choices,
          items,
        },
      });
    }
  }
  return out;
}

function StepsBlock({ block }) {
  const tone = getToneStyle(block.tone, "sky");
  return (
    <section className={`rounded-xl border p-3.5 space-y-2.5 overflow-hidden ${tone.card}`}>
      {block.title && (
        <h4 className={`text-xs font-semibold uppercase tracking-wider ${tone.heading}`}>
          {block.title}
        </h4>
      )}
      <ol className="space-y-2 text-sm text-slate-100">
        {block.items.map((step, idx) => (
          <li
            key={idx}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 ${tone.softBox}`}
          >
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${tone.badge}`}
            >
              {idx + 1}
            </span>
            <span className="min-w-0 flex-1 whitespace-pre-line break-words leading-relaxed">
              {step}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function MindmapBlock({ block }) {
  const tone = getToneStyle(block.tone, "violet");
  return (
    <section className={`rounded-xl border p-3.5 space-y-2.5 overflow-hidden ${tone.card}`}>
      {block.title && (
        <h4 className={`text-xs font-semibold uppercase tracking-wider ${tone.heading}`}>
          {block.title}
        </h4>
      )}
      <div className="space-y-0">
        <div
          className={`inline-flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold break-words ${tone.rootNode}`}
        >
          <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${tone.barFill}`} />
          <span className="min-w-0 break-words">{block.root}</span>
        </div>
        <ul className={`relative ml-4 border-l-2 pl-3.5 pt-2 space-y-2 ${tone.connector}`}>
          {block.branches.map((branch, idx) => {
            const isLongDetail =
              branch.detail.length > MINDMAP_DETAIL_COLLAPSE_CHARS ||
              branch.detail.includes("\n");
            return (
              <li key={idx} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-3.5 top-4 h-0.5 w-3.5 ${tone.line}`}
                />
                <div className={`rounded-lg border px-3 py-2 ${tone.softBox}`}>
                  <div className="text-sm font-medium leading-snug text-slate-100 break-words">
                    {branch.label}
                  </div>
                  {branch.detail &&
                    (isLongDetail ? (
                      <details className="mt-1.5 text-xs text-slate-300">
                        <summary
                          className={`cursor-pointer select-none font-medium ${tone.detailSummary}`}
                        >
                          Xem chi tiết
                        </summary>
                        <p className="mt-1 whitespace-pre-line break-words leading-relaxed text-slate-200">
                          {branch.detail}
                        </p>
                      </details>
                    ) : (
                      <p className="mt-1 break-words text-xs leading-relaxed text-slate-300">
                        {branch.detail}
                      </p>
                    ))}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function TimelineBlock({ block }) {
  const tone = getToneStyle(block.tone, "emerald");
  return (
    <section className={`rounded-xl border p-3.5 space-y-2.5 overflow-hidden ${tone.card}`}>
      {block.title && (
        <h4 className={`text-xs font-semibold uppercase tracking-wider ${tone.heading}`}>
          {block.title}
        </h4>
      )}
      <ol className="space-y-0">
        {block.items.map((item, idx) => {
          const hasNext = idx < block.items.length - 1;
          return (
            <li key={idx} className="relative flex items-stretch gap-3 pb-2.5 last:pb-0">
              {hasNext && (
                <span
                  aria-hidden="true"
                  className={`absolute left-3 top-6 bottom-0 w-0.5 -translate-x-1/2 ${tone.line}`}
                />
              )}
              <span
                className={`relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${tone.badge}`}
              >
                {idx + 1}
              </span>
              <div className={`min-w-0 flex-1 rounded-lg border px-3 py-2 ${tone.softBox}`}>
                <div className="text-sm font-medium leading-snug text-slate-100 break-words">
                  {item.label}
                </div>
                {item.detail && (
                  <p className="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-slate-300">
                    {item.detail}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ChartBlock({ block }) {
  const tone = getToneStyle(block.tone, "amber");
  const maxValue = block.items.reduce(
    (max, item) => (item.value > max ? item.value : max),
    0
  );
  const scaleMax =
    block.unit === "%" && maxValue > 0 && maxValue <= 100 ? 100 : maxValue;

  return (
    <section className={`rounded-xl border p-3.5 space-y-3 overflow-hidden ${tone.card}`}>
      {(block.title || block.unit) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          {block.title && (
            <h4 className={`text-xs font-semibold uppercase tracking-wider ${tone.heading}`}>
              {block.title}
            </h4>
          )}
          {block.unit && (
            <span className="text-[11px] font-medium text-slate-300">
              Đơn vị: {block.unit}
            </span>
          )}
        </div>
      )}
      <ul className="space-y-2.5">
        {block.items.map((item, idx) => {
          const rawPct = scaleMax > 0 ? (item.value / scaleMax) * 100 : 0;
          const pct = Math.max(0, Math.min(100, Math.round(rawPct * 10) / 10));
          return (
            <li key={idx} className={`rounded-lg border px-3 py-2 space-y-1.5 ${tone.softBox}`}>
              <div className="flex items-baseline justify-between gap-2 text-xs sm:text-sm">
                <span className="min-w-0 font-medium text-slate-100 break-words">
                  {item.label}
                </span>
                <span className={`shrink-0 font-semibold tabular-nums ${tone.valueText}`}>
                  {formatChartValue(item.value, block.unit)}
                </span>
              </div>
              <div
                aria-hidden="true"
                className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800/90"
              >
                <div
                  className={`h-full rounded-full ${tone.barFill}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NoteBlock({ block }) {
  return (
    <section className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3.5 space-y-1.5">
      {block.title && (
        <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
          {block.title}
        </h4>
      )}
      <p className="whitespace-pre-line text-xs sm:text-sm leading-relaxed text-amber-100">
        {block.text}
      </p>
    </section>
  );
}

function PracticeBlock({ block }) {
  const blockId = useId();
  const [values, setValues] = useState({});
  const [checkedItems, setCheckedItems] = useState({});

  const items = block.items;
  const totalItems = items.length;
  const gradableCount = items.reduce(
    (acc, item) => (item.answers.length > 0 ? acc + 1 : acc),
    0
  );
  const ungradedCount = totalItems - gradableCount;
  const answeredCount = items.reduce((acc, item, idx) => {
    const val = values[idx] ?? "";
    const hasVal = item.choices.length > 0 ? val !== "" : normalizeText(val) !== "";
    return hasVal ? acc + 1 : acc;
  }, 0);

  const anyChecked = items.some((_, idx) => Boolean(checkedItems[idx]));
  const allChecked = totalItems > 0 && items.every((_, idx) => Boolean(checkedItems[idx]));

  const correctCount = items.reduce((acc, item, idx) => {
    if (!checkedItems[idx] || item.answers.length === 0) return acc;
    const rawVal = values[idx] ?? "";
    const answerText =
      item.choices.length > 0
        ? rawVal !== ""
          ? item.choices[Number(rawVal)] ?? ""
          : ""
        : rawVal;
    if (normalizeText(answerText) === "") return acc;
    const accepted = item.answers.map(normalizeText);
    return accepted.includes(normalizeText(answerText)) ? acc + 1 : acc;
  }, 0);

  const handleCheckAll = () => {
    const next = {};
    items.forEach((_, idx) => {
      next[idx] = true;
    });
    setCheckedItems(next);
  };

  const handleReset = () => {
    setValues({});
    setCheckedItems({});
  };

  const handleValueChange = (idx, nextVal) => {
    setValues((prev) => ({ ...prev, [idx]: nextVal }));
    setCheckedItems((prev) => {
      if (!prev[idx]) return prev;
      const next = { ...prev };
      delete next[idx];
      return next;
    });
  };

  return (
    <section className="rounded-xl border border-indigo-800/60 bg-slate-950/70 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
          {block.title || "Thực hành"}
        </h4>
        <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200">
          Đã làm: {answeredCount}/{totalItems}
        </span>
      </div>

      <div className="space-y-2.5">
        {items.map((item, idx) => {
          const hasChoices = item.choices.length > 0;
          const isGradable = item.answers.length > 0;
          const rawVal = values[idx] ?? "";
          const hasAnswer = hasChoices ? rawVal !== "" : normalizeText(rawVal) !== "";
          const userAnswerText = hasChoices
            ? rawVal !== ""
              ? item.choices[Number(rawVal)] ?? ""
              : ""
            : rawVal;
          const isChecked = Boolean(checkedItems[idx]);
          const accepted = isGradable ? item.answers.map(normalizeText) : [];
          const isCorrect =
            isChecked &&
            isGradable &&
            hasAnswer &&
            accepted.includes(normalizeText(userAnswerText));

          const inputId = `${blockId}-input-${idx}`;

          return (
            <div
              key={idx}
              className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                !isChecked || !isGradable
                  ? "border-slate-800 bg-slate-900/80"
                  : isCorrect
                    ? "border-emerald-600/70 bg-emerald-950/30"
                    : "border-red-600/70 bg-red-950/30"
              }`}
            >
              {hasChoices ? (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-white leading-relaxed">
                    <span className="mr-1.5 text-xs text-slate-400">{idx + 1}.</span>
                    <span>{item.prompt}</span>
                    {!isGradable && (
                      <span className="ml-2 inline-block rounded-full border border-sky-700/60 bg-sky-950/60 px-2 py-0.5 text-[11px] font-medium text-sky-300 align-middle">
                        Tự luyện
                      </span>
                    )}
                  </legend>
                  <div className="space-y-1.5">
                    {item.choices.map((choice, cIdx) => {
                      const cStr = String(cIdx);
                      const selected = rawVal === cStr;
                      return (
                        <label
                          key={cIdx}
                          className={`flex min-h-11 items-center gap-2.5 rounded-lg border px-3 py-2 text-sm cursor-pointer transition-colors ${
                            selected
                              ? "border-indigo-500 bg-indigo-950/40 text-white"
                              : "border-slate-700 bg-slate-950 text-slate-200 hover:border-slate-500"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`${blockId}-choice-${idx}`}
                            value={cStr}
                            checked={selected}
                            onChange={(e) => handleValueChange(idx, e.target.value)}
                            className="h-4 w-4 shrink-0 accent-indigo-400"
                          />
                          <span className="leading-snug">{choice}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ) : (
                <div className="space-y-1.5">
                  <label
                    htmlFor={inputId}
                    className="block text-sm font-medium text-white leading-relaxed"
                  >
                    <span className="mr-1.5 text-xs text-slate-400">{idx + 1}.</span>
                    <span>{item.prompt}</span>
                    {!isGradable && (
                      <span className="ml-2 inline-block rounded-full border border-sky-700/60 bg-sky-950/60 px-2 py-0.5 text-[11px] font-medium text-sky-300 align-middle">
                        Tự luyện
                      </span>
                    )}
                  </label>
                  <input
                    id={inputId}
                    type="text"
                    value={rawVal}
                    onChange={(e) => handleValueChange(idx, e.target.value)}
                    placeholder="Nhập câu trả lời..."
                    className="min-h-11 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              )}

              {item.hint && (
                <details className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
                  <summary className="cursor-pointer select-none font-medium text-sky-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400">
                    Gợi ý
                  </summary>
                  <p className="mt-1.5 whitespace-pre-line leading-relaxed text-slate-300">
                    {item.hint}
                  </p>
                </details>
              )}

              {isChecked && (
                <div className="text-xs space-y-1 pt-1.5 border-t border-slate-800/80">
                  {!isGradable ? (
                    <div className="font-semibold text-sky-300">Tự luyện</div>
                  ) : isCorrect ? (
                    <div className="font-semibold text-emerald-300">✓ Chính xác</div>
                  ) : (
                    <div className="text-red-300">
                      {hasAnswer ? "✗ Chưa đúng · " : "Chưa trả lời · "}
                      Đáp án đúng:{" "}
                      <span className="font-semibold text-emerald-300">
                        {item.answers.join(" / ")}
                      </span>
                    </div>
                  )}
                  {item.explanation && (
                    <div className="whitespace-pre-line leading-relaxed text-slate-300">
                      {item.explanation}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
        {allChecked && (
          <div role="status" className="text-sm font-semibold text-white">
            {gradableCount > 0 ? (
              <>
                Kết quả:{" "}
                <span className="text-emerald-300">
                  {correctCount}/{gradableCount}
                </span>{" "}
                câu đúng
                {ungradedCount > 0 ? (
                  <span className="ml-1.5 text-xs font-normal text-sky-300">
                    · {ungradedCount} Tự luyện
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-sky-300">Tự luyện · {totalItems} câu</span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 ml-auto w-full sm:w-auto">
          {!allChecked && (
            <button
              type="button"
              disabled={gradableCount > 0 && answeredCount === 0}
              onClick={handleCheckAll}
              className="min-h-11 flex-1 sm:flex-none rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-5 py-2.5 text-sm font-semibold text-white transition-colors"
            >
              {anyChecked ? "Kiểm tra lại" : "Kiểm tra đáp án"}
            </button>
          )}
          {(anyChecked || answeredCount > 0) && (
            <button
              type="button"
              onClick={handleReset}
              className="min-h-11 rounded-xl border border-slate-600 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-slate-800"
            >
              Làm lại
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function MatchingBlock({ title, matching }) {
  // Matching interaction state: selections[itemIdx] = choiceIdx | ""
  const [selections, setSelections] = useState({});
  const [checked, setChecked] = useState(false);

  const resetMatching = () => {
    setSelections({});
    setChecked(false);
  };

  const items = matching?.items || [];
  const choices = matching?.choices || [];
  const totalItems = items.length;
  const answeredCount = items.reduce((acc, _, idx) => {
    const val = selections[idx];
    return val !== undefined && val !== "" ? acc + 1 : acc;
  }, 0);
  const allAnswered = totalItems > 0 && answeredCount === totalItems;

  // Map choiceIdx -> itemIdx that selected it, to keep 1:1 choices clear
  const selectedChoiceOwner = new Map();
  items.forEach((_, idx) => {
    const val = selections[idx];
    if (val !== undefined && val !== "") {
      selectedChoiceOwner.set(Number(val), idx);
    }
  });

  const correctCount = checked
    ? items.reduce(
        (acc, item, idx) => (Number(selections[idx]) === item.answerIndex ? acc + 1 : acc),
        0
      )
    : 0;

  return (
    <div className="rounded-xl border border-sky-800/60 bg-slate-950/70 p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-sky-300">
            {title || "Bài tập nối từ"}
          </div>
          {matching.instruction && (
            <p className="mt-0.5 text-xs sm:text-sm text-slate-300">{matching.instruction}</p>
          )}
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200">
          Tiến độ: {answeredCount}/{totalItems}
        </span>
      </div>

      <div className="space-y-2.5">
        {items.map((item, idx) => {
          const val = selections[idx] ?? "";
          const hasSelection = val !== "";
          const chosenIdx = hasSelection ? Number(val) : -1;
          const isCorrect = checked && chosenIdx === item.answerIndex;

          return (
            <div
              key={item?.id != null ? `${item.id}-${idx}` : idx}
              className={`rounded-xl border p-3 space-y-2 transition-colors ${
                !checked
                  ? "border-slate-800 bg-slate-900/80"
                  : isCorrect
                    ? "border-emerald-600/70 bg-emerald-950/30"
                    : "border-red-600/70 bg-red-950/30"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="text-sm font-medium text-white">
                  <span className="mr-2 text-xs text-slate-400">{idx + 1}.</span>
                  <span>{item.prompt}</span>
                </div>

                <select
                  aria-label={`Chọn đáp án cho mục ${idx + 1}: ${item.prompt}`}
                  value={val}
                  disabled={checked}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSelections((prev) => {
                      const next = { ...prev };
                      if (nextVal !== "") {
                        // Keep 1:1 unique selection: clear previous owner if already assigned
                        for (const [otherIdx, otherVal] of Object.entries(next)) {
                          if (Number(otherIdx) !== idx && otherVal === nextVal) {
                            delete next[otherIdx];
                          }
                        }
                        next[idx] = nextVal;
                      } else {
                        delete next[idx];
                      }
                      return next;
                    });
                  }}
                  className="min-h-11 w-full sm:w-64 shrink-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-80"
                >
                  <option value="">-- Chọn đáp án --</option>
                  {choices.map((choice, cIdx) => {
                    const ownerIdx = selectedChoiceOwner.get(cIdx);
                    const takenElsewhere = ownerIdx !== undefined && ownerIdx !== idx;
                    return (
                      <option key={cIdx} value={String(cIdx)}>
                        {choice}
                        {takenElsewhere ? ` (đang chọn ở câu ${ownerIdx + 1})` : ""}
                      </option>
                    );
                  })}
                </select>
              </div>

              {checked && (
                <div className="text-xs space-y-1 pt-1 border-t border-slate-800/80">
                  {isCorrect ? (
                    <div className="font-semibold text-emerald-300">✓ Chính xác</div>
                  ) : (
                    <div className="text-red-300">
                      ✗ Đáp án đúng:{" "}
                      <span className="font-semibold text-emerald-300">
                        {choices[item.answerIndex]}
                      </span>
                    </div>
                  )}
                  {item.explanation && (
                    <div className="text-slate-300 leading-relaxed">{item.explanation}</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {!checked ? (
          <button
            type="button"
            disabled={!allAnswered}
            onClick={() => setChecked(true)}
            className="min-h-11 w-full sm:w-auto rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-5 py-2.5 text-sm font-semibold text-white transition-colors"
          >
            {allAnswered
              ? "Kiểm tra đáp án"
              : `Chọn đủ ${totalItems} câu để kiểm tra (${answeredCount}/${totalItems})`}
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3 w-full justify-between">
            <div role="status" className="text-sm font-semibold text-white">
              Kết quả: <span className="text-emerald-300">{correctCount}/{totalItems}</span> câu đúng
            </div>
            <button
              type="button"
              onClick={resetMatching}
              className="min-h-11 rounded-xl border border-slate-600 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-slate-800"
            >
              Làm lại bài nối từ
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function FlashcardsBlock({ block }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const item = block.items[index];
  const move = (next) => { setIndex(next); setFlipped(false); };
  return (
    <section className="rounded-xl border border-sky-700/50 bg-sky-950/20 p-3 space-y-3">
      {block.title && <h4 className="text-xs font-semibold text-sky-300">{block.title}</h4>}
      <button type="button" onClick={() => setFlipped((value) => !value)} aria-label={`${flipped ? item.vi : item.en}. ${flipped ? "Tiếng Việt" : "Tiếng Anh"}, thẻ ${index + 1}/${block.items.length}. Nhấn để lật`} className="w-full min-h-28 rounded-lg border border-sky-700 bg-slate-950 p-4 text-center text-lg text-white break-words [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300">
        <span aria-live="polite">{flipped ? item.vi : item.en}</span>
        <span className="block mt-2 text-xs text-sky-300">{flipped ? "Tiếng Việt · chạm để xem tiếng Anh" : "English · chạm để xem nghĩa"}</span>
      </button>
      <progress aria-label="Tiến độ flashcard" className="w-full" max={block.items.length} value={index + 1} />
      <div className="flex items-center justify-between gap-2 text-sm">
        <button type="button" disabled={index === 0} onClick={() => move(index - 1)} className="min-h-11 rounded border px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40">Trước</button>
        <span aria-live="polite">{index + 1} / {block.items.length}</span>
        <button type="button" disabled={index === block.items.length - 1} onClick={() => move(index + 1)} className="min-h-11 rounded border px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40">Tiếp</button>
      </div>
    </section>
  );
}

function renderStudyBlock(block, key) {
  if (block.type === "flashcards") return <FlashcardsBlock key={key} block={block} />;
  if (block.type === "steps") {
    return <StepsBlock key={key} block={block} />;
  }
  if (block.type === "note") {
    return <NoteBlock key={key} block={block} />;
  }
  if (block.type === "mindmap") {
    return <MindmapBlock key={key} block={block} />;
  }
  if (block.type === "timeline") {
    return <TimelineBlock key={key} block={block} />;
  }
  if (block.type === "chart") {
    return <ChartBlock key={key} block={block} />;
  }
  if (block.type === "practice") {
    return <PracticeBlock key={key} block={block} />;
  }
  if (block.type === "matching") {
    return <MatchingBlock key={key} title={block.title} matching={block.matching} />;
  }
  return null;
}

export default function AiStudy({ open, onClose }) {
  const CLOSE_FALLBACK_MS = 300;
  const dialogRef = useRef(null);
  const fileInputRef = useRef(null);
  const uploadAbortRef = useRef(null);
  const uploadSeqRef = useRef(0);
  const inferAbortRef = useRef(null);
  const inferSeqRef = useRef(0);
  const closeTimerRef = useRef(null);
  const isClosingRef = useRef(false);
  const pointerDownInsideRef = useRef(false);
  const pointerUpInsideRef = useRef(false);
  const finalizeCloseRef = useRef(null);

  const titleId = useId();
  const fileId = useId();
  const reqId = useId();

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [uploadStatus, setUploadStatus] = useState("idle"); // idle | uploading | uploaded | error
  const [stagedImageId, setStagedImageId] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [requestText, setRequestText] = useState("");
  const [studyMode, setStudyMode] = useState("legacy");
  const [loading, setLoading] = useState(false);
  const [jobStage, setJobStage] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [resultVersion, setResultVersion] = useState(0);
  const [submittedMode, setSubmittedMode] = useState("legacy");
  const [isClosing, setIsClosing] = useState(false);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      clearCloseTimer();
      isClosingRef.current = false;
      pointerDownInsideRef.current = false;
      pointerUpInsideRef.current = false;
      setIsClosing(false);
      const prev = document.activeElement;
      if (!dlg.open) dlg.showModal();
      return () => {
        clearCloseTimer();
        isClosingRef.current = false;
        pointerDownInsideRef.current = false;
        pointerUpInsideRef.current = false;
        if (dlg.open) dlg.close();
        prev?.focus?.({ preventScroll: true });
      };
    } else {
      clearCloseTimer();
      isClosingRef.current = false;
      pointerDownInsideRef.current = false;
      pointerUpInsideRef.current = false;
      setIsClosing(false);
      if (dlg.open) dlg.close();
    }
  }, [open]);

  useEffect(
    () => () => {
      clearCloseTimer();
      isClosingRef.current = false;
      uploadAbortRef.current?.abort();
      inferAbortRef.current?.abort();
    },
    []
  );

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const applyResult = (nextResult) => {
    setResult(nextResult);
    setResultVersion((v) => v + 1);
  };

  const abortInferenceRequest = () => {
    inferSeqRef.current += 1;
    inferAbortRef.current?.abort();
    inferAbortRef.current = null;
  };

  const abortInference = () => {
    abortInferenceRequest();
    setLoading(false);
    setJobStage(null);
  };

  const abortUpload = () => {
    uploadSeqRef.current += 1;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
  };

  const clearResult = () => {
    abortInference();
    setError(null);
    setResult(null);
  };

  const startUpload = async (targetFile) => {
    if (!targetFile) return;
    abortInference();
    abortUpload();
    const seq = uploadSeqRef.current;
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploadStatus("uploading");
    setStagedImageId(null);
    setUploadError(null);
    setSheetOpen(false);
    setError(null);

    try {
      const fd = new FormData();
      fd.append("image", targetFile);
      const res = await fetch("/api/ai-study", {
        method: "POST",
        body: fd,
        signal: controller.signal,
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (seq !== uploadSeqRef.current) return;
      if (!res.ok || typeof data?.imageId !== "string" || !data.imageId) {
        throw new Error(data?.error || "Không thể tải ảnh lên. Vui lòng thử lại.");
      }
      setStagedImageId(data.imageId);
      setUploadStatus("uploaded");
      setUploadError(null);
      setSheetOpen(true);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== uploadSeqRef.current) return;
      setStagedImageId(null);
      setUploadStatus("error");
      setUploadError(err?.message || "Không thể tải ảnh lên. Vui lòng thử lại.");
      setSheetOpen(false);
    }
  };

  const handleSelectFile = (nextFile) => {
    clearResult();
    abortUpload();
    if (!nextFile) {
      setFile(null);
      setUploadStatus("idle");
      setStagedImageId(null);
      setUploadError(null);
      setSheetOpen(false);
      return;
    }
    if (nextFile.type && !ALLOWED_TYPES.has(nextFile.type.toLowerCase())) {
      setFile(null);
      setUploadStatus("error");
      setStagedImageId(null);
      setUploadError("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.");
      setSheetOpen(false);
      return;
    }
    if (nextFile.size <= 0 || nextFile.size > MAX_BYTES) {
      setFile(null);
      setUploadStatus("error");
      setStagedImageId(null);
      setUploadError("Ảnh phải khác rỗng và tối đa 5 MiB.");
      setSheetOpen(false);
      return;
    }
    setFile(nextFile);
    void startUpload(nextFile);
  };

  const handleRemoveImage = () => {
    clearResult();
    abortUpload();
    setFile(null);
    setUploadStatus("idle");
    setStagedImageId(null);
    setUploadError(null);
    setSheetOpen(false);
  };

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (uploadStatus !== "uploaded" || !stagedImageId || loading) return;

    const trimmed = requestText.trim();
    if (trimmed.length > MAX_REQUEST_CHARS) {
      setError(`Yêu cầu tối đa ${MAX_REQUEST_CHARS} ký tự.`);
      return;
    }

    const seq = ++inferSeqRef.current;
    inferAbortRef.current?.abort();
    const controller = new AbortController();
    inferAbortRef.current = controller;
    const isActive = () => !controller.signal.aborted && seq === inferSeqRef.current;
    const deadline = Date.now() + POLL_MAX_DURATION_MS;

    setSubmittedMode(studyMode);
    setLoading(true);
    setJobStage("sending");
    setError(null);
    setResult(null);

    try {
      let res;
      try {
        res = await fetchWithRetry(
          "/api/ai-study",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-ai-study-job": "1",
            },
            credentials: "same-origin",
            cache: "no-store",
            timeout: POST_ACK_TIMEOUT_MS,
            body: JSON.stringify({
              imageId: stagedImageId,
              ...(studyMode === "reading" ? { mode: "reading" } : {}),
              ...(trimmed ? { request: trimmed } : {}),
            }),
            signal: controller.signal,
          },
          0
        );
      } catch (postErr) {
        if (!isActive() || postErr?.name === "AbortError") return;
        const isTimeout = postErr?.cause?.name === "TimeoutError" || /TimeoutError|timed out/i.test(postErr?.message || "");
        throw new Error(
          isTimeout
            ? "Máy chủ phản hồi quá 15 giây khi bắt đầu phân tích. Vui lòng thử lại."
            : "Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng và thử lại."
        );
      }

      if (!isActive()) return;

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!isActive()) return;
      if (res.status === 404 && data?.code === "STAGED_IMAGE_NOT_FOUND") {
        setStagedImageId(null);
        setUploadStatus("error");
        setUploadError(data?.error || "Ảnh đã hết hạn trên máy chủ. Vui lòng thử tải lại ảnh.");
        setSheetOpen(false);
        return;
      }
      if (res.ok && data?.result) {
        applyResult(data.result);
        setSheetOpen(false);
        return;
      }

      const jobId = typeof data?.jobId === "string" ? data.jobId.trim() : "";
      if (!res.ok || !jobId) {
        throw new Error(
          data?.error ||
            (res.redirected
              ? "Phiên đăng nhập hết hạn. Tải lại trang để đăng nhập."
              : "Không thể phân tích ảnh lúc này. Vui lòng thử lại.")
        );
      }

      setJobStage(data?.stage === "queued" ? "queued" : "ai-request");

      const pollUrl = `/api/ai-study?jobId=${encodeURIComponent(jobId)}`;
      let nextDelayMs = data?.status === "completed" ? 0 : POLL_INTERVAL_MS;
      let transientFailures = 0;

      while (isActive()) {
        if (nextDelayMs > 0) {
          const remainingBeforeWait = deadline - Date.now();
          if (remainingBeforeWait <= 0) {
            throw new Error("Quá thời gian chờ kết quả phân tích (4 phút). Vui lòng thử lại.");
          }
          await waitAbortable(Math.min(nextDelayMs, remainingBeforeWait), controller.signal);
          if (!isActive()) return;
        }

        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error("Quá thời gian chờ kết quả phân tích (4 phút). Vui lòng thử lại.");
        }

        let pollRes;
        try {
          pollRes = await fetchWithRetry(
            pollUrl,
            {
              method: "GET",
              credentials: "same-origin",
              cache: "no-store",
              timeout: Math.min(POLL_REQUEST_TIMEOUT_MS, remaining),
              signal: controller.signal,
            },
            0
          );
        } catch (pollErr) {
          if (!isActive() || pollErr?.name === "AbortError") return;
          transientFailures += 1;
          const remainingAfterErr = deadline - Date.now();
          if (remainingAfterErr <= 1500) {
            throw new Error("Kết nối bị gián đoạn hoặc quá thời gian chờ kết quả. Vui lòng thử lại.");
          }
          setJobStage("reconnecting");
          const backoff = Math.min(10000, POLL_INTERVAL_MS * 2 ** Math.min(transientFailures - 1, 2));
          nextDelayMs = Math.min(backoff, remainingAfterErr - 1000);
          continue;
        }

        if (!isActive()) return;

        if (TRANSIENT_POLL_STATUSES.has(pollRes.status)) {
          await pollRes.body?.cancel().catch(() => {});
          if (!isActive()) return;
          transientFailures += 1;
          const remainingAfterStatus = deadline - Date.now();
          if (remainingAfterStatus <= 1500) {
            throw new Error("Máy chủ đang bận hoặc kết nối gián đoạn. Vui lòng thử lại.");
          }
          const retryAfterSec = Number(pollRes.headers.get("retry-after"));
          const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 0;
          const backoff = Math.max(
            retryAfterMs,
            Math.min(10000, POLL_INTERVAL_MS * 2 ** Math.min(transientFailures - 1, 2))
          );
          if (retryAfterMs > remainingAfterStatus - 1000) {
            throw new Error("Máy chủ đang quá tải trong thời gian chờ. Vui lòng thử lại sau.");
          }
          setJobStage("reconnecting");
          nextDelayMs = Math.min(backoff, remainingAfterStatus - 1000);
          continue;
        }

        let pollData = null;
        try {
          pollData = await pollRes.json();
        } catch {
          pollData = null;
        }

        if (!isActive()) return;

        if (pollRes.status === 404 || pollData?.code === "JOB_NOT_FOUND") {
          throw new Error(pollData?.error || "Yêu cầu đã hết hạn hoặc không tìm thấy. Vui lòng thử lại.");
        }

        if (!pollRes.ok || !pollData) {
          throw new Error(
            pollData?.error ||
              (pollRes.redirected
                ? "Phiên đăng nhập hết hạn. Tải lại trang để đăng nhập."
                : "Không thể kiểm tra tiến độ phân tích. Vui lòng thử lại.")
          );
        }

        transientFailures = 0;

        if (pollData.status === "completed") {
          if (!pollData.result) {
            throw new Error("Dữ liệu kết quả không hợp lệ. Vui lòng thử lại.");
          }
          applyResult(pollData.result);
          setSheetOpen(false);
          return;
        }

        if (pollData.status === "failed") {
          throw new Error(pollData.error || "Không thể phân tích ảnh lúc này. Vui lòng thử lại.");
        }

        if (pollData.status === "running") {
          setJobStage(pollData.stage === "queued" ? "queued" : "ai-request");
          nextDelayMs = POLL_INTERVAL_MS;
          continue;
        }

        throw new Error("Trạng thái xử lý không xác định. Vui lòng thử lại.");
      }
    } catch (err) {
      if (!isActive() || err?.name === "AbortError") return;
      setError(err?.message || "Không thể phân tích ảnh lúc này. Vui lòng thử lại.");
    } finally {
      if (isActive()) {
        setLoading(false);
        setJobStage(null);
      }
    }
  };

  const finalizeClose = () => {
    clearCloseTimer();
    isClosingRef.current = false;
    pointerDownInsideRef.current = false;
    pointerUpInsideRef.current = false;
    setIsClosing(false);
    abortUpload();
    if (uploadStatus === "uploading") {
      setUploadStatus("idle");
      setStagedImageId(null);
    }
    abortInference();
    clearResult();
    const dlg = dialogRef.current;
    if (dlg?.open) dlg.close();
    onClose?.();
  };

  useEffect(() => {
    finalizeCloseRef.current = finalizeClose;
  });

  const handleClose = () => {
    if (isClosingRef.current || !open) return;
    // Abort active requests immediately, keep displayed state stable until exit animation completes.
    abortUpload();
    abortInferenceRequest();

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion || !dialogRef.current) {
      finalizeClose();
      return;
    }

    isClosingRef.current = true;
    setIsClosing(true);
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      if (isClosingRef.current) finalizeCloseRef.current?.();
    }, CLOSE_FALLBACK_MS);
  };

  const handleDialogAnimationEnd = (e) => {
    if (!isClosingRef.current) return;
    if (e.target !== dialogRef.current || e.animationName !== "ai-study-dialog-exit") return;
    finalizeClose();
  };

  const blockWhileClosing = (e) => {
    if (!isClosingRef.current) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const legacyMatching = result?.status === "ok" ? result.matching : null;
  const clarificationBlocks =
    result?.status === "clarification"
      ? getValidBlocks(result.blocks, { allowInteractive: false })
      : [];
  const okBlocks =
    result?.status === "ok"
      ? getValidBlocks(result.blocks, { allowInteractive: true })
      : [];
  const activeBlocks =
    result?.status === "clarification" ? clarificationBlocks : okBlocks;

  const normalizedResultNote =
    typeof result?.note === "string" ? normalizeText(result.note) : "";
  const hasDuplicateNoteBlock =
    normalizedResultNote !== "" &&
    activeBlocks.some(
      (block) => block.type === "note" && normalizeText(block.text) === normalizedResultNote
    );
  const showUniqueResultNote = normalizedResultNote !== "" && !hasDuplicateNoteBlock;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-closing={isClosing ? "true" : undefined}
      onAnimationEnd={handleDialogAnimationEnd}
      onPointerDown={(e) => {
        pointerDownInsideRef.current = e.target !== dialogRef.current;
        pointerUpInsideRef.current = false;
      }}
      onPointerUp={(e) => {
        pointerUpInsideRef.current = e.target !== dialogRef.current;
      }}
      onPointerCancel={() => {
        pointerDownInsideRef.current = false;
        pointerUpInsideRef.current = false;
      }}
      onClickCapture={blockWhileClosing}
      onSubmitCapture={blockWhileClosing}
      onChangeCapture={blockWhileClosing}
      onKeyDownCapture={blockWhileClosing}
      onDropCapture={blockWhileClosing}
      onPasteCapture={blockWhileClosing}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onClick={(e) => {
        const notTrueBackdrop = pointerDownInsideRef.current || pointerUpInsideRef.current;
        pointerDownInsideRef.current = false;
        pointerUpInsideRef.current = false;
        if (e.target === dialogRef.current && !notTrueBackdrop) handleClose();
      }}
      className="ai-study-dialog m-0 sm:m-auto h-[100dvh] max-h-[100dvh] w-full max-w-full sm:h-auto sm:max-h-[92dvh] sm:w-[calc(100%-2rem)] sm:max-w-2xl rounded-none sm:rounded-2xl border-0 sm:border sm:border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/80 overflow-hidden"
    >
      <div className="relative flex h-full max-h-[100dvh] sm:max-h-[92dvh] flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-3 sm:px-6 sm:py-4 shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base sm:text-lg font-bold text-white truncate">
              ✨ AI Study
            </h2>
            <p className="text-xs text-slate-400">
              Tải ảnh bài tập để nhận hướng dẫn và bài nối từ tương tác
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng AI Study"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xl text-slate-400 hover:bg-slate-800 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 space-y-4">
          <div>
            <label htmlFor={fileId} className="block text-xs font-semibold uppercase tracking-wider text-sky-300 mb-2">
              Ảnh bài học / bài tập (JPEG, PNG, WebP · tối đa 5 MiB)
            </label>

            {previewUrl ? (
              <div className="rounded-xl border border-sky-600/50 bg-slate-950/60 p-3 space-y-2.5">
                <img
                  src={previewUrl}
                  alt="Xem trước ảnh bài học"
                  className="max-h-56 w-full object-contain rounded-lg bg-slate-950"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  <div className="min-w-0 space-y-0.5">
                    <div className="truncate max-w-[220px] sm:max-w-xs">{file?.name}</div>
                    {uploadStatus === "uploading" && (
                      <div role="status" className="flex items-center gap-1.5 text-sky-300">
                        <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
                        <span>Đang tải ảnh…</span>
                      </div>
                    )}
                    {uploadStatus === "uploaded" && (
                      <div role="status" className="font-medium text-emerald-300">
                        ✓ Đã tải ảnh lên
                      </div>
                    )}
                    {uploadStatus === "error" && (
                      <div role="alert" className="font-medium text-red-300">
                        {uploadError || "Tải ảnh thất bại"}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {uploadStatus === "error" && file && (
                      <button
                        type="button"
                        onClick={() => startUpload(file)}
                        className="min-h-10 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Thử lại tải ảnh
                      </button>
                    )}
                    {uploadStatus === "uploaded" && !sheetOpen && (
                      <button
                        type="button"
                        onClick={() => setSheetOpen(true)}
                        className="min-h-10 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        {result ? "Hỏi lại với ảnh này" : "Nhập yêu cầu"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-10 rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      Đổi ảnh
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="min-h-10 rounded-lg border border-red-800/70 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/50"
                    >
                      Xóa ảnh
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-xl border-2 border-dashed border-sky-600/50 hover:border-sky-400 bg-slate-950/40 px-4 py-6 text-center transition-colors"
                >
                  <div className="text-2xl mb-1.5" aria-hidden="true">📷</div>
                  <div className="text-sm font-semibold text-slate-200">Chọn ảnh bài tập để học</div>
                  <div className="mt-1 text-xs text-slate-400">JPEG, PNG hoặc WebP · ≤ 5 MiB</div>
                </button>
                {uploadStatus === "error" && uploadError && (
                  <div role="alert" className="rounded-xl border border-red-700/70 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200">
                    {uploadError}
                  </div>
                )}
              </div>
            )}

            <input
              id={fileId}
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                const chosen = e.target.files?.[0] || null;
                handleSelectFile(chosen);
                e.target.value = "";
              }}
            />
          </div>

          {loading && !sheetOpen && (
            <div role="status" className="rounded-xl border border-sky-800/70 bg-sky-950/30 px-4 py-3 text-xs sm:text-sm text-sky-200 flex items-center gap-2.5">
              <span className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
              <span>{JOB_STAGE_TEXT[jobStage] || JOB_STAGE_TEXT["ai-request"]}</span>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl border border-red-700/70 bg-red-950/50 px-4 py-3 text-sm text-red-200 flex items-start justify-between gap-3">
              <div className="space-y-2">
                <div>{error}</div>
                {uploadStatus === "uploaded" && stagedImageId && !loading && (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    className="min-h-9 rounded-lg bg-red-800/70 hover:bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Thử lại phân tích
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Đóng thông báo lỗi"
                className="shrink-0 rounded-lg px-2 py-1 text-xs text-red-300 hover:bg-red-900/50"
              >
                ✕
              </button>
            </div>
          )}

          {result && result.status === "clarification" && (
            <div role="status" className="rounded-xl border border-amber-600/70 bg-amber-950/40 p-4 space-y-3 text-sm text-amber-100">
              {result.title && (
                <div className="font-semibold text-amber-300">{result.title}</div>
              )}
              {showUniqueResultNote && (
                <p className="whitespace-pre-line leading-relaxed">{result.note}</p>
              )}
              {clarificationBlocks.length > 0 && (
                <div className="space-y-3">
                  {clarificationBlocks.map((block, idx) =>
                    renderStudyBlock(block, `clarification-${resultVersion}-${idx}`)
                  )}
                </div>
              )}
            </div>
          )}

          {submittedMode === "reading" && result?.status === "ok" && !result.reading && (
            <p role="status" className="rounded border border-amber-700 p-3">Thiếu đoạn văn, câu hỏi hoặc giới hạn từ để luyện Reading.</p>
          )}

          {result && result.status === "ok" && result.reading && (
            <ReadingPractice key={`reading-${resultVersion}`} reading={result.reading} />
          )}

          {result && result.status === "ok" && !result.reading && (
            <div className="space-y-4 border-t border-slate-800 pt-4">
              {result.title && (
                <h3 className="text-base font-bold text-white">{result.title}</h3>
              )}

              {okBlocks.length > 0 ? (
                <>
                  {showUniqueResultNote && (
                    <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 text-xs sm:text-sm text-amber-200 whitespace-pre-line">
                      {result.note}
                    </div>
                  )}
                  <div className="space-y-3.5">
                    {okBlocks.map((block, idx) =>
                      renderStudyBlock(block, `ok-${resultVersion}-${idx}`)
                    )}
                  </div>
                </>
              ) : (
                <>
                  {result.note && (
                    <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 text-xs sm:text-sm text-amber-200 whitespace-pre-line">
                      {result.note}
                    </div>
                  )}

                  {result.guide && (
                    <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-3.5 space-y-1.5">
                      <div className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                        Hướng dẫn làm bài
                      </div>
                      <p className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
                        {result.guide}
                      </p>
                    </div>
                  )}

                  {legacyMatching && (
                    <MatchingBlock
                      key={`legacy-matching-${resultVersion}`}
                      matching={legacyMatching}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {uploadStatus === "uploaded" && sheetOpen && (
          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-t border-slate-700 bg-slate-900/95 px-4 py-3.5 sm:px-6 space-y-3 shadow-[0_-12px_32px_rgba(2,6,23,0.75)]"
          >
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={reqId} className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                Yêu cầu thêm (không bắt buộc)
              </label>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                Thu gọn
              </button>
            </div>

            <fieldset className="space-y-1">
              <legend className="text-xs font-semibold text-slate-300">Chế độ luyện tập</legend>
              <div className="flex flex-wrap gap-3 text-sm text-slate-200">
                <label className="flex items-center gap-2"><input type="radio" name="study-mode" value="legacy" checked={studyMode === "legacy"} onChange={() => setStudyMode("legacy")} /> IELTS và bài tập cũ</label>
                <label className="flex items-center gap-2"><input type="radio" name="study-mode" value="reading" checked={studyMode === "reading"} onChange={() => setStudyMode("reading")} /> IELTS Reading</label>
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              {REQUEST_CHIPS.map((chip) => {
                const selected = requestText.trim() === chip;
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setRequestText(chip)}
                    className={`min-h-9 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      selected
                        ? "border-sky-400 bg-sky-600/30 text-sky-200"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>

            <textarea
              id={reqId}
              rows={2}
              maxLength={MAX_REQUEST_CHARS}
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
              placeholder="Ví dụ: Hướng dẫn bài 3.1 hoặc tạo bài nối từ..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />

            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-400">
                {requestText.length}/{MAX_REQUEST_CHARS}
              </span>
              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="min-h-11 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-6 py-2.5 text-sm font-semibold text-white transition-colors"
              >
                {loading ? "Đang phân tích..." : "Bắt đầu"}
              </button>
            </div>

            {loading && (
              <div
                role="status"
                className="rounded-xl border border-sky-800/70 bg-sky-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-sky-200 flex items-center gap-2.5"
              >
                <span className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
                <span>{JOB_STAGE_TEXT[jobStage] || JOB_STAGE_TEXT["ai-request"]}</span>
              </div>
            )}
          </form>
        )}
      </div>
    </dialog>
  );
}
