"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useLanguage } from "./LanguageContext";
import { translatePage } from "../lib/lookup/page-ui.mjs";
import IeltsWritingPractice from "./IeltsWritingPractice";
import ImageCrop from "./ImageCrop";
import SpeakBtn from "./SpeakBtn";
import { compactRequirement, ieltsQuestion } from "../lib/ielts-question.mjs";

const MAX_BYTES = 5 * 1024 * 1024;
const STORY_MAX_LEN = 3000;
const FORMAT_MAX_LEN = 2000;
const FORMAT_NAME_MAX_LEN = 80;
const MAX_FORMATS = 20;
const NEW_FORMAT_ID = "";
const VOCAB_PROMPT_MAX_LEN = 2000;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const FORMAT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UPLOAD_TTL_MS = 55 * 60 * 1000;
const POLL_TIMEOUT_MS = 12 * 60 * 1000;
const POLL_INITIAL_MS = 1200;
const POLL_MAX_MS = 4000;
const MAX_POLL_TRANSIENT_ERRORS = 4;
const UPLOAD_EXPIRED_RE = /hết hạn|không tồn tại|tải lên lại|expired|not found/i;

const buildProgressSteps = (progress) => {
  if (!progress?.phase) return [];
  const stepKeys = ["uploadTask"];
  if (progress.hasNewVocabUpload) stepKeys.push("uploadVocab");
  stepKeys.push("submitJob");
  stepKeys.push(progress.dedupComplete ? "checkResult" : "generateGuide");

  if (progress.phase === "complete") {
    return stepKeys.map((key) => ({ key, state: "completed" }));
  }

  const activeIdx = stepKeys.indexOf(progress.phase);
  if (activeIdx === -1) return [];
  return stepKeys.map((key, idx) => ({
    key,
    state: idx < activeIdx ? "completed" : idx === activeIdx ? (progress.failed ? "failed" : "running") : "waiting",
  }));
};

const normalizeFormatPresets = (list) => {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, FORMAT_NAME_MAX_LEN) : "";
    const text = typeof item.text === "string" ? item.text.slice(0, FORMAT_MAX_LEN) : "";
    if (!FORMAT_ID_RE.test(id) || seen.has(id) || !name || !text.trim()) continue;
    seen.add(id);
    out.push({ id, name, text });
    if (out.length >= MAX_FORMATS) break;
  }
  return out;
};

const createFormatId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `fmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
const SPEECH_LANG_MAP = {
  vi: "vi-VN",
  "vi-VN": "vi-VN",
  en: "en-US",
  "en-US": "en-US",
  ja: "ja-JP",
  "ja-JP": "ja-JP",
  ko: "ko-KR",
  "ko-KR": "ko-KR",
  zh: "zh-TW",
  "zh-TW": "zh-TW",
};
const SPEAK_BTN_CLASS =
  "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 text-slate-200 hover:bg-slate-800 hover:text-white";
const QUESTION_COLORS = {
  amber: "bg-amber-500/25 text-amber-100",
  violet: "bg-violet-500/30 text-violet-100",
  blue: "bg-sky-500/25 text-sky-100",
  green: "bg-emerald-500/25 text-emerald-100",
  pink: "bg-pink-500/25 text-pink-100",
};
const REQUIREMENT_COLORS = {
  violet: ["bg-violet-400 text-violet-950", "text-violet-200"],
  green: ["bg-emerald-400 text-emerald-950", "text-emerald-300"],
  pink: ["bg-pink-400 text-pink-950", "text-pink-300"],
};
const BAND_OPTIONS = [
  "",
  "0", "0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5",
  "5", "5.5", "6", "6.5", "7", "7.5", "8", "8.5", "9",
];

const sleepAbortable = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export default function IeltsWriting({ onGuideChange, clickableText }) {
  const { targetLang } = useLanguage();
  const ptext = (text) => translatePage(text, targetLang);
  const vtext = (vi, en) => ptext(targetLang?.startsWith("vi") ? vi : en);
  const guideSpeechLang = SPEECH_LANG_MAP[targetLang] || "vi-VN";
  const inputId = useId();
  const bandId = useId();
  const vocabLabelId = useId();
  const vocabImageId = useId();
  const vocabPromptId = useId();
  const storyId = useId();
  const formatId = useId();
  const formatPresetId = useId();
  const formatNameId = useId();
  const storyLabelId = useId();
  const formatLabelId = useId();
  const fileRef = useRef(null);
  const vocabFileRef = useRef(null);
  const abortRef = useRef(null);
  const requestSeq = useRef(0);
  const prefsAbortRef = useRef(null);
  const prefsSeqRef = useRef(0);
  const prefsDirtyRef = useRef(false);
  const prefsEditVersionRef = useRef(0);
  const savedFormatRef = useRef("");
  const formatDraftDirtyRef = useRef(false);
  const prefsSaveAbortRef = useRef(null);
  const prefsSaveSeqRef = useRef(0);
  const taskUploadRef = useRef(null);
  const vocabUploadRef = useRef(null);
  const taskUploadAbortRef = useRef(null);
  const vocabUploadAbortRef = useRef(null);
  const taskUploadSeqRef = useRef(0);
  const vocabUploadSeqRef = useRef(0);
  const currentTaskFileRef = useRef(null);
  const currentVocabFileRef = useRef(null);

  const cacheVersion = useRef({ task: 0, vocabulary: 0 });
  const [cachedTask, setCachedTask] = useState(null);
  const [cachedVocab, setCachedVocab] = useState(null);
  const [cacheText, setCacheText] = useState(null);
  const [cacheVocabPending, setCacheVocabPending] = useState(false);
  const [vocabChoice, setVocabChoice] = useState(null);
  const lang = targetLang || "vi";
  const currentSnapshot = cacheText?.lang === lang ? cacheText.id : undefined;
  const sameSnapshot = (image) => image?.lang === lang && (currentSnapshot === undefined || image.id === currentSnapshot);
  const restoredTask = sameSnapshot(cachedTask) ? cachedTask : null;
  const restoredVocab = sameSnapshot(cachedVocab) && (!restoredTask || cachedVocab.id === restoredTask.id) ? cachedVocab : null;

  const discardCachedImage = (kind) => {
    cacheVersion.current[kind]++;
    if (kind === "task") setCachedTask(null);
    else {
      setCachedVocab(null);
      setCacheVocabPending(false);
    }
  };

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [taskUploadState, setTaskUploadState] = useState({ status: "idle", error: null });
  const [vocabEnabled, setVocabEnabled] = useState(false);
  const hasVocabulary = vocabChoice ?? (Boolean(restoredVocab) || vocabEnabled);
  const [vocabFile, setVocabFile] = useState(null);
  const [vocabPreviewUrl, setVocabPreviewUrl] = useState(null);
  const [vocabUploadState, setVocabUploadState] = useState({ status: "idle", error: null });
  const [cropSession, setCropSession] = useState(null);
  const [savedVocabImageId, setSavedVocabImageId] = useState(null);
  const [removeSavedVocabImage, setRemoveSavedVocabImage] = useState(false);
  const [vocabPrompt, setVocabPrompt] = useState("");
  const [promptStatus, setPromptStatus] = useState(null);
  const promptWrite = useRef({ pending: null, timer: null, active: false, edited: false, mounted: false });
  const [bandStatus, setBandStatus] = useState(null);
  const bandWrite = useRef({ pending: null, timer: null, active: false, edited: false, mounted: false });
  const [vocabError, setVocabError] = useState(null);
  const [band, setBand] = useState("");
  const [storyEnabled, setStoryEnabled] = useState(false);
  const [story, setStory] = useState("");
  const [storyStatus, setStoryStatus] = useState(null);
  const storyWrite = useRef({ pending: null, timer: null, active: false, edited: false, mounted: false });
  const [formatEnabled, setFormatEnabled] = useState(false);
  const [format, setFormat] = useState("");
  const [formatPresets, setFormatPresets] = useState([]);
  const [selectedFormatId, setSelectedFormatId] = useState(NEW_FORMAT_ID);
  const [formatName, setFormatName] = useState("");
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsLoadError, setPrefsLoadError] = useState(null);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsSaveStatus, setPrefsSaveStatus] = useState(null);
  const [prefsSaveError, setPrefsSaveError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [combiningVocab, setCombiningVocab] = useState(false);
  const [jobProgress, setJobProgress] = useState(null);
  const [error, setError] = useState(null);
  const [guide, setGuide] = useState(null);
  const [activeSection, setActiveSection] = useState("brief");

  const loadPreferences = async () => {
    const seq = ++prefsSeqRef.current;
    prefsAbortRef.current?.abort();
    const controller = new AbortController();
    prefsAbortRef.current = controller;
    setPrefsLoading(true);
    setPrefsLoadError(null);

    try {
      const res = await fetch("/api/ielts-writing-preferences", {
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (seq !== prefsSeqRef.current || controller.signal.aborted) return;
      if (!res.ok || !data || typeof data !== "object") {
        throw new Error(data?.error || ptext("Could not load saved preferences."));
      }
      const loadedPresets = normalizeFormatPresets(data.formats);
      const loadedFormat = typeof data.format === "string" ? data.format.slice(0, FORMAT_MAX_LEN) : "";
      savedFormatRef.current = loadedFormat;
      setFormatPresets(loadedPresets);
      const loadedVocabId =
        typeof data.vocabularyImageId === "string" && UUID_RE.test(data.vocabularyImageId)
          ? data.vocabularyImageId
          : null;
      setSavedVocabImageId(loadedVocabId);
      if (!promptWrite.current.edited) {
        setVocabPrompt(typeof data.vocabPrompt === "string" ? data.vocabPrompt.slice(0, VOCAB_PROMPT_MAX_LEN) : "");
      }
      if (!bandWrite.current.edited) {
        setBand(typeof data.band === "string" && BAND_OPTIONS.includes(data.band) ? data.band : "");
      }
      if (!storyWrite.current.edited) {
        setStoryEnabled(Boolean(data.storyEnabled));
        setStory(typeof data.story === "string" ? data.story.slice(0, STORY_MAX_LEN) : "");
      }
      if (!prefsDirtyRef.current) {
        const matched = loadedFormat ? loadedPresets.find((item) => item.text === loadedFormat) : null;
        setVocabEnabled(Boolean(data.vocabEnabled));
        setRemoveSavedVocabImage(false);
        setFormatEnabled(Boolean(data.formatEnabled));
        if (matched) {
          setSelectedFormatId(matched.id);
          setFormatName(matched.name);
          setFormat(matched.text);
        } else {
          setSelectedFormatId(NEW_FORMAT_ID);
          setFormatName("");
          setFormat(loadedFormat);
        }
        formatDraftDirtyRef.current = false;
      }
      setPrefsLoaded(true);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== prefsSeqRef.current) return;
      setPrefsLoadError(err?.message || ptext("Could not load saved preferences."));
    } finally {
      if (seq === prefsSeqRef.current) setPrefsLoading(false);
      if (prefsAbortRef.current === controller) prefsAbortRef.current = null;
    }
  };

  const save = async (field) => {
    const write = (field === "band" ? bandWrite : promptWrite).current;
    const setStatus = field === "band" ? setBandStatus : setPromptStatus;
    clearTimeout(write.timer);
    write.timer = null;
    if (write.active || write.pending === null || !write.mounted) return;
    const value = write.pending;
    write.pending = null;
    write.active = true;
    setStatus("saving");
    try {
      const res = await fetch("/api/ielts-writing-preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
        keepalive: true,
      });
      if (!res.ok || (await res.json())?.[field] !== value) throw new Error("Preference save failed");
      if (write.mounted && write.pending === null) setStatus("saved");
    } catch {
      if (write.mounted && write.pending === null) {
        write.pending = value;
        setStatus("failed");
        return;
      }
    } finally {
      write.active = false;
    }
    if (write.mounted && write.pending !== null && write.timer === null) void save(field);
  };

  const saveVocabPrompt = () => void save("vocabPrompt");

  const saveStory = async () => {
    const write = storyWrite.current;
    clearTimeout(write.timer);
    write.timer = null;
    if (write.active || write.pending === null || !write.mounted) return;
    const value = write.pending;
    write.pending = null;
    write.active = true;
    setStoryStatus("saving");
    try {
      const res = await fetch("/api/ielts-writing-preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyPreference: value }),
        keepalive: true,
      });
      const data = await res.json();
      if (!res.ok || !data?.storyPreference || typeof data.storyPreference.storyEnabled !== "boolean" || typeof data.storyPreference.story !== "string") throw new Error("Preference save failed");
      if (write.mounted && write.pending === null) {
        setStoryEnabled(data.storyPreference.storyEnabled);
        setStory(data.storyPreference.story.slice(0, STORY_MAX_LEN));
        setStoryStatus("saved");
      }
    } catch {
      if (write.mounted && write.pending === null) {
        write.pending = value;
        setStoryStatus("failed");
        return;
      }
    } finally {
      write.active = false;
    }
    if (write.pending !== null && write.timer === null) {
      if (write.mounted) void saveStory();
      else void saveStoryFinal(write);
    }
  };
  const saveStoryFinal = async (write) => {
    if (write.active || write.pending === null) return;
    const value = write.pending;
    write.pending = null;
    write.active = true;
    try {
      await fetch("/api/ielts-writing-preferences", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ storyPreference: value }), keepalive: true });
    } catch {}
    write.active = false;
  };
  const flushStory = () => {
    const write = storyWrite.current;
    clearTimeout(write.timer);
    write.timer = null;
    if (write.pending !== null && !write.active) {
      if (write.mounted) void saveStory();
      else void saveStoryFinal(write);
    }
  };
  const queueStory = (next) => {
    const write = storyWrite.current;
    write.edited = true;
    write.pending = next;
    setStoryStatus("saving");
    void saveStory();
  };

  useEffect(() => {
    const write = promptWrite.current;
    write.mounted = true;
    bandWrite.current.mounted = true;
    storyWrite.current.mounted = true;
    window.addEventListener("pagehide", saveVocabPrompt);
    window.addEventListener("pagehide", flushStory);
    loadPreferences();
    return () => {
      void saveVocabPrompt();
      write.mounted = false;
      bandWrite.current.mounted = false;
      flushStory();
      storyWrite.current.mounted = false;
      clearTimeout(write.timer);
      window.removeEventListener("pagehide", saveVocabPrompt);
      window.removeEventListener("pagehide", flushStory);
      prefsSeqRef.current += 1;
      prefsAbortRef.current?.abort();
      prefsAbortRef.current = null;
      prefsSaveSeqRef.current += 1;
      prefsSaveAbortRef.current?.abort();
      prefsSaveAbortRef.current = null;
    };
  }, []);

  const validateImageFile = (nextFile, kind) => {
    if (!nextFile) return null;
    if (nextFile.type && !ALLOWED_TYPES.has(nextFile.type.toLowerCase())) {
      return kind === "task"
        ? ptext("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.")
        : vtext("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.", "Only JPEG, PNG, or WebP images are supported.");
    }
    if (nextFile.size <= 0 || nextFile.size > MAX_BYTES) {
      return kind === "task"
        ? ptext("Ảnh phải có dung lượng tối đa 5 MiB.")
        : vtext("Ảnh phải có dung lượng tối đa 5 MiB.", "Image must be at most 5 MiB.");
    }
    return null;
  };

  const getSlotControl = (kind) =>
    kind === "task"
      ? {
          cacheRef: taskUploadRef,
          abortRef: taskUploadAbortRef,
          seqRef: taskUploadSeqRef,
          fileRef: currentTaskFileRef,
          setUploadState: setTaskUploadState,
        }
      : {
          cacheRef: vocabUploadRef,
          abortRef: vocabUploadAbortRef,
          seqRef: vocabUploadSeqRef,
          fileRef: currentVocabFileRef,
          setUploadState: setVocabUploadState,
        };

  const getCachedUploadId = (cacheRef, targetFile, kind) => {
    const cached = cacheRef.current;
    if (
      cached &&
      cached.file === targetFile &&
      cached.kind === kind &&
      typeof cached.imageId === "string" &&
      UUID_RE.test(cached.imageId) &&
      Date.now() - cached.uploadedAt < UPLOAD_TTL_MS
    ) {
      return cached.imageId;
    }
    return null;
  };

  const invalidateSlotUpload = (kind, nextState = { status: "idle", error: null }) => {
    const { cacheRef, abortRef: slotAbortRef, seqRef, setUploadState } = getSlotControl(kind);
    seqRef.current += 1;
    slotAbortRef.current?.abort();
    slotAbortRef.current = null;
    cacheRef.current = null;
    setUploadState(nextState);
  };

  const markSlotExpired = (kind, targetFile, message) => {
    const { cacheRef, abortRef: slotAbortRef, seqRef, fileRef: currentFileRef, setUploadState } = getSlotControl(kind);
    if (targetFile && currentFileRef.current !== targetFile) return;
    seqRef.current += 1;
    slotAbortRef.current?.abort();
    slotAbortRef.current = null;
    cacheRef.current = null;
    setUploadState({
      status: "error",
      error:
        message ||
        vtext(
          "Ảnh tạm đã hết hạn. Nhấn tải lên lại để tiếp tục.",
          "Staged upload expired. Click retry upload to continue."
        ),
    });
  };

  const uploadImageRequest = async (targetFile, kind, signal) => {
    const fd = new FormData();
    fd.append("kind", kind);
    fd.append("image", targetFile);
    const res = await fetch("/api/ielts-writing/upload", {
      method: "POST",
      body: fd,
      signal,
    });
    const data = await res.json().catch(() => null);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (
      res.status !== 201 ||
      !data ||
      data.kind !== kind ||
      typeof data.imageId !== "string" ||
      !UUID_RE.test(data.imageId)
    ) {
      throw new Error(
        data?.error || vtext("Tải ảnh lên thất bại. Vui lòng thử lại.", "Image upload failed. Please try again.")
      );
    }
    return data.imageId;
  };

  const stageSlotUpload = async (targetFile, kind) => {
    if (!targetFile) return null;
    const { cacheRef, abortRef: slotAbortRef, seqRef, setUploadState } = getSlotControl(kind);
    const seq = ++seqRef.current;
    slotAbortRef.current?.abort();
    const controller = new AbortController();
    slotAbortRef.current = controller;
    cacheRef.current = null;
    setUploadState({ status: "pending", error: null });

    try {
      const imageId = await uploadImageRequest(targetFile, kind, controller.signal);
      if (seq !== seqRef.current || controller.signal.aborted) return null;
      cacheRef.current = { file: targetFile, kind, imageId, uploadedAt: Date.now() };
      setUploadState({ status: "ready", error: null });
      return imageId;
    } catch (err) {
      if (err?.name === "AbortError" || seq !== seqRef.current || controller.signal.aborted) return null;
      cacheRef.current = null;
      setUploadState({
        status: "error",
        error: err?.message || vtext("Tải ảnh lên thất bại. Vui lòng thử lại.", "Image upload failed. Please try again."),
      });
      return null;
    } finally {
      if (slotAbortRef.current === controller) slotAbortRef.current = null;
    }
  };

  const ensureUploadedImage = async (targetFile, kind, cacheRef, signal) => {
    const reused = getCachedUploadId(cacheRef, targetFile, kind);
    if (reused) return reused;

    const { abortRef: slotAbortRef, seqRef, setUploadState } = getSlotControl(kind);
    if (slotAbortRef.current) {
      throw new Error(
        vtext("Ảnh đang được tải lên. Vui lòng đợi hoàn tất.", "Image upload is still in progress. Please wait.")
      );
    }
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const seq = ++seqRef.current;
    const slotController = new AbortController();
    slotAbortRef.current = slotController;
    const onParentAbort = () => slotController.abort();
    signal?.addEventListener("abort", onParentAbort, { once: true });
    setUploadState({ status: "pending", error: null });

    try {
      const imageId = await uploadImageRequest(targetFile, kind, slotController.signal);
      if (seq !== seqRef.current || slotController.signal.aborted || signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      cacheRef.current = { file: targetFile, kind, imageId, uploadedAt: Date.now() };
      setUploadState({ status: "ready", error: null });
      return imageId;
    } catch (err) {
      const isAborted = err?.name === "AbortError" || slotController.signal.aborted || signal?.aborted;
      if (seq === seqRef.current) {
        cacheRef.current = null;
        setUploadState({
          status: "error",
          error: isAborted
            ? vtext(
                "Tải ảnh bị gián đoạn. Nhấn tải lên lại để tiếp tục.",
                "Image upload was interrupted. Click retry upload to continue."
              )
            : err?.message || vtext("Tải ảnh lên thất bại. Vui lòng thử lại.", "Image upload failed. Please try again."),
        });
      }
      throw err;
    } finally {
      signal?.removeEventListener("abort", onParentAbort);
      if (slotAbortRef.current === slotController) slotAbortRef.current = null;
    }
  };

  const markPrefsEdited = ({ formatDraft = false } = {}) => {
    prefsDirtyRef.current = true;
    if (formatDraft) formatDraftDirtyRef.current = true;
    prefsEditVersionRef.current += 1;
    setPrefsSaveStatus(null);
    setPrefsSaveError(null);
  };

  const handleSelectFormatPreset = (nextId) => {
    if (prefsSaving) return;
    setPrefsSaveStatus(null);
    setPrefsSaveError(null);
    if (nextId === NEW_FORMAT_ID) {
      setSelectedFormatId(NEW_FORMAT_ID);
      setFormatName("");
      setFormat("");
      formatDraftDirtyRef.current = false;
      return;
    }
    const preset = formatPresets.find((item) => item.id === nextId);
    if (!preset) return;
    setSelectedFormatId(preset.id);
    setFormatName(preset.name);
    setFormat(preset.text);
    formatDraftDirtyRef.current = false;
  };

  const handleSavePreferences = async () => {
    const replacingVocabSelected = Boolean(vocabEnabled && vocabFile);
    if (
      !prefsLoaded ||
      prefsLoading ||
      prefsSaving ||
      combiningVocab ||
      (replacingVocabSelected && vocabUploadState.status !== "ready")
    ) {
      return;
    }
    const editVer = prefsEditVersionRef.current;
    const saveSeq = ++prefsSaveSeqRef.current;
    const trimmedName = formatName.trim();
    const boundedText = format.slice(0, FORMAT_MAX_LEN);
    const trimmedText = boundedText.trim();
    const selectedPreset =
      selectedFormatId !== NEW_FORMAT_ID
        ? formatPresets.find((item) => item.id === selectedFormatId) || null
        : null;
    const hasDraftInput = Boolean(trimmedName || trimmedText);
    const shouldMutateFormats =
      formatEnabled &&
      (formatDraftDirtyRef.current || (selectedFormatId === NEW_FORMAT_ID && hasDraftInput));

    let nextFormats = formatPresets;
    let nextSelectedId = selectedPreset ? selectedPreset.id : NEW_FORMAT_ID;
    let nextSavedFormat = savedFormatRef.current;

    if (shouldMutateFormats) {
      if (hasDraftInput) {
        if (!trimmedName) {
          setPrefsSaveError(vtext("Nhập tên cho format trước khi lưu.", "Enter a name for this format before saving."));
          return;
        }
        if (trimmedName.length > FORMAT_NAME_MAX_LEN) {
          setPrefsSaveError(
            vtext(
              `Tên format tối đa ${FORMAT_NAME_MAX_LEN} ký tự.`,
              `Format name must be ${FORMAT_NAME_MAX_LEN} characters or fewer.`
            )
          );
          return;
        }
        if (!trimmedText) {
          setPrefsSaveError(vtext("Nhập nội dung format trước khi lưu.", "Enter format instructions before saving."));
          return;
        }
        if (selectedPreset) {
          nextFormats = formatPresets.map((item) =>
            item.id === selectedPreset.id ? { ...item, name: trimmedName, text: boundedText } : item
          );
          nextSelectedId = selectedPreset.id;
        } else {
          if (formatPresets.length >= MAX_FORMATS) {
            setPrefsSaveError(
              vtext(
                `Chỉ lưu được tối đa ${MAX_FORMATS} format.`,
                `You can save up to ${MAX_FORMATS} formats.`
              )
            );
            return;
          }
          const newId = createFormatId();
          nextFormats = [...formatPresets, { id: newId, name: trimmedName, text: boundedText }];
          nextSelectedId = newId;
        }
        nextSavedFormat = boundedText;
      } else if (!selectedPreset) {
        nextSavedFormat = "";
      }
    }

    const payload = {
      formatEnabled: Boolean(formatEnabled),
      format: nextSavedFormat.slice(0, FORMAT_MAX_LEN),
      formats: nextFormats,
      vocabEnabled: Boolean(vocabEnabled),
    };
    const replacingVocabFile = vocabEnabled ? vocabFile : null;
    const shouldClearSavedVocab = Boolean(
      vocabEnabled && !replacingVocabFile && removeSavedVocabImage && savedVocabImageId
    );

    prefsSaveAbortRef.current?.abort();
    const controller = new AbortController();
    prefsSaveAbortRef.current = controller;
    setPrefsSaving(true);
    setPrefsSaveStatus(null);
    setPrefsSaveError(null);

    try {
      if (replacingVocabFile) {
        payload.vocabularyImageId = await ensureUploadedImage(
          replacingVocabFile,
          "vocabulary",
          vocabUploadRef,
          controller.signal
        );
        if (saveSeq !== prefsSaveSeqRef.current || controller.signal.aborted) return;
      } else if (shouldClearSavedVocab) {
        payload.vocabularyImageId = null;
      }

      const res = await fetch("/api/ielts-writing-preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (saveSeq !== prefsSaveSeqRef.current || controller.signal.aborted) return;
      if (!res.ok) {
        if (replacingVocabFile && UPLOAD_EXPIRED_RE.test(String(data?.error || ""))) {
          markSlotExpired("vocabulary", replacingVocabFile, String(data?.error || ""));
        }
        throw new Error(data?.error || ptext("Could not save preferences."));
      }
      const persistedFormats = normalizeFormatPresets(data?.formats ?? payload.formats);
      const persistedFormat =
        typeof data?.format === "string" ? data.format.slice(0, FORMAT_MAX_LEN) : payload.format;
      const persistedVocabId =
        typeof data?.vocabularyImageId === "string" && UUID_RE.test(data.vocabularyImageId)
          ? data.vocabularyImageId
          : null;
      savedFormatRef.current = persistedFormat;
      setFormatPresets(persistedFormats);
      setSavedVocabImageId(persistedVocabId);
      if (shouldMutateFormats && hasDraftInput) {
        const savedPreset = persistedFormats.find((item) => item.id === nextSelectedId);
        if (savedPreset) {
          formatDraftDirtyRef.current = false;
          setSelectedFormatId(savedPreset.id);
          setFormatName(savedPreset.name);
          setFormat(savedPreset.text);
        }
      }
      if (prefsEditVersionRef.current === editVer) {
        prefsDirtyRef.current = false;
        formatDraftDirtyRef.current = false;
        if (replacingVocabFile) {
          currentVocabFileRef.current = null;
          setVocabFile(null);
          invalidateSlotUpload("vocabulary");
        }
        setRemoveSavedVocabImage(false);
        if (data && typeof data === "object") {
          setVocabEnabled(Boolean(data.vocabEnabled));
          setFormatEnabled(Boolean(data.formatEnabled));
        }
      }
      setPrefsSaveStatus(ptext("Saved across your devices."));
    } catch (err) {
      if (err?.name === "AbortError" || saveSeq !== prefsSaveSeqRef.current) return;
      setPrefsSaveError(err?.message || ptext("Could not save preferences."));
    } finally {
      if (saveSeq === prefsSaveSeqRef.current) setPrefsSaving(false);
      if (prefsSaveAbortRef.current === controller) prefsSaveAbortRef.current = null;
    }
  };

  useEffect(() => {
    onGuideChange?.(guide);
    setActiveSection("brief");
  }, [guide, onGuideChange]);

  useEffect(() => {
    return () => {
      taskUploadSeqRef.current += 1;
      taskUploadAbortRef.current?.abort();
      taskUploadAbortRef.current = null;
      vocabUploadSeqRef.current += 1;
      vocabUploadAbortRef.current?.abort();
      vocabUploadAbortRef.current = null;
      requestSeq.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    const seq = ++requestSeq.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(false);
    setJobProgress(null);
    setGuide(null);
    setError(null);

    (async () => {
      try {
        const res = await fetch(
          `/api/ielts-writing?targetLang=${encodeURIComponent(targetLang || "vi")}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (seq !== requestSeq.current || controller.signal.aborted || !data) return;
        setCacheText({ lang: targetLang || "vi", id: res.headers.get("X-Ielts-Image-Id") });
        if (data.guide) setGuide(data.guide);
      } catch (err) {
        if (err?.name === "AbortError" || seq !== requestSeq.current) return;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    })();

    return () => {
      requestSeq.current += 1;
      controller.abort();
      if (abortRef.current === controller) abortRef.current = null;
    };
  }, [targetLang]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const versions = { ...cacheVersion.current };
    setCacheVocabPending(true);
    setVocabChoice(null);
    for (const kind of ["task", "vocabulary"]) {
      const current = () => !signal.aborted && versions[kind] === cacheVersion.current[kind];
      void (async () => {
        try {
          const res = await fetch(`/api/ielts-writing?targetLang=${encodeURIComponent(lang)}&cachedImage=${kind}`, {
            cache: "no-store", signal,
          });
          const id = res.headers.get("X-Ielts-Image-Id");
          if (!res.ok || !id || !UUID_RE.test(id)) return;
          const blob = await res.blob();
          if (!current() || blob.size < 1 || blob.size > MAX_BYTES || !/^image\/(jpeg|png|webp)$/.test(blob.type)) return;
          const image = { lang, id, url: URL.createObjectURL(blob) };
          (kind === "task" ? setCachedTask : setCachedVocab)(image);
        } catch {
          // Missing or slow media must not block the guide or other image.
        } finally {
          if (kind === "vocabulary" && current()) setCacheVocabPending(false);
        }
      })();
    }
    return () => controller.abort();
  }, [lang]);

  useEffect(() => () => { if (cachedTask) URL.revokeObjectURL(cachedTask.url); }, [cachedTask]);
  useEffect(() => () => { if (cachedVocab) URL.revokeObjectURL(cachedVocab.url); }, [cachedVocab]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!vocabFile) {
      setVocabPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(vocabFile);
    setVocabPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [vocabFile]);

  const invalidateResult = () => {
    requestSeq.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setJobProgress(null);
    setGuide(null);
    setError(null);
  };

  const handleSelectFile = (nextFile) => {
    if (!nextFile) return;
    const validationError = validateImageFile(nextFile, "task");
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setCropSession({ kind: "task", file: nextFile });
  };

  const handleSelectVocabFile = (nextFile) => {
    if (!nextFile) return;
    const validationError = validateImageFile(nextFile, "vocabulary");
    if (validationError) {
      setVocabError(validationError);
      return;
    }
    setVocabError(null);
    setCropSession({ kind: "vocabulary", file: nextFile });
  };

  const handleSelectVocabFiles = async (files) => {
    if (combiningVocab) return;
    const selected = Array.from(files || []);
    if (!selected.length) return;
    if (selected.length === 1) return handleSelectVocabFile(selected[0]);
    if (selected.length > 4) {
      setVocabError(vtext("Chỉ chọn tối đa 4 ảnh từ vựng.", "Choose up to 4 vocabulary images."));
      return;
    }
    for (const imageFile of selected) {
      const validationError = validateImageFile(imageFile, "vocabulary");
      if (validationError) {
        setVocabError(validationError);
        return;
      }
    }
    setVocabError(null);
    setCombiningVocab(true);
    try {
      const images = [];
      let width = 0;
      let totalHeight = 0;
      for (const imageFile of selected) {
        const url = URL.createObjectURL(imageFile);
        try {
          const image = new Image();
          await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = () => reject(new Error(vtext("Không đọc được ảnh từ vựng.", "Could not read vocabulary image.")));
            image.src = url;
          });
          images.push({ image, width: image.naturalWidth, height: image.naturalHeight });
          width = Math.max(width, image.naturalWidth);
          totalHeight += image.naturalHeight;
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      const scale = Math.min(1, 1600 / width, 8000 / totalHeight, Math.sqrt(12000000 / (width * totalHeight)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(width * scale));
      canvas.height = Math.max(1, Math.floor(totalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error(vtext("Không thể ghép ảnh từ vựng.", "Could not combine vocabulary images."));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      let y = 0;
      for (const item of images) {
        const w = Math.max(1, Math.floor(item.width * scale));
        const h = Math.max(1, Math.floor(item.height * scale));
        const x = Math.floor((canvas.width - w) / 2);
        context.drawImage(item.image, x, y, w, h);
        y += h;
      }
      let blob = null;
      for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5]) {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (!blob || blob.size <= MAX_BYTES) break;
      }
      if (!blob) throw new Error(vtext("Không thể tạo ảnh từ vựng ghép.", "Could not create combined vocabulary image."));
      if (blob.size > MAX_BYTES) throw new Error(vtext("Ảnh từ vựng ghép vượt quá 5 MiB.", "Combined vocabulary image exceeds 5 MiB."));
      handleSelectVocabFile(new File([blob], "ielts-vocab-combined.jpg", { type: "image/jpeg" }));
    } catch (cause) {
      setVocabError(cause instanceof Error ? cause.message : vtext("Không thể ghép ảnh từ vựng.", "Could not combine vocabulary images."));
    } finally {
      setCombiningVocab(false);
    }
  };

  const handleRemoveVocabFile = () => {
    discardCachedImage("vocabulary");
    if (restoredVocab && !vocabFile) setVocabChoice(false);
    invalidateResult();
    setVocabError(null);
    currentVocabFileRef.current = null;
    invalidateSlotUpload("vocabulary");
    setVocabFile(null);
  };

  const handleCropCancel = () => {
    setCropSession(null);
  };

  const handleCropApply = (confirmedFile) => {
    const activeCrop = cropSession;
    setCropSession(null);
    if (!activeCrop || !confirmedFile) return;

    if (activeCrop.kind === "task") {
      const validationError = validateImageFile(confirmedFile, "task");
      if (validationError) {
        setError(validationError);
        return;
      }
      invalidateResult();
      discardCachedImage("task");
      discardCachedImage("vocabulary");
      currentTaskFileRef.current = confirmedFile;
      setFile(confirmedFile);
      void stageSlotUpload(confirmedFile, "task");
      return;
    }

    const validationError = validateImageFile(confirmedFile, "vocabulary");
    if (validationError) {
      setVocabError(validationError);
      return;
    }
    invalidateResult();
    setVocabError(null);
    discardCachedImage("vocabulary");
    setVocabChoice(true);
    currentVocabFileRef.current = confirmedFile;
    setVocabFile(confirmedFile);
    setRemoveSavedVocabImage(false);
    markPrefsEdited();
    void stageSlotUpload(confirmedFile, "vocabulary");
  };

  const handleBandChange = (nextBand) => {
    invalidateResult();
    setBand(nextBand);
    const write = bandWrite.current;
    write.edited = true;
    write.pending = nextBand;
    setBandStatus("saving");
    void save("band");
  };

  const isTaskReady = Boolean(file ? taskUploadState.status === "ready" : restoredTask);
  const isVocabBlocked = Boolean(hasVocabulary && vocabFile && vocabUploadState.status !== "ready") ||
    Boolean(!file && restoredTask && !vocabFile && vocabChoice !== false && cacheVocabPending);
  const canSubmit = Boolean(isTaskReady && !isVocabBlocked && !combiningVocab && !loading);
  const canSavePreferences = Boolean(
    prefsLoaded &&
      !prefsLoading &&
      !prefsSaving &&
      !combiningVocab &&
      !(vocabEnabled && vocabFile && vocabUploadState.status !== "ready")
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;

    const seq = ++requestSeq.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const activeFile = file;
    const activeVocabFile = hasVocabulary ? vocabFile : null;
    const activeCachedTask = activeFile ? null : restoredTask;
    const activeCachedVocab = hasVocabulary && !activeVocabFile ? restoredVocab : null;
    const activeSavedVocabId = hasVocabulary && !activeVocabFile && !removeSavedVocabImage && (!activeCachedTask || vocabChoice === true) ? savedVocabImageId : null;
    const hasNewVocabUpload = Boolean(activeVocabFile);
    const updateProgress = (phase, extra = {}) => {
      setJobProgress((prev) => ({
        phase,
        hasNewVocabUpload,
        dedupComplete: extra.dedupComplete ?? prev?.dedupComplete ?? false,
        reconnecting: extra.reconnecting ?? false,
        failed: extra.failed ?? false,
      }));
    };

    setLoading(true);
    setJobProgress({
      phase: "uploadTask",
      hasNewVocabUpload,
      dedupComplete: false,
      reconnecting: false,
      failed: false,
    });
    setError(null);
    setGuide(null);

    try {
      const taskImageId = activeCachedTask?.id ?? await ensureUploadedImage(activeFile, "task", taskUploadRef, controller.signal);
      if (seq !== requestSeq.current || controller.signal.aborted) return;

      let resolvedVocabImageId = activeCachedVocab?.id ?? activeSavedVocabId;
      if (activeVocabFile) {
        updateProgress("uploadVocab");
        resolvedVocabImageId = await ensureUploadedImage(
          activeVocabFile,
          "vocabulary",
          vocabUploadRef,
          controller.signal
        );
        if (seq !== requestSeq.current || controller.signal.aborted) return;
      }

      const payload = {
        targetLang: targetLang || "vi",
        imageId: taskImageId,
      };
      if (band !== "") payload.band = band;
      if (hasVocabulary) {
        if (resolvedVocabImageId) payload.vocabularyImageId = resolvedVocabImageId;
        const trimmedVocabPrompt = vocabPrompt.trim();
        if (trimmedVocabPrompt) payload.vocabularyPrompt = trimmedVocabPrompt;
      }
      if (storyEnabled) {
        const trimmedStory = story.trim();
        if (trimmedStory) payload.story = trimmedStory;
      }
      if (formatEnabled) {
        const trimmedFormat = format.trim();
        if (trimmedFormat) payload.format = trimmedFormat;
      }

      updateProgress("submitJob");
      const res = await fetch("/api/ielts-writing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (seq !== requestSeq.current || controller.signal.aborted) return;
      if (res.status !== 202 || !data?.jobId || typeof data.jobId !== "string") {
        const msg = String(data?.error || "");
        if (res.status === 400 && UPLOAD_EXPIRED_RE.test(msg)) {
          if (/từ vựng|vocabulary/i.test(msg)) {
            if (activeVocabFile) {
              markSlotExpired("vocabulary", activeVocabFile, msg);
            } else if (activeCachedVocab) {
              discardCachedImage("vocabulary");
            } else if (activeSavedVocabId) {
              setSavedVocabImageId(null);
            }
          } else if (/đề bài|task/i.test(msg)) {
            if (activeCachedTask) discardCachedImage("task");
            else markSlotExpired("task", activeFile, msg);
          } else {
            markSlotExpired("task", activeFile, msg);
            if (activeVocabFile) markSlotExpired("vocabulary", activeVocabFile, msg);
          }
        }
        throw new Error(
          data?.error ||
            vtext("Không tạo được hướng dẫn IELTS lúc này. Vui lòng thử lại.", "Could not start IELTS guide generation. Please try again.")
        );
      }

      const jobId = data.jobId;
      const dedupComplete = data.status === "complete";
      const pollPhase = dedupComplete ? "checkResult" : "generateGuide";
      updateProgress(pollPhase, { dedupComplete });
      const deadline = Date.now() + POLL_TIMEOUT_MS;
      let pollDelay = POLL_INITIAL_MS;
      let transientFailures = 0;

      while (true) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error(
            vtext(
              "Quá thời gian chờ tạo hướng dẫn IELTS. Nhấn thử lại để kiểm tra hoặc tạo lại.",
              "Timed out waiting for the IELTS guide. Click retry to check or generate again."
            )
          );
        }

        await sleepAbortable(Math.min(pollDelay, remaining), controller.signal);
        if (seq !== requestSeq.current || controller.signal.aborted) return;

        let pollRes;
        try {
          pollRes = await fetch(`/api/ielts-writing?jobId=${encodeURIComponent(jobId)}`, {
            cache: "no-store",
            signal: controller.signal,
          });
        } catch (pollErr) {
          if (pollErr?.name === "AbortError" || seq !== requestSeq.current || controller.signal.aborted) return;
          transientFailures += 1;
          if (transientFailures >= MAX_POLL_TRANSIENT_ERRORS) {
            throw new Error(
              vtext(
                "Mất kết nối khi kiểm tra tiến độ tạo hướng dẫn. Nhấn thử lại để tiếp tục.",
                "Lost connection while checking guide progress. Click retry to resume."
              )
            );
          }
          updateProgress(pollPhase, { dedupComplete, reconnecting: true });
          pollDelay = Math.min(POLL_MAX_MS, Math.round(pollDelay * 1.5));
          continue;
        }

        const pollData = await pollRes.json().catch(() => null);
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        if (!pollRes.ok) {
          if (pollRes.status >= 500 && transientFailures + 1 < MAX_POLL_TRANSIENT_ERRORS) {
            transientFailures += 1;
            updateProgress(pollPhase, { dedupComplete, reconnecting: true });
            pollDelay = Math.min(POLL_MAX_MS, Math.round(pollDelay * 1.5));
            continue;
          }
          throw new Error(
            pollData?.error ||
              vtext("Không kiểm tra được tiến độ tạo hướng dẫn IELTS. Vui lòng thử lại.", "Could not check IELTS guide status. Please try again.")
          );
        }

        transientFailures = 0;
        if (pollData?.status === "complete" && pollData?.guide) {
          updateProgress("complete", { dedupComplete });
          setGuide(pollData.guide);
          return;
        }
        if (pollData?.status === "failed") {
          throw new Error(
            pollData?.error ||
              vtext("Không tạo được hướng dẫn IELTS lúc này. Vui lòng thử lại.", "Could not generate IELTS guide right now. Please try again.")
          );
        }
        if (pollData?.status !== "running") {
          throw new Error(
            vtext("Phản hồi trạng thái không hợp lệ. Vui lòng thử lại.", "Unexpected status response. Please try again.")
          );
        }
        updateProgress(pollPhase, { dedupComplete, reconnecting: false });
        pollDelay = Math.min(POLL_MAX_MS, Math.round(pollDelay * 1.25));
      }
    } catch (err) {
      if (err?.name === "AbortError" || seq !== requestSeq.current) return;
      setJobProgress((prev) => (prev ? { ...prev, reconnecting: false, failed: true } : null));
      setError(
        err?.message ||
          vtext("Không tạo được hướng dẫn IELTS lúc này. Vui lòng thử lại.", "Could not generate IELTS guide right now. Please try again.")
      );
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
      }
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const resetAll = () => {
    discardCachedImage("task");
    discardCachedImage("vocabulary");
    invalidateResult();
    currentTaskFileRef.current = null;
    invalidateSlotUpload("task");
    setFile(null);
  };

  const question = activeSection === "brief" && guide?.promptText ? ieltsQuestion(guide) : null;

  return (
    <section aria-label="IELTS Writing" className="space-y-4">
      <div className="rounded-2xl border border-emerald-800/60 bg-slate-900/70 p-4 sm:p-5">
        <p className="text-sm text-slate-200 leading-relaxed">
          {ptext("Tải lên 1 ảnh đề bài IELTS Writing (Task 1 hoặc Task 2) để nhận hướng dẫn viết phù hợp trình độ. Chỉ mang tính hướng dẫn học tập, không phải điểm chấm IELTS chính thức.")}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
            <div className="sm:col-span-2">
              <label htmlFor={inputId} className="block text-xs font-semibold uppercase tracking-wider text-emerald-300 mb-2">
                {ptext("Ảnh đề bài IELTS (JPEG, PNG, WebP · tối đa 5 MiB)")}
              </label>

              {previewUrl || (!file && restoredTask) ? (
                <div className="rounded-xl border border-emerald-600/60 bg-slate-950/60 p-3 space-y-3">
                  <img
                    src={previewUrl || restoredTask?.url}
                    alt={ptext("Xem trước ảnh đề bài IELTS")}
                    className="max-h-64 w-full object-contain rounded-lg bg-slate-950"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="truncate">{file?.name || vtext("Ảnh đề bài đã lưu", "Cached task image")}</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        className="min-h-11 rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                      >
                        {ptext("Đổi ảnh")}
                      </button>
                      <button
                        type="button"
                        onClick={resetAll}
                        className="min-h-11 rounded-lg border border-red-800/70 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-950/50"
                      >
                        {ptext("Xóa ảnh")}
                      </button>
                    </div>
                  </div>
                  {taskUploadState.status !== "idle" && (
                    <div
                      role={taskUploadState.status === "error" ? "alert" : "status"}
                      aria-live="polite"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-xs"
                    >
                      <span
                        className={
                          taskUploadState.status === "ready"
                            ? "text-emerald-300"
                            : taskUploadState.status === "error"
                              ? "text-rose-300"
                              : "text-amber-300"
                        }
                      >
                        {taskUploadState.status === "pending"
                          ? vtext("Đang tải ảnh đề bài lên...", "Uploading task image...")
                          : taskUploadState.status === "ready"
                            ? vtext("Ảnh đề bài đã tải tạm, sẵn sàng tạo hướng dẫn.", "Task image staged and ready.")
                            : taskUploadState.error || vtext("Tải ảnh đề bài thất bại.", "Task image upload failed.")}
                      </span>
                      {taskUploadState.status === "error" && file && (
                        <button
                          type="button"
                          onClick={() => void stageSlotUpload(file, "task")}
                          className="min-h-9 rounded-lg border border-amber-500/60 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                        >
                          {vtext("Tải lên lại", "Retry upload")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) handleSelectFile(dropped);
                  }}
                  className="w-full rounded-xl border-2 border-dashed border-emerald-600/50 hover:border-emerald-400 bg-slate-950/40 px-4 py-8 text-center transition-colors"
                >
                  <div className="text-3xl mb-2" aria-hidden="true">📝</div>
                  <div className="text-sm font-semibold text-slate-200">{ptext("Chọn hoặc kéo thả 1 ảnh đề IELTS")}</div>
                  <div className="mt-1 text-xs text-slate-400">{ptext("JPEG, PNG hoặc WebP · ≤ 5 MiB")}</div>
                </button>
              )}

              <input
                id={inputId}
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] || null;
                  handleSelectFile(chosen);
                  e.target.value = "";
                }}
              />

              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span id={vocabLabelId} className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    {vtext("Thêm ảnh từ vựng IELTS (không bắt buộc)", "Optional IELTS vocabulary")}
                  </span>
                  <div role="group" aria-labelledby={vocabLabelId} className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                    <button
                      type="button"
                      disabled={combiningVocab}
                      aria-pressed={!hasVocabulary}
                      onClick={() => {
                        invalidateResult();
                        setVocabError(null);
                        discardCachedImage("vocabulary");
                        setVocabChoice(false);
                        setVocabEnabled(false);
                        markPrefsEdited();
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        !hasVocabulary ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("No")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={hasVocabulary}
                      onClick={() => {
                        invalidateResult();
                        setVocabError(null);
                        setVocabChoice(true);
                        setVocabEnabled(true);
                        markPrefsEdited();
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        hasVocabulary ? "bg-emerald-600 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("Yes")}
                    </button>
                  </div>
                </div>

                {hasVocabulary && (
                  <div className="space-y-3 pt-1">
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {vtext(
                        "Chỉ dùng các từ vựng và cụm từ (collocations) phù hợp, tự nhiên với bài viết — không ép dùng toàn bộ.",
                        "Only use suitable, natural vocabulary and collocations for the essay — not all of them."
                      )}
                    </p>

                    <div>
                      <label htmlFor={vocabImageId} className="block text-xs font-medium text-slate-300 mb-1.5">
                        {vtext(
                          "Ảnh bảng/danh sách từ vựng (1–4 ảnh, tự ghép theo thứ tự · JPEG, PNG, WebP · mỗi ảnh ≤ 5 MiB, không bắt buộc)",
                          "Vocabulary images (1–4 images, merged in order · JPEG, PNG, WebP · max 5 MiB each, optional)"
                        )}
                      </label>
                      {vocabPreviewUrl || (!vocabFile && restoredVocab) ? (
                        <div className="rounded-xl border border-emerald-600/60 bg-slate-950/60 p-3 space-y-2.5">
                          <img
                            src={vocabPreviewUrl || restoredVocab?.url}
                            alt={vtext("Xem trước ảnh từ vựng IELTS", "IELTS vocabulary image preview")}
                            className="max-h-48 w-full object-contain rounded-lg bg-slate-950"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                            <span className="truncate">{vocabFile?.name || vtext("Ảnh từ vựng đã lưu cùng bài", "Cached lesson vocabulary image")}</span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => vocabFileRef.current?.click()}
                                className="min-h-11 rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                              >
                                {ptext("Đổi ảnh")}
                              </button>
                              <button
                                type="button"
                                onClick={handleRemoveVocabFile}
                                className="min-h-11 rounded-lg border border-red-800/70 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-950/50"
                              >
                                {ptext("Xóa ảnh")}
                              </button>
                            </div>
                          </div>
                          {vocabUploadState.status !== "idle" && (
                            <div
                              role={vocabUploadState.status === "error" ? "alert" : "status"}
                              aria-live="polite"
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-xs"
                            >
                              <span
                                className={
                                  vocabUploadState.status === "ready"
                                    ? "text-emerald-300"
                                    : vocabUploadState.status === "error"
                                      ? "text-rose-300"
                                      : "text-amber-300"
                                }
                              >
                                {vocabUploadState.status === "pending"
                                  ? vtext("Đang tải tạm ảnh từ vựng...", "Uploading vocabulary image...")
                                  : vocabUploadState.status === "ready"
                                    ? vtext(
                                        "Ảnh từ vựng đã tải tạm cho lượt này (chưa lưu vào tùy chọn; nhấn Save preferences để lưu).",
                                        "Vocabulary image staged for this run (not saved to preferences yet; click Save preferences to save)."
                                      )
                                    : vocabUploadState.error || vtext("Tải ảnh từ vựng thất bại.", "Vocabulary image upload failed.")}
                              </span>
                              {vocabUploadState.status === "error" && vocabFile && (
                                <button
                                  type="button"
                                  onClick={() => void stageSlotUpload(vocabFile, "vocabulary")}
                                  className="min-h-9 rounded-lg border border-amber-500/60 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                                >
                                  {vtext("Tải lên lại", "Retry upload")}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : savedVocabImageId && !removeSavedVocabImage && (!restoredTask || vocabChoice === true) ? (
                        <div className="rounded-xl border border-emerald-700/60 bg-slate-950/60 p-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
                            <span>
                              {vtext(
                                "Ảnh từ vựng đã lưu đang hoạt động (không hiển thị ảnh gốc).",
                                "Saved vocabulary image is active (original preview not returned)."
                              )}
                            </span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => vocabFileRef.current?.click()}
                                className="min-h-11 rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                              >
                                {ptext("Đổi ảnh")}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  invalidateResult();
                                  setVocabError(null);
                                  setRemoveSavedVocabImage(true);
                                  markPrefsEdited();
                                }}
                                className="min-h-11 rounded-lg border border-red-800/70 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-950/50"
                              >
                                {ptext("Xóa ảnh")}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={combiningVocab}
                          onClick={() => vocabFileRef.current?.click()}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            void handleSelectVocabFiles(e.dataTransfer.files);
                          }}
                          className="w-full rounded-xl border border-dashed border-emerald-600/50 hover:border-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed bg-slate-950/40 px-4 py-5 text-center transition-colors"
                        >
                          <div className="text-sm font-medium text-slate-200">
                            {combiningVocab
                              ? vtext("Đang ghép ảnh từ vựng...", "Combining vocabulary images...")
                              : vtext("Chọn hoặc kéo thả 1–4 ảnh từ vựng (tự ghép theo thứ tự)", "Choose or drag and drop 1–4 vocabulary images (merged in order)")}
                          </div>
                          <div className="mt-1 text-xs text-slate-400">{ptext("JPEG, PNG hoặc WebP · ≤ 5 MiB / ảnh")}</div>
                        </button>
                      )}
                      {removeSavedVocabImage && savedVocabImageId && !vocabPreviewUrl && (
                        <p className="mt-2 text-xs text-amber-300">
                          {vtext(
                            "Ảnh từ vựng đã lưu sẽ bị xóa khi nhấn Save preferences.",
                            "Saved vocabulary image will be removed when you click Save preferences."
                          )}
                        </p>
                      )}
                      <input
                        id={vocabImageId}
                        ref={vocabFileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        disabled={combiningVocab}
                        className="sr-only"
                        onChange={(e) => {
                          void handleSelectVocabFiles(e.target.files);
                          e.target.value = "";
                        }}
                      />
                      {vocabError && (
                        <p role="alert" className="mt-2 text-xs text-rose-300">
                          {vocabError}
                        </p>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor={vocabPromptId} className="text-xs font-medium text-slate-300">
                          {vtext("Hướng dẫn dùng ảnh từ vựng (không bắt buộc)", "Guidance for vocabulary image (optional)")}
                        </label>
                        <span className="text-xs text-slate-400">
                          {vocabPrompt.length}/{VOCAB_PROMPT_MAX_LEN}
                        </span>
                      </div>
                      <textarea
                        id={vocabPromptId}
                        rows={3}
                        maxLength={VOCAB_PROMPT_MAX_LEN}
                        value={vocabPrompt}
                        readOnly={!prefsLoaded}
                        onBlur={saveVocabPrompt}
                        onChange={(e) => {
                          invalidateResult();
                          const prompt = e.target.value.slice(0, VOCAB_PROMPT_MAX_LEN);
                          setVocabPrompt(prompt);
                          const write = promptWrite.current;
                          write.edited = true;
                          write.pending = prompt;
                          setPromptStatus("saving");
                          clearTimeout(write.timer);
                          write.timer = setTimeout(saveVocabPrompt, 450);
                        }}
                        placeholder={vtext(
                          "Ví dụ: ưu tiên collocation cho thân bài, bỏ qua từ không liên quan đề...",
                          "E.g., prioritize collocations for body paragraphs, skip off-topic words..."
                        )}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                      <p role="status" className="mt-1 text-xs text-slate-400">
                        {promptStatus === "saving" && vtext("Đang tự lưu…", "Saving…")}
                        {promptStatus === "saved" && vtext("Đã tự lưu hướng dẫn.", "Guidance saved.")}
                        {promptStatus === "failed" && vtext("Chưa lưu được hướng dẫn.", "Could not save guidance.")}
                      </p>
                      {promptStatus === "failed" && (
                        <button type="button" onClick={saveVocabPrompt} className="min-h-11 text-xs underline">
                          {vtext("Thử lưu lại", "Retry saving")}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div>
              <label htmlFor={bandId} className="block text-xs font-semibold uppercase tracking-wider text-emerald-300 mb-2">
                {ptext("Band IELTS hiện tại (không bắt buộc)")}
              </label>
              <select
                id={bandId}
                value={band}
                disabled={!prefsLoaded}
                onChange={(e) => handleBandChange(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">{ptext("Chưa rõ / Để trống")}</option>
                {BAND_OPTIONS.filter(Boolean).map((b) => (
                  <option key={b} value={b}>
                    Band {b}
                  </option>
                ))}
              </select>
              <p role="status" aria-live="polite" className="mt-1 text-xs text-slate-400">
                {bandStatus === "saving" && vtext("Đang tự lưu…", "Saving…")}
                {bandStatus === "saved" && vtext("Đã tự lưu band.", "Band saved.")}
                {bandStatus === "failed" && vtext("Chưa lưu được band.", "Could not save band.")}
              </p>
              {bandStatus === "failed" && (
                <button type="button" onClick={() => void save("band")} className="min-h-11 text-xs underline">
                  {vtext("Thử lưu lại", "Retry saving")}
                </button>
              )}
              <p className="mt-2 text-xs text-slate-400 leading-relaxed">
                {ptext("Giúp gợi ý mẫu câu và dàn ý vừa sức, dễ áp dụng.")}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span id={storyLabelId} className="text-xs font-semibold uppercase tracking-wider text-emerald-300">{ptext("Your story")}</span>
                <div role="group" aria-labelledby={storyLabelId} className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                  <button type="button" disabled={!prefsLoaded} aria-pressed={!storyEnabled} onClick={() => { if (storyEnabled) { setStoryEnabled(false); queueStory({ storyEnabled: false, story }); } }} className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${!storyEnabled ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"}`}>{ptext("No")}</button>
                  <button type="button" disabled={!prefsLoaded} aria-pressed={storyEnabled} onClick={() => { if (!storyEnabled) { setStoryEnabled(true); queueStory({ storyEnabled: true, story }); } }} className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${storyEnabled ? "bg-emerald-600 text-white" : "text-slate-300 hover:text-white"}`}>{ptext("Yes")}</button>
                </div>
              </div>
              {storyEnabled && <div>
                <div className="flex items-center justify-between mb-1"><label htmlFor={storyId} className="text-xs font-medium text-slate-300">{ptext("Your story")}</label><span className="text-xs text-slate-400">{story.length}/{STORY_MAX_LEN}</span></div>
              <textarea id={storyId} rows={4} maxLength={STORY_MAX_LEN} value={story} disabled={!prefsLoaded} onBlur={saveStory} onChange={(e) => { const next = e.target.value.slice(0, STORY_MAX_LEN); setStory(next); const write = storyWrite.current; write.edited = true; write.pending = { storyEnabled, story: next }; setStoryStatus("saving"); clearTimeout(write.timer); write.timer = setTimeout(saveStory, 450); }} placeholder={ptext("Background, experience, or personal context to personalize examples...")} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none" />
              </div>}
              <p role="status" aria-live="polite" className="text-xs text-slate-400">{storyStatus === "saving" && ptext("Saving…")}{storyStatus === "saved" && ptext("Saved.")}{storyStatus === "failed" && ptext("Could not save story.")}</p>
              {storyStatus === "failed" && <button type="button" onClick={() => void saveStory()} className="min-h-11 text-xs underline">{ptext("Retry saving")}</button>}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-4">
            <div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span id={formatLabelId} className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    {ptext("Custom format")}
                  </span>
                  <div role="group" aria-labelledby={formatLabelId} className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                    <button
                      type="button"
                      aria-pressed={!formatEnabled}
                      onClick={() => {
                        markPrefsEdited();
                        setFormatEnabled(false);
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        !formatEnabled ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("No")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={formatEnabled}
                      onClick={() => {
                        markPrefsEdited();
                        setFormatEnabled(true);
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        formatEnabled ? "bg-emerald-600 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("Yes")}
                    </button>
                  </div>
                </div>
                {formatEnabled && (
                  <div className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor={formatPresetId} className="text-xs font-medium text-slate-300">
                          {vtext("Format đã lưu", "Saved format")}
                        </label>
                        <span className="text-xs text-slate-400">
                          {formatPresets.length}/{MAX_FORMATS}
                        </span>
                      </div>
                      <select
                        id={formatPresetId}
                        value={selectedFormatId}
                        disabled={prefsSaving}
                        onChange={(e) => handleSelectFormatPreset(e.target.value)}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
                      >
                        {formatPresets.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.name}
                          </option>
                        ))}
                        <option value={NEW_FORMAT_ID}>
                          {vtext("+ Format mới", "+ New format")}
                        </option>
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor={formatNameId} className="text-xs font-medium text-slate-300">
                          {vtext("Tên format", "Format name")}
                        </label>
                        <span className="text-xs text-slate-400">
                          {formatName.length}/{FORMAT_NAME_MAX_LEN}
                        </span>
                      </div>
                      <input
                        id={formatNameId}
                        type="text"
                        maxLength={FORMAT_NAME_MAX_LEN}
                        value={formatName}
                        disabled={prefsSaving}
                        onChange={(e) => {
                          markPrefsEdited({ formatDraft: true });
                          setFormatName(e.target.value.slice(0, FORMAT_NAME_MAX_LEN));
                        }}
                        placeholder={vtext("Ví dụ: Task 2 trang trọng, Task 1 biểu đồ...", "e.g. Task 2 formal, Task 1 chart...")}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor={formatId} className="text-xs font-medium text-slate-300">
                          {ptext("Custom format")}
                        </label>
                        <span className="text-xs text-slate-400">
                          {format.length}/{FORMAT_MAX_LEN}
                        </span>
                      </div>
                      <textarea
                        id={formatId}
                        rows={4}
                        maxLength={FORMAT_MAX_LEN}
                        value={format}
                        disabled={prefsSaving}
                        onChange={(e) => {
                          markPrefsEdited({ formatDraft: true });
                          setFormat(e.target.value.slice(0, FORMAT_MAX_LEN));
                        }}
                        placeholder={ptext("Preferred structure, tone, or layout instructions...")}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
              <p className="text-xs text-slate-400">
                {ptext("Save applies across your devices.")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {prefsLoadError && (
                  <button
                    type="button"
                    disabled={prefsLoading}
                    onClick={loadPreferences}
                    className="min-h-9 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    {ptext("Retry load")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canSavePreferences}
                  onClick={handleSavePreferences}
                  className="min-h-9 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed px-3.5 py-1.5 text-xs font-semibold text-slate-100 transition-colors"
                >
                  {prefsSaving ? ptext("Saving...") : ptext("Save preferences")}
                </button>
              </div>
            </div>

            {(prefsLoading || prefsLoadError || prefsSaveError || prefsSaveStatus) && (
              <div className="text-xs" role="status">
                {prefsLoading && <p className="text-slate-400">{ptext("Loading saved preferences...")}</p>}
                {prefsLoadError && <p className="text-amber-300">{prefsLoadError}</p>}
                {prefsSaveError && <p className="text-rose-300">{prefsSaveError}</p>}
                {prefsSaveStatus && <p className="text-emerald-300">{prefsSaveStatus}</p>}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!canSubmit}
              aria-busy={loading}
              className="min-h-11 w-full sm:w-auto rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:cursor-not-allowed px-6 py-3 text-sm sm:text-base font-semibold text-white transition-colors"
            >
              {loading
                ? jobProgress?.phase === "uploadTask" || jobProgress?.phase === "uploadVocab"
                  ? vtext("Đang tải ảnh lên...", "Uploading images...")
                  : jobProgress?.phase === "submitJob"
                    ? vtext("Đang gửi yêu cầu...", "Starting job...")
                    : jobProgress?.phase === "checkResult"
                      ? vtext("Đang kiểm tra kết quả...", "Checking result...")
                      : ptext("Đang tạo hướng dẫn IELTS...")
                : ptext("Tạo hướng dẫn viết IELTS")}
            </button>
          </div>

          {jobProgress && (() => {
            const steps = buildProgressSteps(jobProgress);
            if (!steps.length) return null;
            const stepLabels = {
              uploadTask: vtext("Tải ảnh đề bài", "Upload task image"),
              uploadVocab: vtext("Tải ảnh từ vựng", "Upload vocabulary image"),
              submitJob: vtext("Gửi yêu cầu tạo hướng dẫn", "Start generation job"),
              generateGuide: vtext("Tạo hướng dẫn ở chế độ nền", "Generate guide in background"),
              checkResult: vtext("Kiểm tra kết quả có sẵn", "Check ready result"),
            };
            const stateLabels = {
              completed: vtext("Hoàn thành", "Completed"),
              running: jobProgress.reconnecting
                ? vtext("Đang kết nối lại...", "Reconnecting...")
                : vtext("Đang thực hiện", "Running"),
              waiting: vtext("Đang chờ", "Waiting"),
              failed: vtext("Thất bại", "Failed"),
            };
            const liveMessage = jobProgress.phase === "complete"
              ? vtext("Đã nhận xong hướng dẫn IELTS.", "IELTS guide ready.")
              : jobProgress.failed
                ? ""
                : jobProgress.reconnecting
                  ? vtext("Kết nối tạm gián đoạn, đang kiểm tra lại tiến độ...", "Temporary connection issue, reconnecting...")
                  : `${stepLabels[jobProgress.phase] || ""}: ${stateLabels.running}`;
            return (
              <div className="rounded-xl border border-slate-700/80 bg-slate-900/60 px-3.5 py-2.5 space-y-2">
                {liveMessage && (
                  <p role="status" aria-live="polite" aria-atomic="true" className="text-xs font-medium text-emerald-300">
                    {liveMessage}
                  </p>
                )}
                <ol className="space-y-1.5 text-xs">
                  {steps.map((step, index) => {
                    const isDone = step.state === "completed";
                    const isRunning = step.state === "running";
                    const isFailed = step.state === "failed";
                    return (
                      <li
                        key={step.key}
                        aria-current={isRunning ? "step" : undefined}
                        className="flex items-center justify-between gap-3"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                              isDone
                                ? "bg-emerald-600/30 text-emerald-300"
                                : isRunning
                                  ? "bg-amber-500/20 text-amber-300"
                                  : isFailed
                                    ? "bg-red-600/30 text-red-300"
                                    : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {isDone ? "✓" : isFailed ? "!" : index + 1}
                          </span>
                          <span className={isDone ? "text-slate-200" : isRunning ? "text-white font-medium" : isFailed ? "text-red-200" : "text-slate-400"}>
                            {stepLabels[step.key]}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 ${
                            isDone
                              ? "text-emerald-300"
                              : isRunning
                                ? jobProgress.reconnecting
                                  ? "text-amber-300"
                                  : "text-sky-300"
                                : isFailed
                                  ? "text-red-300"
                                  : "text-slate-500"
                          }`}
                        >
                          {stateLabels[step.state]}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })()}
        </form>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-700/70 bg-red-950/50 px-4 py-3 text-sm text-red-200 flex items-start justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label={ptext("Đóng thông báo lỗi")}
            className="shrink-0 rounded-lg px-2 py-1 text-xs text-red-300 hover:bg-red-900/50"
          >
            ✕
          </button>
        </div>
      )}

      {guide && (
        <div className="space-y-4">
          {(!guide.readable || guide.taskType === "uncertain") && (
            <div role="status" className="rounded-xl border border-amber-600/70 bg-amber-950/40 p-4 text-sm text-amber-100">
              <div className="font-semibold text-amber-300">{ptext("Ảnh chưa đủ rõ hoặc chưa chắc dạng bài")}</div>
              <p className="mt-1 leading-relaxed">
                {guide.clarityNote || ptext("Vui lòng chụp hoặc tải ảnh rõ nét, đủ đề bài và biểu đồ/câu hỏi để AI hướng dẫn chính xác hơn.")}
              </p>
            </div>
          )}

          <div className="rounded-2xl border border-slate-700 bg-slate-900/80 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {guide.taskType && (
                <span className="rounded-full border border-emerald-700 bg-emerald-950/70 px-3 py-1 text-xs font-semibold text-emerald-300">
                  {guide.taskType}
                </span>
              )}
              {guide.band !== null && guide.band !== undefined && (
                <span className="rounded-full border border-sky-700 bg-sky-950/70 px-3 py-1 text-xs font-semibold text-sky-200">
                  {ptext("Mục tiêu theo Band")} {guide.band}
                </span>
              )}
              <span className="text-xs text-slate-400">
                {ptext("Hướng dẫn luyện viết cá nhân hóa (không phải điểm IELTS chính thức)")}
              </span>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {[
                ["brief", "1. Question & Paraphrase"],
                ["outline", ptext("🧭 2. Dàn ý & Mẫu câu")],
                ["sample", ptext("📖 3. Bài mẫu song ngữ")],
                ["write", ptext("✍️ 4. Luyện viết & Góp ý")],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={activeSection === key}
                  onClick={() => setActiveSection(key)}
                  className={`min-h-11 whitespace-nowrap rounded-xl px-4 py-2.5 text-xs sm:text-sm font-semibold transition-colors ${
                    activeSection === key
                      ? "bg-emerald-600 text-white shadow-md"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {question && (
              <div className="space-y-3 min-w-0">
                <div className="rounded-2xl border border-slate-700 bg-slate-900 p-4" data-ielts-question>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-bold text-violet-300">{!guide.taskType || guide.taskType === "uncertain" ? ptext("Đề bài đọc được từ ảnh") : guide.taskType}</h3>
                      {guide.taskType === "Task 2" ? <p className="mt-1 text-xs text-slate-300">Thời gian: ~ 40 phút · Độ dài: ≥ 250 từ</p> : guide.taskType?.endsWith("Task 1") ? <p className="mt-1 text-xs text-slate-300">Thời gian: ~ 20 phút · Độ dài: ≥ 150 từ</p> : null}
                    </div>
                    <SpeakBtn text={question.text} lang="en-US" preferOxford={false} lockWhilePlaying aria-label={ptext("Đề bài đọc được từ ảnh")} className={SPEAK_BTN_CLASS} />
                  </div>
                  <p className="mt-3 whitespace-pre-line break-words text-sm leading-loose text-slate-100 sm:text-base">
                    {question.parts.map(({ text, color }, idx) => color ? <mark key={idx} className={`box-decoration-clone rounded px-0.5 py-0.5 font-semibold ${QUESTION_COLORS[color]}`}>{text}</mark> : text)}
                  </p>
                  {question.points.length > 0 && (
                    <section className="mt-4 rounded-xl border border-violet-400/40 bg-violet-500/10 px-3 py-2.5">
                      <h4 className="flex items-center gap-2 border-b border-violet-400/30 pb-2 text-sm font-bold text-violet-200"><svg aria-hidden="true" className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.5 10A9 9 0 1 1 14 3.5M16.5 12a5 5 0 1 1-4.5-5M12 12l8-8m-4 0h4v4"/></svg>Ý chính cần làm</h4>
                      <ul className="mt-2 space-y-1.5 text-sm leading-snug text-slate-100">
                        {question.points.map((point, idx) => {
                          const { label, color, text } = compactRequirement(point);
                          const [checkColor, labelColor] = REQUIREMENT_COLORS[color];
                          const prefix = label && <strong className={labelColor}>{label}{text ? ': ' : ''}</strong>;
                          return <li key={idx} className="flex items-start gap-2">
                            <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${checkColor}`}>✓</span>
                            <span className="min-w-0 break-words">{prefix}{text}</span>
                          </li>;
                        })}
                      </ul>
                    </section>
                  )}
                </div>
                {guide.promptTranslationVi ? (
                  <details className="group rounded-xl border border-emerald-800 bg-emerald-950/60 text-emerald-100">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-3 font-semibold [&::-webkit-details-marker]:hidden"><span className="flex items-center gap-2"><svg aria-hidden="true" className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4h13v11H3zM8 15v5h13V9h-5M6 7h7M9.5 5.5V7M7 9c1 2 2.5 3 5 4M12 7c-.5 3-2.5 5-5 6M12 18l3-6 3 6m-5-2h4"/></svg>Bản dịch tiếng Việt</span><span aria-hidden="true" className="group-open:rotate-180">⌄</span></summary>
                    <p className="border-t border-emerald-800/70 p-3 whitespace-pre-line break-words text-sm leading-relaxed">{guide.promptTranslationVi}</p>
                  </details>
                ) : (
                  <p className="mt-2 text-xs text-slate-400">Chưa có bản dịch. Chọn Tạo hướng dẫn viết IELTS để thử lại.</p>
                )}
                {guide.paraphrases?.length > 0 && (
                  <section>
                    <h4 className="mb-3 text-base font-bold text-slate-100">Paraphrase (Cụm diễn đạt lại)</h4>
                    <ol className="space-y-3">
                      {guide.paraphrases.map((item, idx) => (
                        <li key={`${item.source}-${idx}`} className="flex items-start gap-2 sm:gap-3 rounded-2xl border border-slate-700 bg-slate-900 p-3 text-sm sm:text-base">
                          <span className="shrink-0 rounded-lg bg-violet-500/25 px-2.5 py-1 font-bold text-violet-200">{idx + 1}</span>
                          <div className="min-w-0 flex-1 break-words space-y-2">
                            <p className="leading-loose text-slate-100">{item.source} → <span className="rounded-md bg-violet-500/25 px-1.5 py-0.5 font-semibold text-violet-200 box-decoration-clone">{item.en}</span></p>
                            <div className="flex flex-wrap items-center gap-2">
                              {item.ipa && <p className="text-sm text-slate-300">IPA (US): {item.ipa}</p>}
                              <SpeakBtn text={item.en} lang="en-US" preferOxford={false} lockWhilePlaying aria-label={`Đọc ${item.en}`} className={SPEAK_BTN_CLASS} />
                            </div>
                            <div className="flex items-start gap-2"><span className="shrink-0 rounded-md bg-slate-700 px-2 py-0.5 text-violet-200 font-medium">Meaning</span><span className="min-w-0 text-slate-200">{item.meaningVi}</span></div>
                            <div className="flex items-start gap-2 rounded-lg bg-slate-800 p-2"><span className="shrink-0 rounded-md bg-sky-900/70 px-2 py-0.5 font-medium text-sky-300">Ex</span><span className="min-w-0 text-slate-200">{item.exampleEn}</span></div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
              </div>
            )}

            {activeSection !== "brief" && guide.promptText && (
              <details className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
                <summary className="cursor-pointer font-semibold text-slate-300">{ptext("Xem nhanh lại đề bài")}</summary>
                <p className="mt-2 whitespace-pre-line text-sm text-slate-100 leading-relaxed">{guide.promptText}</p>
              </details>
            )}

            <IeltsWritingPractice guide={guide} activeSection={activeSection} clickableText={clickableText}>
              {activeSection === "outline" && guide.strategy?.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-emerald-300 mb-2">
                    {ptext("Giáo viên hướng dẫn: phân tích đề, lên ý & chọn bố cục")}
                  </h3>
                  <div className="space-y-3">
                    {guide.strategy.map((item, idx) => {
                      const strategyText = [item.step, item.goal, ...(item.tips || [])]
                        .map((part) => (typeof part === "string" ? part.trim() : ""))
                        .filter(Boolean)
                        .join("\n");
                      const stepTitle = typeof item.step === "string" ? item.step.trim() : "";
                      const speakLabel = stepTitle
                        ? `${ptext("Giáo viên hướng dẫn: phân tích đề, lên ý & chọn bố cục")}: ${stepTitle}`
                        : `${ptext("Giáo viên hướng dẫn: phân tích đề, lên ý & chọn bố cục")} ${idx + 1}`;
                      return (
                        <div key={idx} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                          {(item.step || strategyText) && (
                            <div className="flex items-start justify-between gap-2">
                              {item.step ? (
                                <div className="min-w-0 flex-1 break-words text-sm font-semibold text-white">
                                  {item.step}
                                </div>
                              ) : (
                                <div className="min-w-0 flex-1" />
                              )}
                              {strategyText && (
                                <SpeakBtn
                                  text={strategyText}
                                  lang={guideSpeechLang}
                                  preferOxford={false}
                                  lockWhilePlaying
                                  aria-label={speakLabel}
                                  className={SPEAK_BTN_CLASS}
                                />
                              )}
                            </div>
                          )}
                          {item.goal && <div className="mt-1 text-xs text-slate-300">{item.goal}</div>}
                          {item.tips?.length > 0 && (
                            <ul className="mt-2 list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-200">
                              {item.tips.map((tip, ti) => (
                                <li key={ti}>{tip}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeSection === "outline" && guide.sentenceStarters?.length > 0 && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-emerald-300">{ptext("Mẫu câu gợi ý vừa sức")}</h3>
                    {guide.sentenceStarters.some((st) => st.en) && (
                      <SpeakBtn
                        text={guide.sentenceStarters.map((st) => st.en).filter(Boolean).join("\n")}
                        lang="en-US"
                        preferOxford={false}
                        lockWhilePlaying
                        aria-label={ptext("Mẫu câu gợi ý vừa sức")}
                        className={SPEAK_BTN_CLASS}
                      />
                    )}
                  </div>
                  <div className="space-y-2.5">
                    {guide.sentenceStarters.map((st, idx) => (
                      <div key={idx} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {st.purpose && <div className="text-xs font-semibold text-sky-300">{st.purpose}</div>}
                            <div className="mt-1 text-sm font-medium text-white">{st.en}</div>
                            {st.note && <div className="mt-1 text-xs text-slate-400">{st.note}</div>}
                          </div>
                          {st.en && (
                            <SpeakBtn
                              text={st.en}
                              lang="en-US"
                              preferOxford={false}
                              lockWhilePlaying
                              aria-label={`${ptext("Mẫu câu gợi ý vừa sức")} ${idx + 1}${st.purpose ? `: ${st.purpose}` : ""}`}
                              className={SPEAK_BTN_CLASS}
                            />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </IeltsWritingPractice>
          </div>
        </div>
      )}
      {cropSession && (
        <ImageCrop
          file={cropSession.file}
          onCancel={handleCropCancel}
          onApply={handleCropApply}
        />
      )}
    </section>
  );
}
