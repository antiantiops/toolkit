"use client";
import { useEffect, useId, useRef, useState } from "react";
import { fetchWithRetry, parseApiResponse } from "./fetch-helper";
import SpeakBtn from "./SpeakBtn";
import ImageCrop from "./ImageCrop";
import {
  ALLOWED_IMAGE_MIME,
  BAND_OPTIONS,
  MAX_IMAGE_BYTES,
  MAX_STORY_CHARS,
  PART_KEYS,
  parseTargetBand,
} from "../lib/ielts-speaking.mjs";

const PART_TABS = [
  { key: "part1", label: "Part 1", subtitle: "Giới thiệu & Hỏi đáp" },
  { key: "part2", label: "Part 2", subtitle: "Cue Card (1–2 phút)" },
  { key: "part3", label: "Part 3", subtitle: "Thảo luận mở rộng" },
];

const EMPTY_STORIES = {};
const EMPTY_GUIDES = {};
const EMPTY_TOPICS = { part1: null, part3: null };

const PART2_PREP_MS = 60 * 1000;
const PART2_SPEAK_MIN_SECONDS = 60;
const PART2_SPEAK_MAX_MS = 120 * 1000;
const PART2_MAX_NOTES_CHARS = 1500;
const PART2_PREP_HINTS = [
  {
    key: "story",
    range: "0–10s",
    title: "Chọn câu chuyện",
    hint: "Chọn ngay 1 trải nghiệm quen thuộc, dễ kể (không cần độc đáo).",
    announcement: "Bắt đầu chuẩn bị 60 giây. 10 giây đầu: chọn nhanh một câu chuyện dễ kể.",
  },
  {
    key: "keywords",
    range: "10–50s",
    title: "Ghi từ khóa",
    hint: "Ghi 2–3 từ khóa và 1 chi tiết (ai, ở đâu, vì sao) cho từng gợi ý.",
    announcement: "Còn 50 giây: ghi từ khóa và chi tiết theo từng gợi ý trên Cue Card.",
  },
  {
    key: "opening",
    range: "50–60s",
    title: "Chốt câu mở đầu",
    hint: "Nhẩm sẵn câu mở đầu để vào bài nói tự nhiên, không ngập ngừng.",
    announcement: "10 giây cuối: chốt câu mở đầu để sẵn sàng nói.",
  },
];

const INITIAL_PART2_PRACTICE = {
  phase: "idle", // idle | prep | speaking | review
  startedAtMs: null,
  deadlineMs: null,
  nowMs: null,
  spokenSeconds: 0,
  announcement: "",
};

function formatPart2Clock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getPart2PrepHintIndex(elapsedSeconds) {
  if (elapsedSeconds < 10) return 0;
  if (elapsedSeconds < 50) return 1;
  return 2;
}

function advancePart2PracticeState(prev, nowMs) {
  if (prev.phase === "prep") {
    const started = prev.startedAtMs ?? nowMs;
    const deadline = prev.deadlineMs ?? started + PART2_PREP_MS;
    const remainingMs = Math.max(0, deadline - nowMs);
    if (remainingMs <= 0) {
      return {
        phase: "speaking",
        startedAtMs: nowMs,
        deadlineMs: nowMs + PART2_SPEAK_MAX_MS,
        nowMs,
        spokenSeconds: 0,
        announcement: "Hết 60 giây chuẩn bị. Ghi chú đã chuyển sang chỉ đọc. Bắt đầu nói tối đa 2 phút.",
      };
    }
    const elapsedSec = Math.max(0, Math.floor((nowMs - started) / 1000));
    const nextRemSec = Math.ceil(remainingMs / 1000);
    const prevRemSec =
      prev.nowMs != null ? Math.ceil(Math.max(0, deadline - prev.nowMs) / 1000) : null;
    const prevElapsedSec =
      prev.nowMs != null ? Math.max(0, Math.floor((prev.nowMs - started) / 1000)) : null;
    const nextAnnouncement = PART2_PREP_HINTS[getPart2PrepHintIndex(elapsedSec)].announcement;
    if (
      prevRemSec === nextRemSec &&
      prevElapsedSec === elapsedSec &&
      prev.announcement === nextAnnouncement
    ) {
      return prev;
    }
    return {
      ...prev,
      nowMs,
      announcement: nextAnnouncement,
    };
  }
  if (prev.phase === "speaking") {
    const started = prev.startedAtMs ?? nowMs;
    const deadline = prev.deadlineMs ?? started + PART2_SPEAK_MAX_MS;
    const remainingMs = Math.max(0, deadline - nowMs);
    const elapsedSec = Math.min(120, Math.max(0, Math.floor((nowMs - started) / 1000)));
    if (remainingMs <= 0) {
      return {
        phase: "review",
        startedAtMs: null,
        deadlineMs: null,
        nowMs,
        spokenSeconds: 120,
        announcement: "Hết 2 phút nói. Chuyển sang bước xem lại ghi chú và gợi ý.",
      };
    }
    const nextRemSec = Math.ceil(remainingMs / 1000);
    const prevRemSec =
      prev.nowMs != null ? Math.ceil(Math.max(0, deadline - prev.nowMs) / 1000) : null;
    const minReachedMsg = "Đã đủ 1 phút nói. Bạn có thể bấm Hoàn thành hoặc tiếp tục nói đến 2 phút.";
    const nextAnnouncement =
      elapsedSec >= PART2_SPEAK_MIN_SECONDS ? minReachedMsg : prev.announcement;
    if (
      prevRemSec === nextRemSec &&
      prev.spokenSeconds === elapsedSec &&
      prev.announcement === nextAnnouncement
    ) {
      return prev;
    }
    return {
      ...prev,
      nowMs,
      spokenSeconds: elapsedSec,
      announcement: nextAnnouncement,
    };
  }
  return prev;
}

function guideKeyFor(partKey, topicId) {
  return partKey === "part2" ? "part2" : `${partKey}:${topicId || ""}`;
}

const cleanMindLabel = (t = "") => t.replace(/^\s*\d+\s*[.):\-–—]\s*/, "").trim() || t;

const MINDSET_SLOTS = [
  {
    slot: "top",
    mobile: (count) =>
      count === 1
        ? "col-span-2 row-start-1 justify-self-center max-w-[16rem]"
        : "col-start-1 row-start-1 self-end",
    desktop: "md:col-start-1 md:col-span-5 md:row-start-1 md:justify-self-center md:self-center md:max-w-md",
  },
  {
    slot: "right",
    mobile: () => "col-start-2 row-start-1 self-end",
    desktop: "md:col-start-5 md:col-span-1 md:row-start-3 md:justify-self-start md:self-center md:max-w-xs",
  },
  {
    slot: "bottom",
    mobile: (count) =>
      count === 3
        ? "col-span-2 row-start-5 justify-self-center max-w-[16rem]"
        : "col-start-2 row-start-5 self-start",
    desktop: "md:col-start-1 md:col-span-5 md:row-start-5 md:justify-self-center md:self-center md:max-w-md",
  },
  {
    slot: "left",
    mobile: () => "col-start-1 row-start-5 self-start",
    desktop: "md:col-start-1 md:col-span-1 md:row-start-3 md:justify-self-end md:self-center md:max-w-xs",
  },
];

const COMPRESSION_STEPS = [
  { maxDim: 2560, qualities: [0.85, 0.72] },
  { maxDim: 2048, qualities: [0.78, 0.65] },
  { maxDim: 1600, qualities: [0.72, 0.58] },
  { maxDim: 1280, qualities: [0.65, 0.5] },
  { maxDim: 960, qualities: [0.55, 0.42] },
];

function compressedJpegName(name) {
  const raw = String(name || "").trim();
  if (!raw) return "speaking-prompt.jpg";
  const stem = raw.replace(/\.[^./\\]+$/, "");
  return `${stem || "speaking-prompt"}.jpg`;
}

async function decodeImageSource(file, signal) {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (signal?.aborted) {
        bitmap.close?.();
        throw new DOMException("Aborted", "AbortError");
      }
      if (!Number.isFinite(bitmap.width) || !Number.isFinite(bitmap.height) || bitmap.width <= 0 || bitmap.height <= 0) {
        bitmap.close?.();
        throw new Error("Không đọc được kích thước hợp lệ của ảnh.");
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close?.(),
      };
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
    }
  }

  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error("Trình duyệt không hỗ trợ xử lý ảnh tự động.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      const onAbort = () => {
        el.onload = null;
        el.onerror = null;
        el.src = "";
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      el.onload = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(el);
      };
      el.onerror = () => {
        signal?.removeEventListener("abort", onAbort);
        reject(new Error("Không đọc được ảnh này trên trình duyệt. Vui lòng chọn ảnh JPEG, PNG hoặc WebP hợp lệ khác."));
      };
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error("Không đọc được kích thước hợp lệ của ảnh.");
    }
    return {
      source: img,
      width,
      height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToJpegBlob(canvas, quality) {
  if (typeof canvas?.toBlob !== "function") {
    return Promise.reject(new Error("Trình duyệt không hỗ trợ nén ảnh JPEG."));
  }
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob || null), "image/jpeg", quality);
  });
}

async function compressOversizedImage(inputFile, signal) {
  const decoded = await decodeImageSource(inputFile, signal);
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (!canvas) {
    decoded.cleanup();
    throw new Error("Trình duyệt không tạo được bộ xử lý ảnh.");
  }

  let drawnW = 0;
  let drawnH = 0;
  let lowestQualityForDims = Infinity;

  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Trình duyệt không tạo được bộ xử lý ảnh.");
    }

    for (const step of COMPRESSION_STEPS) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

      const scale = Math.min(1, step.maxDim / Math.max(decoded.width, decoded.height));
      const targetW = Math.max(1, Math.round(decoded.width * scale));
      const targetH = Math.max(1, Math.round(decoded.height * scale));

      if (targetW !== drawnW || targetH !== drawnH) {
        canvas.width = targetW;
        canvas.height = targetH;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
        drawnW = targetW;
        drawnH = targetH;
        lowestQualityForDims = Infinity;
      }

      for (const quality of step.qualities) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (quality >= lowestQualityForDims) continue;
        lowestQualityForDims = quality;

        const blob = await canvasToJpegBlob(canvas, quality);
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (blob && blob.size > 0 && blob.size <= MAX_IMAGE_BYTES) {
          return new File([blob], compressedJpegName(inputFile.name), {
            type: "image/jpeg",
            lastModified: inputFile.lastModified || Date.now(),
          });
        }
      }
    }

    throw new Error(
      "Không thể nén ảnh xuống ≤ 4 MiB mà vẫn giữ độ rõ. Vui lòng chụp lại gần hơn hoặc chọn ảnh có độ phân giải thấp hơn."
    );
  } finally {
    decoded.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

export default function IeltsSpeaking({ clickableText }) {
  const wordText = (t) => (clickableText ? clickableText(t || "") : t);
  const isEnglishText = (t) => Boolean(t && /[A-Za-z]/.test(t) && !/[\u00C0-\u024F\u1E00-\u1EFF]/.test(t));
  const mindText = (t) => (isEnglishText(t) ? wordText(t) : t);
  const speakBtn = (text, label, visible = false) => {
    const clean = String(text ?? "").trim();
    if (!clean) return null;
    return (
      <SpeakBtn
        text={clean}
        lang="en-US"
        preferOxford={false}
        aria-label={label}
        title={label}
        children={visible ? label : undefined}
        className="ml-1.5 inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/80 px-1.5 py-0.5 text-xs text-slate-200 align-middle hover:bg-slate-800 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
      />
    );
  };
  const fileInputId = useId();
  const bandSelectId = useId();
  const storyInputId = useId();
  const part2NotesId = useId();

  const fileRef = useRef(null);
  const filePrepAbortRef = useRef(null);
  const filePrepSeqRef = useRef(0);
  const analyzeAbortRef = useRef(null);
  const guideAbortRef = useRef(null);
  const analyzeSeqRef = useRef(0);
  const guideSeqRef = useRef(0);
  const prefLoadAbortRef = useRef(null);
  const prefLoadSeqRef = useRef(0);
  const prefSaveAbortRef = useRef(null);
  const prefEditSeqRef = useRef(0);
  const prefDirtyRef = useRef(false);
  const prefSaveChainRef = useRef(Promise.resolve());

  const [file, setFile] = useState(null);
  const [cropFile, setCropFile] = useState(null);
  const [preparingFile, setPreparingFile] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [band, setBand] = useState("6.5");
  const [prefStatus, setPrefStatus] = useState("idle"); // idle | loading | saving | saved | loadError | saveError
  const [prefError, setPrefError] = useState(null);
  const [lastDesiredBand, setLastDesiredBand] = useState(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState(null);
  const [analysis, setAnalysis] = useState(null);

  const [activePart, setActivePart] = useState("part1");
  const [selectedTopics, setSelectedTopics] = useState(EMPTY_TOPICS);
  const [questionsExpanded, setQuestionsExpanded] = useState(false);
  const [stories, setStories] = useState(EMPTY_STORIES);
  const [guides, setGuides] = useState(EMPTY_GUIDES);
  const [fingerprint, setFingerprint] = useState(null);
  const [guidingKey, setGuidingKey] = useState(null);
  const [guideError, setGuideError] = useState(null);
  const [part2Practice, setPart2Practice] = useState(INITIAL_PART2_PRACTICE);
  const [part2Notes, setPart2Notes] = useState("");

  const resetPart2Practice = () => {
    setPart2Practice(INITIAL_PART2_PRACTICE);
    setPart2Notes("");
  };

  const startPart2Practice = () => {
    const nowMs = Date.now();
    setPart2Notes("");
    setPart2Practice({
      phase: "prep",
      startedAtMs: nowMs,
      deadlineMs: nowMs + PART2_PREP_MS,
      nowMs,
      spokenSeconds: 0,
      announcement: PART2_PREP_HINTS[0].announcement,
    });
  };

  const finishPart2Speaking = () => {
    setPart2Practice((prev) => {
      if (prev.phase !== "speaking") return prev;
      const nowMs = Date.now();
      const elapsedSec = Math.min(
        120,
        Math.max(0, Math.floor((nowMs - (prev.startedAtMs ?? nowMs)) / 1000))
      );
      if (elapsedSec < PART2_SPEAK_MIN_SECONDS) return prev;
      return {
        phase: "review",
        startedAtMs: null,
        deadlineMs: null,
        nowMs,
        spokenSeconds: elapsedSec,
        announcement: `Đã hoàn thành bài nói trong ${formatPart2Clock(elapsedSec)}. Chuyển sang bước xem lại.`,
      };
    });
  };

  useEffect(() => {
    setPart2Practice(INITIAL_PART2_PRACTICE);
    setPart2Notes("");
  }, [analysis]);

  useEffect(() => {
    if (activePart !== "part2") return;
    if (part2Practice.phase !== "prep" && part2Practice.phase !== "speaking") return;
    const tick = () => {
      const nowMs = Date.now();
      setPart2Practice((prev) => advancePart2PracticeState(prev, nowMs));
    };
    const intervalId = setInterval(tick, 250);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activePart, part2Practice.phase]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const loadBandPreference = async () => {
    const seq = ++prefLoadSeqRef.current;
    prefLoadAbortRef.current?.abort();
    const controller = new AbortController();
    prefLoadAbortRef.current = controller;
    setPrefStatus((prev) => (prev === "saving" ? prev : "loading"));
    setPrefError(null);

    try {
      const res = await fetch("/api/ielts-speaking-preferences", {
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (seq !== prefLoadSeqRef.current || controller.signal.aborted) return;
      if (!res.ok || !data || typeof data !== "object") {
        throw new Error(data?.error || "Không tải được band mục tiêu đã lưu.");
      }
      const parsed = parseTargetBand(data.band, null);
      if (!parsed.ok || parsed.value === null) {
        throw new Error("Band mục tiêu đã lưu không hợp lệ.");
      }
      if (!prefDirtyRef.current) {
        setBand(parsed.value.toFixed(1));
        setPrefStatus("idle");
      } else {
        setPrefStatus((prev) => (prev === "loading" ? "idle" : prev));
      }
    } catch (err) {
      if (err?.name === "AbortError" || seq !== prefLoadSeqRef.current) return;
      if (!prefDirtyRef.current) {
        setPrefStatus("loadError");
        setPrefError(err?.message || "Không tải được band mục tiêu đã lưu.");
      }
    } finally {
      if (prefLoadAbortRef.current === controller) prefLoadAbortRef.current = null;
    }
  };

  const restoreSpeakingSession = async () => {
    try {
      const res = await fetch("/api/ielts-speaking?targetLang=vi", {
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.analysis) return;
      setAnalysis(data.analysis);
      setFingerprint(data.fingerprint || null);
      setGuides(data.guides || EMPTY_GUIDES);
      setSelectedTopics({
        part1: data.analysis.part1?.topics?.length === 1 ? data.analysis.part1.topics[0].id : null,
        part3: data.analysis.part3?.topics?.length === 1 ? data.analysis.part3.topics[0].id : null,
      });
      const firstPresent = PART_KEYS.find((k) => data.analysis[k]?.present);
      if (firstPresent) setActivePart(firstPresent);
    } catch {}
  };

  useEffect(() => {
    loadBandPreference();
    restoreSpeakingSession();
    return () => {
      filePrepSeqRef.current += 1;
      analyzeSeqRef.current += 1;
      guideSeqRef.current += 1;
      prefLoadSeqRef.current += 1;
      prefEditSeqRef.current += 1;
      filePrepAbortRef.current?.abort();
      filePrepAbortRef.current = null;
      analyzeAbortRef.current?.abort();
      guideAbortRef.current?.abort();
      prefLoadAbortRef.current?.abort();
      prefSaveAbortRef.current?.abort();
    };
  }, []);

  const cancelAllRequests = () => {
    filePrepSeqRef.current += 1;
    analyzeSeqRef.current += 1;
    guideSeqRef.current += 1;
    filePrepAbortRef.current?.abort();
    analyzeAbortRef.current?.abort();
    guideAbortRef.current?.abort();
    filePrepAbortRef.current = null;
    analyzeAbortRef.current = null;
    guideAbortRef.current = null;
    setPreparingFile(false);
    setAnalyzing(false);
    setGuidingKey(null);
  };

  const resetResultsOnly = () => {
    cancelAllRequests();
    resetPart2Practice();
    setAnalyzeError(null);
    setGuideError(null);
    setAnalysis(null);
    setSelectedTopics(EMPTY_TOPICS);
    setQuestionsExpanded(false);
    setGuides(EMPTY_GUIDES);
  };

  const queueCrop = (nextFile) => {
    if (!nextFile) return;
    if (!nextFile.type || !ALLOWED_IMAGE_MIME.has(nextFile.type.toLowerCase()) || nextFile.size <= 0) {
      setAnalyzeError(nextFile.size <= 0 ? "Ảnh trống hoặc không hợp lệ. Vui lòng chọn ảnh khác." : "Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.");
      return;
    }
    setCropFile(nextFile);
  };

  const handleSelectFile = async (nextFile) => {
    resetResultsOnly();
    setFile(null);
    if (!nextFile) {
      return;
    }
    if (nextFile.type && !ALLOWED_IMAGE_MIME.has(nextFile.type.toLowerCase())) {
      setAnalyzeError("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.");
      return;
    }
    if (nextFile.size <= 0) {
      setAnalyzeError("Ảnh trống hoặc không hợp lệ. Vui lòng chọn ảnh khác.");
      return;
    }
    if (nextFile.size <= MAX_IMAGE_BYTES) {
      setFile(nextFile);
      return;
    }

    const seq = ++filePrepSeqRef.current;
    const controller = new AbortController();
    filePrepAbortRef.current = controller;
    setPreparingFile(true);
    setAnalyzeError(null);

    try {
      const prepared = await compressOversizedImage(nextFile, controller.signal);
      if (seq !== filePrepSeqRef.current || controller.signal.aborted) return;
      setFile(prepared);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== filePrepSeqRef.current || controller.signal.aborted) return;
      setFile(null);
      setAnalyzeError(
        err?.message || "Không thể nén ảnh xuống ≤ 4 MiB. Vui lòng chọn ảnh JPEG, PNG hoặc WebP nhỏ hơn."
      );
    } finally {
      if (seq === filePrepSeqRef.current) {
        setPreparingFile(false);
        if (filePrepAbortRef.current === controller) filePrepAbortRef.current = null;
      }
    }
  };

  const persistBandPreference = (nextBand, editSeq) => {
    setLastDesiredBand(nextBand);
    setPrefStatus("saving");
    setPrefError(null);

    const run = async () => {
      const controller = new AbortController();
      prefSaveAbortRef.current = controller;
      try {
        const res = await fetch("/api/ielts-speaking-preferences", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ band: nextBand }),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(data?.error || "Không lưu được band mục tiêu.");
        }
        if (prefEditSeqRef.current === editSeq) {
          const parsed = parseTargetBand(data?.band, null);
          if (parsed.ok && parsed.value !== null) {
            setBand(parsed.value.toFixed(1));
          }
          setPrefStatus("saved");
          setPrefError(null);
        }
      } catch (err) {
        if (err?.name === "AbortError") return;
        if (prefEditSeqRef.current === editSeq) {
          setPrefStatus("saveError");
          setPrefError(err?.message || "Không lưu được band mục tiêu.");
        }
      } finally {
        if (prefSaveAbortRef.current === controller) prefSaveAbortRef.current = null;
      }
    };

    prefSaveChainRef.current = prefSaveChainRef.current.then(run, run);
  };

  const handleBandChange = (nextBand) => {
    prefDirtyRef.current = true;
    const editSeq = ++prefEditSeqRef.current;
    prefLoadSeqRef.current += 1;
    prefLoadAbortRef.current?.abort();
    prefLoadAbortRef.current = null;

    guideSeqRef.current += 1;
    guideAbortRef.current?.abort();
    guideAbortRef.current = null;
    setGuidingKey(null);
    setGuideError(null);
    setGuides(EMPTY_GUIDES);
    setBand(nextBand);
    persistBandPreference(nextBand, editSeq);
  };

  const handleAnalyze = async (e) => {
    e.preventDefault();
    if (!file || preparingFile || analyzing) return;

    const seq = ++analyzeSeqRef.current;
    guideSeqRef.current += 1;
    analyzeAbortRef.current?.abort();
    guideAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    guideAbortRef.current = null;

    setAnalyzing(true);
    setGuidingKey(null);
    setAnalyzeError(null);
    setGuideError(null);
    setAnalysis(null);
    setSelectedTopics(EMPTY_TOPICS);
    setQuestionsExpanded(false);
    setGuides(EMPTY_GUIDES);

    try {
      const fd = new FormData();
      fd.append("image", file);
      fd.append("band", band);
      fd.append("targetLang", "vi");

      const res = await fetchWithRetry(
        "/api/ielts-speaking",
        { method: "POST", body: fd, signal: controller.signal, timeout: 120000 },
        1,
        1000
      );
      const data = await parseApiResponse(res);
      if (seq !== analyzeSeqRef.current || controller.signal.aborted) return;
      if (!data?.analysis) {
        throw new Error("Không nhận được kết quả phân tích đề.");
      }

      const nextAnalysis = data.analysis;
      setAnalysis(nextAnalysis);
      setFingerprint(data.fingerprint || null);
      setGuides(EMPTY_GUIDES);
      setSelectedTopics({
        part1: nextAnalysis.part1?.topics?.length === 1 ? nextAnalysis.part1.topics[0].id : null,
        part3: nextAnalysis.part3?.topics?.length === 1 ? nextAnalysis.part3.topics[0].id : null,
      });
      setQuestionsExpanded(false);
      const firstPresent = PART_KEYS.find((k) => nextAnalysis[k]?.present);
      if (firstPresent) setActivePart(firstPresent);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== analyzeSeqRef.current) return;
      setAnalyzeError(err?.message || "Không phân tích được ảnh đề Speaking lúc này.");
    } finally {
      if (seq === analyzeSeqRef.current) {
        setAnalyzing(false);
        if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
      }
    }
  };

  const activePartData = analysis?.[activePart];
  const activeTopics = activePart === "part2" ? [] : activePartData?.topics || [];
  const selectedTopicId = activePart === "part2" ? null : selectedTopics[activePart] || null;
  const activeTopic =
    activePart === "part2" ? null : activeTopics.find((t) => t.id === selectedTopicId) || null;
  const activeSelectionKey =
    activePart === "part2" ? "part2" : activeTopic ? guideKeyFor(activePart, activeTopic.id) : null;
  const partDataForGuide =
    activePart === "part2"
      ? activePartData
      : activeTopic
        ? {
            headingEn: activeTopic.headingEn,
            headingVi: activeTopic.headingVi,
            explainerVi: activeTopic.explainerVi,
            questions: activeTopic.questions,
          }
        : null;

  const canGenerateGuide = Boolean(
    analysis?.readable &&
      activePartData?.present &&
      (activePart === "part2" || activeTopic) &&
      activeSelectionKey &&
      !analyzing &&
      guidingKey === null
  );

  const handleCreateGuide = async () => {
    if (!canGenerateGuide || !partDataForGuide || !activeSelectionKey) return;
    const partAtSend = activePart;
    const targetKeyAtSend = activeSelectionKey;
    const bandAtSend = band;
    const storyAtSend = stories[targetKeyAtSend] || "";

    const seq = ++guideSeqRef.current;
    guideAbortRef.current?.abort();
    const controller = new AbortController();
    guideAbortRef.current = controller;

    setGuidingKey(targetKeyAtSend);
    setGuideError(null);

    try {
      const res = await fetchWithRetry(
        "/api/ielts-speaking",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            part: partAtSend,
            band: bandAtSend,
            partData: partDataForGuide,
            story: storyAtSend,
            guideKey: targetKeyAtSend,
            fingerprint: fingerprint,
            targetLang: "vi",
          }),
          signal: controller.signal,
          timeout: 120000,
        },
        1,
        1000
      );
      const data = await parseApiResponse(res);
      if (seq !== guideSeqRef.current || controller.signal.aborted) return;
      if (!data?.guide) {
        throw new Error("Không nhận được hướng dẫn trả lời.");
      }
      setGuides((prev) => ({ ...prev, [targetKeyAtSend]: data.guide }));
      if (data.fingerprint) setFingerprint(data.fingerprint);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== guideSeqRef.current) return;
      setGuideError(err?.message || "Không tạo được hướng dẫn lúc này.");
    } finally {
      if (seq === guideSeqRef.current) {
        setGuidingKey(null);
        if (guideAbortRef.current === controller) guideAbortRef.current = null;
      }
    }
  };

  const handleClearSession = async () => {
    resetAll();
    try {
      await fetch("/api/session?type=ielts-speaking&targetLang=vi", { method: "DELETE" });
    } catch {}
  };

  const resetAll = () => {
    resetResultsOnly();
    setFile(null);
    setFingerprint(null);
    setStories(EMPTY_STORIES);
    setActivePart("part1");
  };

  const activeGuide = activeSelectionKey ? guides[activeSelectionKey] || null : null;
  const activeStory = activeSelectionKey ? stories[activeSelectionKey] || "" : "";
  const mindMapSpeechText = (() => {
    const map = activeGuide?.mindsetMap;
    if (!map) return "";
    const parts = [];
    if (isEnglishText(map.centralTopic)) parts.push(map.centralTopic.trim());
    for (const branch of map.branches || []) {
      const label = cleanMindLabel(branch.label);
      const bits = [label, branch.keyIdea, branch.detail].filter(isEnglishText).map((s) => s.trim());
      if (bits.length) parts.push(bits.join(". "));
    }
    return parts.join("\n");
  })();

  return (
    <>
    <section aria-label="IELTS Speaking" className="space-y-4">
      <div className="rounded-2xl border border-rose-800/60 bg-slate-900/70 p-4 sm:p-5">
        <p className="text-sm text-slate-200 leading-relaxed">
          Tải lên 1 ảnh đề IELTS Speaking (đủ cả 3 Part hoặc chỉ 1–2 Part). Band mục tiêu dùng để định hướng độ khó, không phải điểm chấm IELTS chính thức.
        </p>

        <form onSubmit={handleAnalyze} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
            <div className="sm:col-span-2">
              <label
                htmlFor={fileInputId}
                className="block text-xs font-semibold uppercase tracking-wider text-rose-300 mb-2"
              >
                Ảnh đề bài IELTS Speaking (JPEG, PNG, WebP · tự động nén nếu &gt; 4 MiB)
              </label>

              {previewUrl ? (
                <div className="rounded-xl border border-rose-600/60 bg-slate-950/60 p-3 space-y-3">
                  <img
                    src={previewUrl}
                    alt="Xem trước ảnh đề IELTS Speaking"
                    className="max-h-64 w-full object-contain rounded-lg bg-slate-950"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="truncate">{file?.name}</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={() => fileRef.current?.click()}
                        className="min-h-11 rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                      >
                        Đổi ảnh
                      </button>
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={handleClearSession}
                        className="min-h-11 rounded-lg border border-red-800/70 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-950/50 disabled:opacity-50"
                      >
                        Xóa ảnh
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (analyzing) return;
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) queueCrop(dropped);
                  }}
                  aria-busy={preparingFile}
                  className="w-full rounded-xl border-2 border-dashed border-rose-600/50 hover:border-rose-400 bg-slate-950/40 px-4 py-8 text-center transition-colors"
                >
                  <div className="text-3xl mb-2" aria-hidden="true">🎤</div>
                  <div className="text-sm font-semibold text-slate-200">
                    {preparingFile ? "Đang nén ảnh xuống ≤ 4 MiB..." : "Chọn hoặc kéo thả 1 ảnh đề IELTS Speaking"}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">JPEG, PNG hoặc WebP · tự động nén nếu &gt; 4 MiB</div>
                </button>
              )}

              <input
                id={fileInputId}
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] || null;
                  queueCrop(chosen);
                  e.target.value = "";
                }}
              />
            </div>

            <div>
              <label
                htmlFor={bandSelectId}
                className="block text-xs font-semibold uppercase tracking-wider text-rose-300 mb-2"
              >
                Band mục tiêu IELTS
              </label>
              <select
                id={bandSelectId}
                value={band}
                onChange={(e) => handleBandChange(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 focus:border-rose-500 focus:outline-none"
              >
                {BAND_OPTIONS.map((b) => (
                  <option key={b} value={b}>
                    Band {b} (mục tiêu)
                  </option>
                ))}
              </select>
              <p className="mt-2 text-xs text-slate-400 leading-relaxed">
                Chọn từ Band 3.5 đến 9.0 (bước 0.5, mặc định 6.5). Chỉ dùng để gợi ý độ sâu ý tưởng và từ vựng, không phải điểm chấm chính thức.
              </p>
              <div className="mt-1.5 min-h-5 flex flex-wrap items-center gap-2 text-xs">
                {prefStatus === "loading" && (
                  <span role="status" className="text-slate-400">
                    Đang tải band mục tiêu đã lưu...
                  </span>
                )}
                {prefStatus === "saving" && (
                  <span role="status" className="text-sky-300">
                    Đang lưu band mục tiêu...
                  </span>
                )}
                {prefStatus === "saved" && (
                  <span role="status" className="text-emerald-300">
                    Đã lưu cho tài khoản của bạn.
                  </span>
                )}
                {(prefStatus === "loadError" || prefStatus === "saveError") && (
                  <span role="alert" className="text-red-300 flex flex-wrap items-center gap-2">
                    <span>{prefError || "Không đồng bộ được band mục tiêu."}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (prefStatus === "saveError" && lastDesiredBand) {
                          const editSeq = ++prefEditSeqRef.current;
                          persistBandPreference(lastDesiredBand, editSeq);
                        } else {
                          loadBandPreference();
                        }
                      }}
                      className="rounded-md border border-red-700/70 bg-red-950/50 px-2 py-0.5 text-[11px] font-medium text-red-200 hover:bg-red-900/50"
                    >
                      Thử lại
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!file || preparingFile || analyzing || guidingKey !== null}
              aria-busy={preparingFile || analyzing}
              className="min-h-11 w-full sm:w-auto rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-6 py-3 text-sm sm:text-base font-semibold text-white transition-colors"
            >
              {preparingFile ? "Đang nén ảnh..." : analyzing ? "Đang phân tích đề..." : "Phân tích đề"}
            </button>
            {preparingFile && (
              <span role="status" aria-live="polite" className="text-xs text-amber-300">
                Ảnh lớn hơn 4 MiB — đang tự động nén xuống ≤ 4 MiB...
              </span>
            )}
            {analyzing && (
              <span role="status" className="text-xs text-rose-300">
                Đang đọc câu hỏi từ ảnh và dịch nghĩa sang tiếng Việt...
              </span>
            )}
          </div>
        </form>
      </div>

      {analyzeError && (
        <div
          role="alert"
          className="rounded-xl border border-red-700/70 bg-red-950/50 px-4 py-3 text-sm text-red-200 flex items-start justify-between gap-3"
        >
          <span className="min-w-0 break-words">{analyzeError}</span>
          <button
            type="button"
            onClick={() => setAnalyzeError(null)}
            aria-label="Đóng thông báo lỗi"
            className="shrink-0 rounded-lg px-2 py-1 text-xs text-red-300 hover:bg-red-900/50"
          >
            ✕
          </button>
        </div>
      )}

      {analysis && (
        <div className="space-y-4">
          {!analysis.readable && (
            <div role="status" className="rounded-xl border border-amber-600/70 bg-amber-950/40 p-4 text-sm text-amber-100">
              <div className="font-semibold text-amber-300">Ảnh chưa đủ rõ hoặc chưa nhận diện được đề Speaking</div>
              <p className="mt-1 leading-relaxed">
                {analysis.clarityNote || "Vui lòng tải ảnh rõ nét hơn chứa câu hỏi IELTS Speaking Part 1, Part 2 hoặc Part 3."}
              </p>
            </div>
          )}

          {analysis.readable && analysis.clarityNote && (
            <div role="status" className="rounded-xl border border-amber-600/60 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
              {analysis.clarityNote}
            </div>
          )}

          <div className="rounded-2xl border border-slate-700 bg-slate-900/80 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-sky-700 bg-sky-950/70 px-3 py-1 text-xs font-semibold text-sky-200">
                  Mục tiêu tham khảo: Band {analysis.band}
                </span>
                <span className="text-xs text-slate-400">
                  Chỉ là mức mục tiêu luyện tập, không phải điểm IELTS chính thức
                </span>
              </div>
              <button
                type="button"
                disabled={analyzing || guidingKey !== null}
                onClick={handleClearSession}
                className="min-h-9 rounded-lg border border-red-800/70 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/50 disabled:opacity-50"
              >
                Xóa kết quả
              </button>
            </div>

            <div role="tablist" aria-label="Chọn phần IELTS Speaking" className="grid grid-cols-3 gap-2">
              {PART_TABS.map((tab) => {
                const isPresent = Boolean(analysis[tab.key]?.present);
                const isSelected = activePart === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    id={`speaking-tab-${tab.key}`}
                    aria-selected={isSelected}
                    aria-controls={`speaking-panel-${tab.key}`}
                    onClick={() => {
                      guideSeqRef.current += 1;
                      guideAbortRef.current?.abort();
                      guideAbortRef.current = null;
                      setGuidingKey(null);
                      setGuideError(null);
                      setQuestionsExpanded(false);
                      if (tab.key !== "part2") resetPart2Practice();
                      setActivePart(tab.key);
                    }}
                    className={`min-h-11 min-w-0 rounded-xl px-2.5 sm:px-4 py-2 text-left transition-colors ${
                      isSelected
                        ? "bg-rose-600 text-white shadow-md"
                        : "bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1 text-xs sm:text-sm font-semibold">
                      <span className="truncate">{tab.label}</span>
                      <span
                        className={`rounded-full px-1.5 sm:px-2 py-0.5 text-[10px] font-medium ${
                          isPresent
                            ? isSelected
                              ? "bg-white/20 text-white"
                              : "bg-emerald-950/80 text-emerald-300 border border-emerald-700/60"
                            : "bg-slate-900/80 text-slate-400"
                        }`}
                      >
                        {isPresent ? "Có đề" : "Trống"}
                      </span>
                    </div>
                    <div className="hidden sm:block text-[11px] opacity-80 truncate">{tab.subtitle}</div>
                  </button>
                );
              })}
            </div>

            {PART_TABS.map((tab) => {
              const partData = analysis[tab.key];
              const isSelected = activePart === tab.key;
              if (!isSelected) return null;

              const partTopics = tab.key === "part2" ? [] : partData?.topics || [];
              const partTopic =
                tab.key === "part2" ? null : partTopics.find((t) => t.id === selectedTopics[tab.key]) || null;
              const currentSelectionKey =
                tab.key === "part2" ? "part2" : partTopic ? guideKeyFor(tab.key, partTopic.id) : null;
              const isGuidingCurrent = Boolean(currentSelectionKey && guidingKey === currentSelectionKey);
              const isPart2PracticeActive = tab.key === "part2" && part2Practice.phase !== "idle";
              const isPart2FocusedPhase =
                tab.key === "part2" &&
                (part2Practice.phase === "prep" || part2Practice.phase === "speaking");
              const isPart2ReviewPhase = tab.key === "part2" && part2Practice.phase === "review";
              const part2NowMs = part2Practice.nowMs ?? part2Practice.startedAtMs ?? 0;
              const part2PrepElapsedSec =
                part2Practice.phase === "prep" && part2Practice.startedAtMs != null
                  ? Math.max(0, Math.floor((part2NowMs - part2Practice.startedAtMs) / 1000))
                  : 0;
              const part2PrepRemainingSec =
                part2Practice.phase === "prep" && part2Practice.deadlineMs != null
                  ? Math.ceil(Math.max(0, part2Practice.deadlineMs - part2NowMs) / 1000)
                  : 60;
              const part2PrepHintIndex = getPart2PrepHintIndex(part2PrepElapsedSec);
              const part2SpeakRemainingSec =
                part2Practice.phase === "speaking" && part2Practice.deadlineMs != null
                  ? Math.ceil(Math.max(0, part2Practice.deadlineMs - part2NowMs) / 1000)
                  : 120;
              const canFinishPart2Speaking =
                part2Practice.phase === "speaking" &&
                part2Practice.spokenSeconds >= PART2_SPEAK_MIN_SECONDS;

              return (
                <div
                  key={tab.key}
                  role="tabpanel"
                  id={`speaking-panel-${tab.key}`}
                  aria-labelledby={`speaking-tab-${tab.key}`}
                  className="space-y-4"
                >
                  {!partData?.present ? (
                    <div className="rounded-xl border border-slate-700/80 bg-slate-950/60 p-4 text-sm text-slate-300">
                      <p className="font-semibold text-slate-200">{tab.label} không có trong ảnh đề đã tải lên.</p>
                      <p className="mt-1 text-xs text-slate-400">
                        Hệ thống giữ trống phần này và không tự bịa thêm câu hỏi. Hãy chuyển sang Part có nhãn &ldquo;Có đề&rdquo; hoặc tải ảnh đầy đủ hơn.
                      </p>
                    </div>
                  ) : (
                    <>
                      {tab.key === "part2" ? (
                        <>
                          {!isPart2PracticeActive && (
                            <section className="rounded-xl border border-rose-700/50 bg-rose-950/20 p-3 text-sm text-slate-200">
                              <h3 className="font-semibold text-rose-300">Lên ý trong 1 phút</h3>
                              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                                <li>Chọn một trải nghiệm dễ kể, không cần độc đáo.</li>
                                <li>Mỗi gợi ý: ghi 2–3 từ khóa và một chi tiết (ví dụ: ai, ở đâu, vì sao).</li>
                                <li>Khi nói, biến từ khóa thành câu và nối theo thứ tự đề.</li>
                              </ol>
                            </section>
                          )}

                          <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 p-4 space-y-3">
                            {partData.topicEn && (
                              <div>
                                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                                  Đề bài gốc (Cue Card)
                                </div>
                                <p className="text-sm sm:text-base font-medium text-white whitespace-pre-line leading-relaxed">
                                  {wordText(partData.topicEn)}
                                  {speakBtn(partData.topicEn, "Nghe đề bài Cue Card")}
                                </p>
                                {partData.topicVi && (
                                  <p className="mt-1 text-xs sm:text-sm text-slate-300 whitespace-pre-line">
                                    {partData.topicVi}
                                  </p>
                                )}
                              </div>
                            )}

                            {partData.cueBullets?.length > 0 && (
                              <div className="border-t border-slate-800 pt-3">
                                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                                  You should say (giữ nguyên thứ tự)
                                </div>
                                <ol className="space-y-2 list-decimal pl-5 text-sm">
                                  {partData.cueBullets.map((bullet, idx) => (
                                    <li key={idx} className="text-slate-100 leading-relaxed">
                                      <div className="font-medium">
                                        {wordText(bullet.en)}
                                        {speakBtn(bullet.en, `Nghe gợi ý ${idx + 1}`)}
                                      </div>
                                      {bullet.vi && <div className="text-xs text-slate-300 mt-0.5">{bullet.vi}</div>}
                                    </li>
                                  ))}
                                </ol>
                              </div>
                            )}
                          </div>

                          {isPart2PracticeActive && (
                            <section
                              aria-label="Luyện Speaking Part 2 theo thời gian thực"
                              className="rounded-xl border border-rose-600/60 bg-slate-950/80 p-4 space-y-4"
                            >
                              <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                                {part2Practice.announcement}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                                <div className="space-y-1">
                                  <div className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                                    {part2Practice.phase === "prep"
                                      ? "Giai đoạn 1 · Chuẩn bị 60 giây"
                                      : part2Practice.phase === "speaking"
                                        ? "Giai đoạn 2 · Bắt đầu nói (1–2 phút)"
                                        : "Giai đoạn 3 · Xem lại"}
                                  </div>
                                  {part2Practice.phase === "prep" && (
                                    <div className="flex items-baseline gap-2">
                                      <span className="font-mono text-2xl font-bold tabular-nums text-white">
                                        {formatPart2Clock(part2PrepRemainingSec)}
                                      </span>
                                      <span className="text-xs text-slate-400">
                                        còn lại · ghi chú sẽ tự khóa khi hết 60s
                                      </span>
                                    </div>
                                  )}
                                  {part2Practice.phase === "speaking" && (
                                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                      <span className="font-mono text-2xl font-bold tabular-nums text-emerald-300">
                                        {formatPart2Clock(part2SpeakRemainingSec)}
                                      </span>
                                      <span className="text-xs text-slate-300 tabular-nums">
                                        Đã nói {formatPart2Clock(part2Practice.spokenSeconds)} / 02:00
                                      </span>
                                    </div>
                                  )}
                                  {part2Practice.phase === "review" && (
                                    <div className="text-sm text-emerald-300 font-medium tabular-nums">
                                      Đã hoàn thành phần nói ({formatPart2Clock(part2Practice.spokenSeconds)})
                                    </div>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  {part2Practice.phase === "speaking" && (
                                    <button
                                      type="button"
                                      disabled={!canFinishPart2Speaking}
                                      onClick={finishPart2Speaking}
                                      className="min-h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-300 disabled:cursor-not-allowed px-4 py-2 text-sm font-semibold text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                                    >
                                      {canFinishPart2Speaking
                                        ? "Hoàn thành bài nói"
                                        : `Hoàn thành (mở sau ${Math.max(1, PART2_SPEAK_MIN_SECONDS - part2Practice.spokenSeconds)}s)`}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={startPart2Practice}
                                    className="min-h-11 rounded-xl border border-slate-600 bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm font-medium text-slate-100 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                                  >
                                    Làm lại 60s
                                  </button>
                                  <button
                                    type="button"
                                    onClick={resetPart2Practice}
                                    className="min-h-11 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                                  >
                                    Thoát
                                  </button>
                                </div>
                              </div>

                              {part2Practice.phase === "prep" && (
                                <ol className="grid gap-2 sm:grid-cols-3">
                                  {PART2_PREP_HINTS.map((step, idx) => {
                                    const isCurrent = idx === part2PrepHintIndex;
                                    const isDone = idx < part2PrepHintIndex;
                                    return (
                                      <li
                                        key={step.key}
                                        aria-current={isCurrent ? "step" : undefined}
                                        className={`rounded-lg border p-2.5 text-xs transition-colors ${
                                          isCurrent
                                            ? "border-rose-500 bg-rose-950/40 text-white"
                                            : isDone
                                              ? "border-emerald-800/60 bg-emerald-950/20 text-slate-300"
                                              : "border-slate-800 bg-slate-900/60 text-slate-400"
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-2 font-semibold">
                                          <span>{step.title}</span>
                                          <span className="font-mono text-[11px] opacity-85">{step.range}</span>
                                        </div>
                                        <p className="mt-1 leading-relaxed">{step.hint}</p>
                                      </li>
                                    );
                                  })}
                                </ol>
                              )}

                              {part2Practice.phase === "speaking" && (
                                <p className="rounded-lg border border-emerald-800/60 bg-emerald-950/25 px-3 py-2 text-xs text-emerald-200">
                                  {canFinishPart2Speaking
                                    ? "Đã đạt mốc tối thiểu 1 phút. Bạn có thể bấm Hoàn thành bài nói hoặc nói tiếp đến hết 2 phút."
                                    : "Hãy nói theo Cue Card và ghi chú bên dưới. Nút Hoàn thành sẽ mở khi bạn nói đủ 1 phút."}
                                </p>
                              )}

                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label
                                    htmlFor={part2NotesId}
                                    className="text-xs font-semibold uppercase tracking-wider text-rose-300"
                                  >
                                    {part2Practice.phase === "prep"
                                      ? "Ghi chú nháp trong 60 giây (tạm thời trên trình duyệt)"
                                      : "Ghi chú của bạn (đã khóa · chỉ đọc)"}
                                  </label>
                                  <span className="text-xs text-slate-400 tabular-nums">
                                    {part2Notes.length}/{PART2_MAX_NOTES_CHARS}
                                  </span>
                                </div>
                                <textarea
                                  id={part2NotesId}
                                  rows={4}
                                  maxLength={PART2_MAX_NOTES_CHARS}
                                  value={part2Notes}
                                  readOnly={part2Practice.phase !== "prep"}
                                  onChange={(e) => {
                                    if (part2Practice.phase !== "prep") return;
                                    setPart2Notes(e.target.value.slice(0, PART2_MAX_NOTES_CHARS));
                                  }}
                                  placeholder={
                                    part2Practice.phase === "prep"
                                      ? "Ghi nhanh từ khóa cho từng ý (không viết cả câu dài)..."
                                      : "Bạn không ghi chú gì trong 60 giây chuẩn bị."
                                  }
                                  className={`w-full rounded-xl border px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 ${
                                    part2Practice.phase === "prep"
                                      ? "border-slate-700 bg-slate-950 focus:border-rose-500"
                                      : "border-slate-800 bg-slate-900/70 text-slate-200 cursor-default"
                                  }`}
                                />
                                <p className="text-xs text-slate-400">
                                  Ghi chú này chỉ hiển thị tạm trong phiên luyện hiện tại, không lưu lên máy chủ và sẽ tự xóa khi đổi đề mới.
                                </p>
                              </div>
                            </section>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 p-3.5 sm:p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                                Chọn chủ đề {tab.label} ({partTopics.length})
                              </div>
                              {!partTopic && partTopics.length > 1 && (
                                <span className="text-xs text-amber-300">
                                  Chọn 1 chủ đề để xem câu hỏi và tạo hướng dẫn riêng
                                </span>
                              )}
                            </div>

                            <div
                              role="radiogroup"
                              aria-label={`Chọn chủ đề ${tab.label}`}
                              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                            >
                              {partTopics.map((topic) => {
                                const topicSelected = partTopic?.id === topic.id;
                                return (
                                  <button
                                    key={topic.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={topicSelected}
                                    onClick={() => {
                                      guideSeqRef.current += 1;
                                      guideAbortRef.current?.abort();
                                      guideAbortRef.current = null;
                                      setGuidingKey(null);
                                      setGuideError(null);
                                      setQuestionsExpanded(false);
                                      setSelectedTopics((prev) => ({ ...prev, [tab.key]: topic.id }));
                                    }}
                                    className={`min-h-11 rounded-xl border p-3 text-left transition-colors ${
                                      topicSelected
                                        ? "border-rose-500 bg-rose-950/50 text-white shadow-sm"
                                        : "border-slate-700/80 bg-slate-900/70 text-slate-200 hover:border-slate-500 hover:bg-slate-800/80"
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0">
                                        <div className="text-sm font-semibold leading-snug break-words">
                                          {topic.headingEn || "Chủ đề"}
                                        </div>
                                        {topic.headingVi && (
                                          <div className="mt-0.5 text-xs text-slate-300 break-words">
                                            {topic.headingVi}
                                          </div>
                                        )}
                                      </div>
                                      <span
                                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                          topicSelected
                                            ? "bg-rose-500/30 text-rose-100 border border-rose-400/50"
                                            : "bg-slate-800 text-slate-300"
                                        }`}
                                      >
                                        {topic.questions.length} câu
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {partTopic ? (
                            <>
                              <div className="rounded-xl border border-rose-700/50 bg-rose-950/20 p-3.5 text-sm text-slate-200 leading-relaxed space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                                    {partTopic.headingEn || tab.label}
                                    {partTopic.headingVi ? ` · ${partTopic.headingVi}` : ""}
                                  </div>
                                  <span className="text-xs text-slate-400">
                                    {partTopic.questions.length} câu hỏi
                                  </span>
                                </div>
                                {(partTopic.explainerVi || partData.explainerVi) && (
                                  <p className="text-xs sm:text-sm text-slate-200 whitespace-pre-line">
                                    {partTopic.explainerVi || partData.explainerVi}
                                  </p>
                                )}
                              </div>

                              <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 p-3.5 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                    Câu hỏi chủ đề ({partTopic.questions.length})
                                  </div>
                                  {partTopic.questions.length > 2 && (
                                    <button
                                      type="button"
                                      aria-expanded={questionsExpanded}
                                      onClick={() => setQuestionsExpanded((v) => !v)}
                                      className="min-h-8 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800 sm:hidden"
                                    >
                                      {questionsExpanded
                                        ? "Thu gọn"
                                        : `Xem tất cả (${partTopic.questions.length})`}
                                    </button>
                                  )}
                                </div>
                                <ol className="space-y-2 list-none p-0 m-0">
                                  {partTopic.questions.map((q, idx) => (
                                    <li
                                      key={idx}
                                      className={`rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-1 ${
                                        !questionsExpanded && idx >= 2 ? "hidden sm:block" : ""
                                      }`}
                                    >
                                      <div className="text-sm sm:text-base font-medium text-white leading-relaxed">
                                        {idx + 1}. {wordText(q.en)}
                                        {speakBtn(q.en, `Nghe câu hỏi ${idx + 1}`)}
                                      </div>
                                      {q.vi && (
                                        <div className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                                          {q.vi}
                                        </div>
                                      )}
                                    </li>
                                  ))}
                                </ol>
                                {!questionsExpanded && partTopic.questions.length > 2 && (
                                  <p className="text-xs text-slate-400 sm:hidden">
                                    Đang hiển thị 2/{partTopic.questions.length} câu hỏi để nút Tạo hướng dẫn luôn gần hơn.
                                  </p>
                                )}
                              </div>
                            </>
                          ) : (
                            <div role="status" className="rounded-xl border border-slate-700/80 bg-slate-950/60 p-4 text-sm text-slate-300">
                              Hãy chọn 1 chủ đề ở trên để xem câu hỏi, nhập My Story và tạo hướng dẫn riêng cho chủ đề đó.
                            </div>
                          )}
                        </>
                      )}

                      {(tab.key === "part2" || partTopic) && (
                        <>
                          {!isPart2PracticeActive && (
                            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label htmlFor={storyInputId} className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                                  My Story cho {tab.key === "part2" ? tab.label : partTopic.headingEn || tab.label} (không bắt buộc · tiếng Việt hoặc tiếng Anh)
                                </label>
                                <span className="text-xs text-slate-400">
                                  {activeStory.length}/{MAX_STORY_CHARS}
                                </span>
                              </div>
                              <textarea
                                id={storyInputId}
                                rows={3}
                                maxLength={MAX_STORY_CHARS}
                                value={activeStory}
                                onChange={(e) => {
                                  if (!currentSelectionKey) return;
                                  const nextVal = e.target.value.slice(0, MAX_STORY_CHARS);
                                  setStories((prev) => ({ ...prev, [currentSelectionKey]: nextVal }));
                                  setGuides((prev) => ({ ...prev, [currentSelectionKey]: null }));
                                  setGuideError(null);
                                }}
                                placeholder="Ví dụ: Tôi là lập trình viên làm việc từ xa ở Hà Nội, hay chạy bộ buổi sáng ở công viên..."
                                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-rose-500 focus:outline-none"
                              />
                              <p className="text-xs text-slate-400 leading-relaxed">
                                Nếu nhập My Story, hướng dẫn sẽ bám theo trải nghiệm thật của bạn. Nếu để trống, các câu mẫu sẽ được gắn nhãn ví dụ giả định.
                              </p>

                              <div className="flex flex-wrap items-center gap-3 pt-1">
                                <button
                                  type="button"
                                  disabled={!canGenerateGuide}
                                  aria-busy={isGuidingCurrent}
                                  onClick={handleCreateGuide}
                                  className="min-h-11 w-full sm:w-auto rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-5 py-2.5 text-sm font-semibold text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                                >
                                  {isGuidingCurrent
                                    ? `Đang tạo hướng dẫn ${tab.key === "part2" ? tab.label : partTopic.headingEn || tab.label}...`
                                    : `Tạo hướng dẫn`}
                                </button>
                                {tab.key === "part2" && (
                                  <button
                                    type="button"
                                    disabled={!canGenerateGuide}
                                    onClick={startPart2Practice}
                                    className="min-h-11 w-full sm:w-auto rounded-xl border border-rose-500/70 bg-rose-950/40 hover:bg-rose-900/50 disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed px-5 py-2.5 text-sm font-semibold text-rose-100 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                                  >
                                    Luyện 60 giây chuẩn bị
                                  </button>
                                )}
                                {isGuidingCurrent && (
                                  <span role="status" className="text-xs text-rose-300">
                                    Đang xây dựng dàn ý và ví dụ cho {tab.key === "part2" ? tab.label : partTopic.headingEn || tab.label} theo Band {band}...
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {isPart2ReviewPhase && (!activeGuide || isGuidingCurrent) && (
                            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5">
                              <p className="text-xs text-slate-300">
                                Chưa có hướng dẫn/câu mẫu cho đề Part 2 này. Bạn có thể tự đối chiếu với ghi chú ở trên hoặc bấm tạo hướng dẫn nếu cần.
                              </p>
                              <button
                                type="button"
                                disabled={!canGenerateGuide}
                                aria-busy={isGuidingCurrent}
                                onClick={handleCreateGuide}
                                className="min-h-11 w-full sm:w-auto rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-5 py-2.5 text-sm font-semibold text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
                              >
                                {isGuidingCurrent ? "Đang tạo hướng dẫn Part 2..." : "Tạo hướng dẫn"}
                              </button>
                              {isGuidingCurrent && (
                                <span role="status" className="text-xs text-rose-300">
                                  Đang xây dựng dàn ý và ví dụ cho Part 2 theo Band {band}...
                                </span>
                              )}
                            </div>
                          )}

                          {!isPart2FocusedPhase && guideError && (
                            <div
                              role="alert"
                              className="rounded-xl border border-red-700/70 bg-red-950/50 px-4 py-3 text-sm text-red-200 flex items-start justify-between gap-3"
                            >
                              <span className="min-w-0 break-words">{guideError}</span>
                              <button
                                type="button"
                                onClick={() => setGuideError(null)}
                                aria-label="Đóng thông báo lỗi hướng dẫn"
                                className="shrink-0 rounded-lg px-2 py-1 text-xs text-red-300 hover:bg-red-900/50"
                              >
                                ✕
                              </button>
                            </div>
                          )}

                          {!isPart2FocusedPhase && activeGuide && !isGuidingCurrent && (
                            <div className="rounded-2xl border border-rose-700/60 bg-slate-950/70 p-4 sm:p-5 space-y-4">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                                <div>
                                  <h3 className="text-sm sm:text-base font-semibold text-rose-300">
                                    Hướng dẫn trả lời {tab.key === "part2" ? tab.label : `${tab.label}: ${partTopic.headingEn || ""}`} · Mục tiêu Band {activeGuide.band}
                                  </h3>
                                  <p className="text-xs text-slate-400 mt-0.5">{activeGuide.bandDisclaimerVi}</p>
                                </div>
                                <span
                                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                                    activeGuide.groundedInStory
                                      ? "border border-emerald-700 bg-emerald-950/70 text-emerald-300"
                                      : "border border-amber-700 bg-amber-950/60 text-amber-200"
                                  }`}
                                >
                                  {activeGuide.groundedInStory ? "Bám theo My Story" : "Ví dụ giả định"}
                                </span>
                              </div>

                          {tab.key !== "part2" && activeGuide.overviewVi && (
                            <div>
                              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                                Chiến lược &amp; cách trả lời
                              </h4>
                              <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-line">
                                {activeGuide.overviewVi}
                              </p>
                            </div>
                          )}

                          {tab.key !== "part2" && activeGuide.structure?.length > 0 && (
                            <div className="space-y-2">
                              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Bố cục trả lời gợi ý
                              </h4>
                              <ol className="space-y-2 list-none p-0 m-0">
                                {activeGuide.structure.map((s, idx) => (
                                  <li
                                    key={idx}
                                    className="rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-sm"
                                  >
                                    {s.step && <div className="font-semibold text-white">{idx + 1}. {s.step}</div>}
                                    {s.detailVi && <div className="mt-1 text-xs sm:text-sm text-slate-300 leading-relaxed">{s.detailVi}</div>}
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}

                          {tab.key !== "part2" && activeGuide.ideasVi?.length > 0 && (
                            <div className="space-y-2">
                              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Ý tưởng triển khai thực tế
                              </h4>
                              <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-200">
                                {activeGuide.ideasVi.map((idea, idx) => (
                                  <li key={idx} className="leading-relaxed">{idea}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {tab.key !== "part2" && activeGuide.usefulPhrases?.length > 0 && (
                            <div className="space-y-2">
                              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Cụm từ &amp; cấu trúc nên dùng
                              </h4>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {activeGuide.usefulPhrases.map((phrase, idx) => (
                                  <div
                                    key={idx}
                                    className="rounded-xl border border-slate-800 bg-slate-900/80 p-3 space-y-1"
                                  >
                                    <div className="text-sm font-semibold text-white">
                                      {wordText(phrase.en)}
                                      {speakBtn(phrase.en, `Nghe cụm từ ${idx + 1}`)}
                                    </div>
                                    {phrase.vi && <div className="text-xs text-rose-200">{phrase.vi}</div>}
                                    {phrase.noteVi && <div className="text-xs text-slate-400">{phrase.noteVi}</div>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {tab.key === "part2" && activeGuide.mindsetMap?.branches?.length > 0 && (
                            <section
                              aria-label="Sơ đồ tư duy Part 2"
                              className="space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                  Sơ đồ tư duy (Mindset Map)
                                </h4>
                                {speakBtn(mindMapSpeechText, "Nghe ghi chú sơ đồ tư duy tiếng Anh")}
                              </div>
                              <div
                                data-mindset-layout="radial"
                                className="-mx-1.5 sm:mx-0 rounded-xl border border-slate-800 bg-slate-900/60 p-3 sm:p-5 md:p-6"
                              >
                                <div className="grid grid-cols-2 grid-rows-[auto_auto_auto_auto_auto] gap-x-3 gap-y-1.5 md:grid-cols-[minmax(0,1fr)_2.75rem_auto_2.75rem_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_3.5rem_auto_3.5rem_minmax(0,1fr)] md:items-center md:gap-x-2 md:gap-y-2">
                                  <div
                                    data-mindset-center="true"
                                    className="col-span-2 row-start-3 justify-self-center max-w-[14rem] break-words rounded-lg border border-rose-500/40 bg-rose-950/25 px-3 py-1.5 sm:px-4 sm:py-2 text-center text-sm sm:text-lg font-bold tracking-tight text-white md:col-span-1 md:col-start-3 md:row-start-3"
                                  >
                                    {mindText(activeGuide.mindsetMap.centralTopic)}
                                  </div>
                                  <div data-mindset-mobile-arrows="top" aria-hidden="true" className="col-span-2 row-start-2 flex justify-center text-slate-400 md:hidden">
                                    <svg viewBox="0 0 240 34" className="h-8 w-full max-w-[260px]" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                      {activeGuide.mindsetMap.branches.length === 1 ? (
                                        <path d="M120 32V4M115 9l5-5 5 5" />
                                      ) : (
                                        <>
                                          <path d="M104 32L58 4M62 11L58 4h8" />
                                          <path d="M136 32L182 4M178 11L182 4h-8" />
                                        </>
                                      )}
                                    </svg>
                                  </div>
                                  {activeGuide.mindsetMap.branches.length >= 3 && (
                                    <div data-mindset-mobile-arrows="bottom" aria-hidden="true" className="col-span-2 row-start-4 flex justify-center text-slate-400 md:hidden">
                                      <svg viewBox="0 0 240 34" className="h-8 w-full max-w-[260px]" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        {activeGuide.mindsetMap.branches.length === 3 ? (
                                          <path d="M120 2V30M115 25l5 5 5-5" />
                                        ) : (
                                          <>
                                            <path d="M104 2L58 30M62 23L58 30h8" />
                                            <path d="M136 2L182 30M178 23L182 30h-8" />
                                          </>
                                        )}
                                      </svg>
                                    </div>
                                  )}
                                  {activeGuide.mindsetMap.branches[0] && (
                                    <div aria-hidden="true" className="hidden md:flex md:col-start-3 md:row-start-2 justify-center text-slate-400">
                                      <svg viewBox="0 0 16 32" className="h-8 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M8 30V4M4 9l4-5 4 5" />
                                      </svg>
                                    </div>
                                  )}
                                  {activeGuide.mindsetMap.branches[1] && (
                                    <div aria-hidden="true" className="hidden md:flex md:col-start-4 md:row-start-3 items-center justify-center text-slate-400">
                                      <svg viewBox="0 0 48 16" className="h-4 w-11 lg:w-14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M2 8h42M39 4l5 4-5 4" />
                                      </svg>
                                    </div>
                                  )}
                                  {activeGuide.mindsetMap.branches[2] && (
                                    <div aria-hidden="true" className="hidden md:flex md:col-start-3 md:row-start-4 justify-center text-slate-400">
                                      <svg viewBox="0 0 16 32" className="h-8 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M8 2v26M4 23l4 5 4-5" />
                                      </svg>
                                    </div>
                                  )}
                                  {activeGuide.mindsetMap.branches[3] && (
                                    <div aria-hidden="true" className="hidden md:flex md:col-start-2 md:row-start-3 items-center justify-center text-slate-400">
                                      <svg viewBox="0 0 48 16" className="h-4 w-11 lg:w-14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M46 8H4M9 4L4 8l5 4" />
                                      </svg>
                                    </div>
                                  )}
                                  {activeGuide.mindsetMap.branches.slice(0, 4).map((branch, idx, arr) => {
                                    const slotDef = MINDSET_SLOTS[idx];
                                    const label = cleanMindLabel(branch.label);
                                    return (
                                      <div
                                        key={idx}
                                        data-mindset-branch={idx + 1}
                                        data-mindset-slot={slotDef.slot}
                                        className={`min-w-0 flex items-start gap-1.5 sm:gap-2.5 ${slotDef.mobile(arr.length)} ${slotDef.desktop}`}
                                      >
                                        <span className="mt-0.5 shrink-0 text-[11px] sm:text-xs font-semibold tabular-nums text-rose-300">
                                          {idx + 1}
                                        </span>
                                        <div className="min-w-0 space-y-1 text-left break-words">
                                          <p className="text-[11px] sm:text-sm leading-snug text-slate-200">
                                            <strong className="font-semibold text-white">{mindText(label)}</strong>
                                            {branch.keyIdea ? (
                                              <>
                                                {/[?:–-]$/.test(label) ? " " : " – "}
                                                {mindText(branch.keyIdea)}
                                              </>
                                            ) : null}
                                          </p>
                                          {branch.detail && (
                                            <p className="text-[11px] sm:text-xs leading-snug text-slate-300">
                                              {mindText(branch.detail)}
                                            </p>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </section>
                          )}

                          {tab.key === "part2" && activeGuide.examples?.[0]?.answerEn && (() => {
                            const answer = activeGuide.examples[0].answerEn;
                            const paragraphs = answer.split(/\n[ \t]*\n+/).map((p) => p.trim()).filter(Boolean);
                            return (
                              <section aria-label="Bài nói mẫu Part 2" className="space-y-3 border-t border-slate-800 pt-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="text-sm font-semibold text-white">Bài nói mẫu</h4>
                                  {speakBtn(answer, "Nghe toàn bài", true)}
                                </div>
                                {paragraphs.length > 1 && (
                                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Nghe theo ý">
                                    <span className="text-xs text-slate-300">Nghe theo ý:</span>
                                    {paragraphs.map((paragraph, idx) => (
                                      <span key={idx}>{speakBtn(paragraph, `Nghe ý ${idx + 1}`, true)}</span>
                                    ))}
                                  </div>
                                )}
                                <details className="text-sm text-slate-200">
                                  <summary className="cursor-pointer font-medium">Xem lời bài mẫu</summary>
                                  {paragraphs.map((paragraph, idx) => (
                                    <p key={idx} className="mt-2 whitespace-pre-line leading-relaxed">{wordText(paragraph)}</p>
                                  ))}
                                </details>
                              </section>
                            );
                          })()}

                          {tab.key !== "part2" && activeGuide.examples?.length > 0 && (
                            <div className="space-y-2.5">
                              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Ví dụ câu trả lời bằng tiếng Anh
                              </h4>
                              <div className="space-y-3">
                                {activeGuide.examples.map((ex, idx) => (
                                  <div
                                    key={idx}
                                    className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      {ex.promptEn && (
                                        <div className="text-xs font-semibold text-sky-300">
                                          {wordText(ex.promptEn)}
                                          {speakBtn(ex.promptEn, `Nghe câu hỏi ví dụ ${idx + 1}`)}
                                        </div>
                                      )}
                                      <span
                                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                          ex.groundedInStory
                                            ? "bg-emerald-950/80 text-emerald-300"
                                            : "bg-amber-950/70 text-amber-200"
                                        }`}
                                      >
                                        {ex.groundedInStory ? "Dựa trên My Story" : "Ví dụ giả định"}
                                      </span>
                                    </div>
                                    <p className="text-sm text-white leading-relaxed whitespace-pre-line">
                                      {wordText(ex.answerEn)}
                                      {speakBtn(ex.answerEn, `Nghe câu trả lời mẫu ${idx + 1}`)}
                                    </p>
                                    {ex.noteVi && (
                                      <p className="text-xs text-slate-300 leading-relaxed border-t border-slate-800 pt-2">
                                        {ex.noteVi}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                        </>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {cropFile && <ImageCrop file={cropFile} onCancel={() => setCropFile(null)} onApply={(chosen) => { setCropFile(null); void handleSelectFile(chosen); }} />}
    </section>
    </>
  );
}
