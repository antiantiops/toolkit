"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useLanguage } from "./LanguageContext";
import { translatePage } from "../lib/lookup/page-ui.mjs";
import IeltsWritingPractice from "./IeltsWritingPractice";
import SpeakBtn from "./SpeakBtn";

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
const POLL_TIMEOUT_MS = 6 * 60 * 1000;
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

export default function IeltsWriting({ onGuideChange }) {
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

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [vocabEnabled, setVocabEnabled] = useState(false);
  const [vocabFile, setVocabFile] = useState(null);
  const [vocabPreviewUrl, setVocabPreviewUrl] = useState(null);
  const [savedVocabImageId, setSavedVocabImageId] = useState(null);
  const [removeSavedVocabImage, setRemoveSavedVocabImage] = useState(false);
  const [vocabPrompt, setVocabPrompt] = useState("");
  const [vocabError, setVocabError] = useState(null);
  const [band, setBand] = useState("");
  const [storyEnabled, setStoryEnabled] = useState(false);
  const [story, setStory] = useState("");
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
      if (!prefsDirtyRef.current) {
        const matched = loadedFormat ? loadedPresets.find((item) => item.text === loadedFormat) : null;
        const loadedBand =
          typeof data.band === "string" && BAND_OPTIONS.includes(data.band) ? data.band : "";
        setBand(loadedBand);
        setVocabEnabled(Boolean(data.vocabEnabled));
        setVocabPrompt(typeof data.vocabPrompt === "string" ? data.vocabPrompt.slice(0, VOCAB_PROMPT_MAX_LEN) : "");
        setRemoveSavedVocabImage(false);
        setStoryEnabled(Boolean(data.storyEnabled));
        setStory(typeof data.story === "string" ? data.story.slice(0, STORY_MAX_LEN) : "");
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

  useEffect(() => {
    loadPreferences();
    return () => {
      prefsSeqRef.current += 1;
      prefsAbortRef.current?.abort();
      prefsAbortRef.current = null;
      prefsSaveSeqRef.current += 1;
      prefsSaveAbortRef.current?.abort();
      prefsSaveAbortRef.current = null;
    };
  }, []);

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

  const ensureUploadedImage = async (targetFile, kind, cacheRef, signal) => {
    const reused = getCachedUploadId(cacheRef, targetFile, kind);
    if (reused) return reused;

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
    cacheRef.current = { file: targetFile, kind, imageId: data.imageId, uploadedAt: Date.now() };
    return data.imageId;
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
    if (!prefsLoaded || prefsLoading || prefsSaving) return;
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
      storyEnabled: Boolean(storyEnabled),
      story: story.slice(0, STORY_MAX_LEN),
      formatEnabled: Boolean(formatEnabled),
      format: nextSavedFormat.slice(0, FORMAT_MAX_LEN),
      formats: nextFormats,
      band: BAND_OPTIONS.includes(band) ? band : "",
      vocabEnabled: Boolean(vocabEnabled),
      vocabPrompt: vocabPrompt.slice(0, VOCAB_PROMPT_MAX_LEN),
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
          vocabUploadRef.current = null;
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
          setVocabFile(null);
          vocabUploadRef.current = null;
        }
        setRemoveSavedVocabImage(false);
        if (data && typeof data === "object") {
          const persistedBand =
            typeof data.band === "string" && BAND_OPTIONS.includes(data.band) ? data.band : payload.band;
          setBand(persistedBand);
          setVocabEnabled(Boolean(data.vocabEnabled));
          setVocabPrompt(
            typeof data.vocabPrompt === "string" ? data.vocabPrompt.slice(0, VOCAB_PROMPT_MAX_LEN) : payload.vocabPrompt
          );
          setStoryEnabled(Boolean(data.storyEnabled));
          setStory(typeof data.story === "string" ? data.story.slice(0, STORY_MAX_LEN) : payload.story);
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
        if (seq !== requestSeq.current || controller.signal.aborted || !data?.guide) return;
        setGuide(data.guide);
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
    invalidateResult();
    taskUploadRef.current = null;
    if (!nextFile) {
      setFile(null);
      return;
    }
    if (nextFile.type && !ALLOWED_TYPES.has(nextFile.type.toLowerCase())) {
      setFile(null);
      setError("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.");
      return;
    }
    if (nextFile.size <= 0 || nextFile.size > MAX_BYTES) {
      setFile(null);
      setError("Ảnh phải có dung lượng tối đa 5 MiB.");
      return;
    }
    setFile(nextFile);
  };

  const handleSelectVocabFile = (nextFile) => {
    invalidateResult();
    setVocabError(null);
    vocabUploadRef.current = null;
    if (!nextFile) {
      setVocabFile(null);
      return;
    }
    if (nextFile.type && !ALLOWED_TYPES.has(nextFile.type.toLowerCase())) {
      setVocabFile(null);
      setVocabError(vtext("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.", "Only JPEG, PNG, or WebP images are supported."));
      return;
    }
    if (nextFile.size <= 0 || nextFile.size > MAX_BYTES) {
      setVocabFile(null);
      setVocabError(vtext("Ảnh phải có dung lượng tối đa 5 MiB.", "Image must be at most 5 MiB."));
      return;
    }
    setVocabFile(nextFile);
    setRemoveSavedVocabImage(false);
    markPrefsEdited();
  };

  const handleBandChange = (nextBand) => {
    invalidateResult();
    setBand(nextBand);
    markPrefsEdited();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file || loading) return;

    const seq = ++requestSeq.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const activeFile = file;
    const activeVocabFile = vocabEnabled ? vocabFile : null;
    const activeSavedVocabId = vocabEnabled && !activeVocabFile && !removeSavedVocabImage ? savedVocabImageId : null;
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
      const taskImageId = await ensureUploadedImage(activeFile, "task", taskUploadRef, controller.signal);
      if (seq !== requestSeq.current || controller.signal.aborted) return;

      let resolvedVocabImageId = activeSavedVocabId;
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
      if (vocabEnabled) {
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
              vocabUploadRef.current = null;
            } else if (activeSavedVocabId) {
              setSavedVocabImageId(null);
            }
          } else if (/đề bài|task/i.test(msg)) {
            taskUploadRef.current = null;
          } else {
            taskUploadRef.current = null;
            vocabUploadRef.current = null;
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
    invalidateResult();
    taskUploadRef.current = null;
    setFile(null);
  };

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

              {previewUrl ? (
                <div className="rounded-xl border border-emerald-600/60 bg-slate-950/60 p-3 space-y-3">
                  <img
                    src={previewUrl}
                    alt={ptext("Xem trước ảnh đề bài IELTS")}
                    className="max-h-64 w-full object-contain rounded-lg bg-slate-950"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="truncate">{file?.name}</span>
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
                      aria-pressed={!vocabEnabled}
                      onClick={() => {
                        invalidateResult();
                        setVocabError(null);
                        setVocabEnabled(false);
                        markPrefsEdited();
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        !vocabEnabled ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("No")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={vocabEnabled}
                      onClick={() => {
                        invalidateResult();
                        setVocabError(null);
                        setVocabEnabled(true);
                        markPrefsEdited();
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        vocabEnabled ? "bg-emerald-600 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("Yes")}
                    </button>
                  </div>
                </div>

                {vocabEnabled && (
                  <div className="space-y-3 pt-1">
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {vtext(
                        "Chỉ dùng các từ vựng và cụm từ (collocations) phù hợp, tự nhiên với bài viết — không ép dùng toàn bộ.",
                        "Only use suitable, natural vocabulary and collocations for the essay — not all of them."
                      )}
                    </p>

                    <div>
                      <label htmlFor={vocabImageId} className="block text-xs font-medium text-slate-300 mb-1.5">
                        {vtext("Ảnh bảng/danh sách từ vựng (JPEG, PNG, WebP · tối đa 5 MiB, không bắt buộc)", "Vocabulary image (JPEG, PNG, WebP · max 5 MiB, optional)")}
                      </label>
                      {vocabPreviewUrl ? (
                        <div className="rounded-xl border border-emerald-600/60 bg-slate-950/60 p-3 space-y-2.5">
                          <img
                            src={vocabPreviewUrl}
                            alt={vtext("Xem trước ảnh từ vựng IELTS", "IELTS vocabulary image preview")}
                            className="max-h-48 w-full object-contain rounded-lg bg-slate-950"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                            <span className="truncate">{vocabFile?.name}</span>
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
                                onClick={() => handleSelectVocabFile(null)}
                                className="min-h-11 rounded-lg border border-red-800/70 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-950/50"
                              >
                                {ptext("Xóa ảnh")}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : savedVocabImageId && !removeSavedVocabImage ? (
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
                          onClick={() => vocabFileRef.current?.click()}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            const dropped = e.dataTransfer.files?.[0];
                            if (dropped) handleSelectVocabFile(dropped);
                          }}
                          className="w-full rounded-xl border border-dashed border-emerald-600/50 hover:border-emerald-400 bg-slate-950/40 px-4 py-5 text-center transition-colors"
                        >
                          <div className="text-sm font-medium text-slate-200">
                            {vtext("Chọn hoặc kéo thả 1 ảnh từ vựng", "Choose or drag and drop 1 vocabulary image")}
                          </div>
                          <div className="mt-1 text-xs text-slate-400">{ptext("JPEG, PNG hoặc WebP · ≤ 5 MiB")}</div>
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
                        className="sr-only"
                        onChange={(e) => {
                          const chosen = e.target.files?.[0] || null;
                          handleSelectVocabFile(chosen);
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
                        onChange={(e) => {
                          invalidateResult();
                          setVocabPrompt(e.target.value.slice(0, VOCAB_PROMPT_MAX_LEN));
                          markPrefsEdited();
                        }}
                        placeholder={vtext(
                          "Ví dụ: ưu tiên collocation cho thân bài, bỏ qua từ không liên quan đề...",
                          "E.g., prioritize collocations for body paragraphs, skip off-topic words..."
                        )}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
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
              <p className="mt-2 text-xs text-slate-400 leading-relaxed">
                {ptext("Giúp gợi ý mẫu câu và dàn ý vừa sức, dễ áp dụng.")}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span id={storyLabelId} className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    {ptext("Your story")}
                  </span>
                  <div role="group" aria-labelledby={storyLabelId} className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                    <button
                      type="button"
                      aria-pressed={!storyEnabled}
                      onClick={() => {
                        markPrefsEdited();
                        setStoryEnabled(false);
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        !storyEnabled ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("No")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={storyEnabled}
                      onClick={() => {
                        markPrefsEdited();
                        setStoryEnabled(true);
                      }}
                      className={`min-h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                        storyEnabled ? "bg-emerald-600 text-white" : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ptext("Yes")}
                    </button>
                  </div>
                </div>
                {storyEnabled && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor={storyId} className="text-xs font-medium text-slate-300">
                        {ptext("Your story")}
                      </label>
                      <span className="text-xs text-slate-400">
                        {story.length}/{STORY_MAX_LEN}
                      </span>
                    </div>
                    <textarea
                      id={storyId}
                      rows={4}
                      maxLength={STORY_MAX_LEN}
                      value={story}
                      onChange={(e) => {
                        markPrefsEdited();
                        setStory(e.target.value.slice(0, STORY_MAX_LEN));
                      }}
                      placeholder={ptext("Background, experience, or personal context to personalize examples...")}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>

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
                  disabled={!prefsLoaded || prefsLoading || prefsSaving}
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
              disabled={!file || loading}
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
                ["brief", ptext("📋 1. Đề bài & Yêu cầu")],
                ["outline", ptext("🧭 2. Dàn ý & Mẫu câu")],
                ["write", ptext("✍️ 3. Luyện viết & Góp ý")],
                ["sample", ptext("📖 4. Bài mẫu song ngữ")],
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

            {activeSection === "brief" && guide.promptText && (
              <div className="rounded-xl border border-slate-700/80 bg-slate-950/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {ptext("Đề bài đọc được từ ảnh")}
                  </h3>
                  <SpeakBtn
                    text={guide.promptText}
                    lang="en-US"
                    preferOxford={false}
                    lockWhilePlaying
                    aria-label={ptext("Đề bài đọc được từ ảnh")}
                    className={SPEAK_BTN_CLASS}
                  />
                </div>
                <p className="whitespace-pre-line text-sm text-slate-100 leading-relaxed">{guide.promptText}</p>
              </div>
            )}

            {activeSection !== "brief" && guide.promptText && (
              <details className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
                <summary className="cursor-pointer font-semibold text-slate-300">{ptext("Xem nhanh lại đề bài")}</summary>
                <p className="mt-2 whitespace-pre-line text-sm text-slate-100 leading-relaxed">{guide.promptText}</p>
              </details>
            )}

            <IeltsWritingPractice guide={guide} activeSection={activeSection}>
              {activeSection === "brief" && guide.requirements?.length > 0 && (() => {
                const selfQuestion =
                  guide.taskType === "General Training Task 1"
                    ? "Viết cho ai, để làm gì và phải trả lời những ý nào?"
                    : guide.taskType === "Academic Task 1"
                      ? "Đặc điểm chính nào nên đưa vào overview, và có thể nhóm dữ liệu thế nào?"
                      : guide.taskType === "Task 2"
                        ? "Đề hỏi mấy việc và có yêu cầu nêu lập trường không?"
                        : "Đề bài đặt ra mục tiêu gì, có những ý bắt buộc nào và cần văn phong ra sao?";
                return (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-emerald-300">{ptext("Yêu cầu cần đáp ứng")}</h3>
                      <SpeakBtn
                        text={guide.requirements.join("\n")}
                        lang={guideSpeechLang}
                        preferOxford={false}
                        lockWhilePlaying
                        aria-label={ptext("Yêu cầu cần đáp ứng")}
                        className={SPEAK_BTN_CLASS}
                      />
                    </div>
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-3 py-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                        {ptext("Tự đọc đề và trả lời nhanh")}
                      </p>
                      <p className="mt-1 text-sm font-medium text-slate-100 leading-relaxed">
                        {ptext(selfQuestion)}
                      </p>
                    </div>
                    <details className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
                      <summary className="cursor-pointer font-semibold text-slate-200 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70">
                        {ptext("Xem giải thích và điểm cần chú ý")}
                      </summary>
                      <p className="mt-2.5 rounded-lg border border-amber-500/25 bg-amber-950/20 px-2.5 py-2 text-xs text-amber-200 leading-relaxed">
                        {ptext("Chú ý: Đối chiếu từng yêu cầu bên dưới với một dòng cụ thể trong đề bài gốc trước khi lập dàn ý.")}
                      </p>
                      <ol className="mt-2.5 space-y-2 list-none p-0 m-0">
                        {guide.requirements.map((req, idx) => (
                          <li
                            key={idx}
                            className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-slate-200"
                          >
                            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-xs font-semibold text-emerald-300">
                              {idx + 1}
                              <span className="sr-only">. </span>
                            </span>
                            <span className="min-w-0 break-words leading-relaxed">{req}</span>
                          </li>
                        ))}
                      </ol>
                    </details>
                  </div>
                );
              })()}

              {activeSection === "outline" && guide.strategy?.length > 0 && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-emerald-300">
                      {ptext("Giáo viên hướng dẫn: phân tích đề, lên ý & chọn bố cục")}
                    </h3>
                    <SpeakBtn
                      text={guide.strategy
                        .map((item) => [item.step, item.goal, ...(item.tips || [])].filter(Boolean).join("\n"))
                        .filter(Boolean)
                        .join("\n\n")}
                      lang={guideSpeechLang}
                      preferOxford={false}
                      lockWhilePlaying
                      aria-label={ptext("Giáo viên hướng dẫn: phân tích đề, lên ý & chọn bố cục")}
                      className={SPEAK_BTN_CLASS}
                    />
                  </div>
                  <div className="space-y-3">
                    {guide.strategy.map((item, idx) => (
                      <div key={idx} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                        {item.step && <div className="text-sm font-semibold text-white">{item.step}</div>}
                        {item.goal && <div className="mt-1 text-xs text-slate-300">{item.goal}</div>}
                        {item.tips?.length > 0 && (
                          <ul className="mt-2 list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-200">
                            {item.tips.map((tip, ti) => (
                              <li key={ti}>{tip}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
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

              {activeSection === "brief" && guide.checklist?.length > 0 && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-emerald-300">{ptext("Checklist tự kiểm tra")}</h3>
                    <SpeakBtn
                      text={guide.checklist.join("\n")}
                      lang={guideSpeechLang}
                      preferOxford={false}
                      lockWhilePlaying
                      aria-label={ptext("Checklist tự kiểm tra")}
                      className={SPEAK_BTN_CLASS}
                    />
                  </div>
                  <ul className="space-y-1.5 text-sm text-slate-200">
                    {guide.checklist.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span aria-hidden="true" className="text-emerald-400">✓</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </IeltsWritingPractice>
          </div>
        </div>
      )}
    </section>
  );
}
