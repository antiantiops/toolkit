// Pure shared validator/normalizer for IELTS Speaking analyze + guide flows.

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024 + 64 * 1024;
export const MAX_JSON_BYTES = 32 * 1024;
export const MAX_STORY_CHARS = 3000;
export const MAX_QUESTION_EN_CHARS = 800;
export const MAX_QUESTION_VI_CHARS = 800;
export const MAX_EXPLAINER_CHARS = 900;
export const MAX_TOPIC_CHARS = 500;
export const MAX_TOPIC_HEADING_CHARS = 140;
export const MAX_PART_TOPICS = 6;
export const MAX_CUE_BULLETS = 8;
export const MAX_PART_QUESTIONS = 12;
export const DEFAULT_BAND = 6.5;

export const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const PART_KEYS = Object.freeze(['part1', 'part2', 'part3']);

export const BAND_OPTIONS = Object.freeze([
  '3.5', '4.0', '4.5', '5.0', '5.5', '6.0', '6.5', '7.0', '7.5', '8.0', '8.5', '9.0',
]);

export function parseTargetBand(raw, fallback = DEFAULT_BAND) {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: fallback };
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { ok: false, value: null };
  }
  const s = typeof raw === 'number' ? (Number.isFinite(raw) ? raw.toFixed(1) : '') : raw.trim();
  if (!s) return { ok: true, value: fallback };
  if (!/^(?:3\.5|[4-8](?:\.[05])?|9(?:\.0)?)$/.test(s)) {
    return { ok: false, value: null };
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n < 3.5 || n > 9 || Math.round(n * 2) !== n * 2) {
    return { ok: false, value: null };
  }
  return { ok: true, value: n };
}

export function detectImageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 &&
    buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10
  ) {
    return 'image/png';
  }
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function cleanText(value, max = 500) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, max);
}

export function cleanStringList(arr, maxItems = 8, maxLen = 280) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => cleanText(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeQuestionItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const en = cleanText(raw.en, MAX_QUESTION_EN_CHARS);
  if (!en) return null;
  const vi = cleanText(raw.vi, MAX_QUESTION_VI_CHARS);
  return { en, vi };
}

function normalizeTopicGroup(raw, idx) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const questions = Array.isArray(raw.questions)
    ? raw.questions.map(normalizeQuestionItem).filter(Boolean).slice(0, MAX_PART_QUESTIONS)
    : [];
  if (questions.length === 0) return null;
  const headingEn = cleanText(raw.headingEn, MAX_TOPIC_HEADING_CHARS);
  const headingVi = cleanText(raw.headingVi, MAX_TOPIC_HEADING_CHARS);
  const rawId = cleanText(raw.id, 60).replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    id: rawId || `topic-${idx + 1}`,
    headingEn,
    headingVi,
    explainerVi: cleanText(raw.explainerVi, MAX_EXPLAINER_CHARS),
    questions,
  };
}

function normalizePart1Or3(raw, partKey = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { present: false, explainerVi: '', topics: [], questions: [] };
  }
  const partExplainer = cleanText(raw.explainerVi, MAX_EXPLAINER_CHARS);
  const usedIds = new Set();
  let topics = Array.isArray(raw.topics)
    ? raw.topics
        .map((t, idx) => normalizeTopicGroup(t, idx))
        .filter(Boolean)
        .slice(0, MAX_PART_TOPICS)
        .map((t, idx) => {
          let id = t.id;
          if (usedIds.has(id)) id = `${id}-${idx + 1}`;
          while (usedIds.has(id)) id = `topic-${idx + 1}-${usedIds.size + 1}`;
          usedIds.add(id);
          return { ...t, id };
        })
    : [];

  if (topics.length === 0) {
    const legacyQuestions = Array.isArray(raw.questions)
      ? raw.questions.map(normalizeQuestionItem).filter(Boolean).slice(0, MAX_PART_QUESTIONS)
      : [];
    if (legacyQuestions.length > 0) {
      const rawHeadingEn = cleanText(raw.headingEn, MAX_TOPIC_HEADING_CHARS);
      const rawHeadingVi = cleanText(raw.headingVi, MAX_TOPIC_HEADING_CHARS);
      const hasHeading = Boolean(rawHeadingEn || rawHeadingVi);
      topics = [
        {
          id: 'topic-1',
          headingEn: hasHeading ? rawHeadingEn : partKey === 'part3' ? 'Discussion questions' : 'General questions',
          headingVi: hasHeading ? rawHeadingVi : partKey === 'part3' ? 'Câu hỏi thảo luận' : 'Câu hỏi chung',
          explainerVi: partExplainer,
          questions: legacyQuestions,
        },
      ];
    }
  }

  const flatQuestions = topics.flatMap((t) => t.questions).slice(0, MAX_PART_QUESTIONS * MAX_PART_TOPICS);
  const present = Boolean(raw.present === true && topics.length > 0 && flatQuestions.length > 0);
  if (!present) {
    return { present: false, explainerVi: '', topics: [], questions: [] };
  }
  return {
    present: true,
    explainerVi: partExplainer || topics[0]?.explainerVi || '',
    topics: topics.map((t) => ({
      ...t,
      explainerVi: t.explainerVi || partExplainer,
    })),
    questions: flatQuestions,
  };
}

function normalizePart2(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { present: false, explainerVi: '', topicEn: '', topicVi: '', cueBullets: [] };
  }
  const topicEn = cleanText(raw.topicEn, MAX_TOPIC_CHARS);
  const topicVi = cleanText(raw.topicVi, MAX_TOPIC_CHARS);
  const cueBullets = Array.isArray(raw.cueBullets)
    ? raw.cueBullets.map(normalizeQuestionItem).filter(Boolean).slice(0, MAX_CUE_BULLETS)
    : [];
  const present = Boolean(raw.present === true && (topicEn || cueBullets.length > 0));
  if (!present) {
    return { present: false, explainerVi: '', topicEn: '', topicVi: '', cueBullets: [] };
  }
  return {
    present: true,
    explainerVi: cleanText(raw.explainerVi, MAX_EXPLAINER_CHARS),
    topicEn,
    topicVi,
    cueBullets,
  };
}

export function normalizeAnalyzeResult(raw, band) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid analysis object');
  }
  const part1 = normalizePart1Or3(raw.part1, 'part1');
  const part2 = normalizePart2(raw.part2);
  const part3 = normalizePart1Or3(raw.part3, 'part3');
  const hasAnyPart = part1.present || part2.present || part3.present;
  const readable = raw.readable !== false && hasAnyPart;
  const clarityNote = cleanText(raw.clarityNote, 500);
  return {
    readable,
    clarityNote,
    band,
    part1: readable ? part1 : { present: false, explainerVi: '', topics: [], questions: [] },
    part2: readable ? part2 : { present: false, explainerVi: '', topicEn: '', topicVi: '', cueBullets: [] },
    part3: readable ? part3 : { present: false, explainerVi: '', topics: [], questions: [] },
  };
}

export function validateActivePartPayload(partKey, partData) {
  if (!PART_KEYS.includes(partKey)) {
    return { ok: false, error: 'Part không hợp lệ (chỉ hỗ trợ part1, part2 hoặc part3)' };
  }
  if (!partData || typeof partData !== 'object' || Array.isArray(partData)) {
    return { ok: false, error: 'Thiếu dữ liệu đề bài của part đang chọn' };
  }
  if (partKey === 'part2') {
    const normalized = normalizePart2({ ...partData, present: true });
    if (!normalized.topicEn && normalized.cueBullets.length === 0) {
      return { ok: false, error: 'Part 2 chưa có nội dung đề bài hợp lệ để tạo hướng dẫn' };
    }
    return { ok: true, part: normalized };
  }
  const normalized = normalizePart1Or3({ ...partData, present: true }, partKey);
  if (normalized.questions.length === 0) {
    return { ok: false, error: 'Part đang chọn chưa có câu hỏi nào để tạo hướng dẫn' };
  }
  const headingEn =
    cleanText(partData.headingEn, MAX_TOPIC_HEADING_CHARS) ||
    (normalized.topics.length === 1 ? normalized.topics[0].headingEn : '');
  const headingVi =
    cleanText(partData.headingVi, MAX_TOPIC_HEADING_CHARS) ||
    (normalized.topics.length === 1 ? normalized.topics[0].headingVi : '');
  return { ok: true, part: { ...normalized, headingEn, headingVi } };
}

function normalizeMindsetBranch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawLabel = cleanText(raw.label, 160);
  const label = rawLabel.replace(/^\s*\d+\s*[.):\-–—]\s*/, '').trim() || rawLabel;
  const keyIdea = cleanText(raw.keyIdea, 280);
  const detail = cleanText(raw.detail ?? raw.example, 360);
  const phrases = cleanStringList(raw.phrases ?? raw.connectors, 6, 120);
  if (!label || (!keyIdea && !detail && phrases.length === 0)) return null;
  return {
    label,
    keyIdea,
    detail,
    phrases,
  };
}

function normalizeMindsetMap(raw, partKey) {
  if (partKey !== 'part2') return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const centralTopic = cleanText(raw.centralTopic, 220);
  const branches = Array.isArray(raw.branches)
    ? raw.branches.map(normalizeMindsetBranch).filter(Boolean).slice(0, 4)
    : [];
  if (!centralTopic || branches.length === 0) return null;
  return {
    centralTopic,
    branches,
  };
}

export function normalizeGuideResult(raw, { partKey, band, hasStory }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid guide object');
  }
  const overviewVi = cleanText(raw.overviewVi, 900);
  const structure = Array.isArray(raw.structure)
    ? raw.structure
        .map((step) =>
          step && typeof step === 'object' && !Array.isArray(step)
            ? {
                step: cleanText(step.step, 140),
                detailVi: cleanText(step.detailVi, 360),
              }
            : null
        )
        .filter((step) => step && (step.step || step.detailVi))
        .slice(0, 6)
    : [];
  const ideasVi = cleanStringList(raw.ideasVi, 8, 320);
  const usefulPhrases = Array.isArray(raw.usefulPhrases)
    ? raw.usefulPhrases
        .map((p) =>
          p && typeof p === 'object' && !Array.isArray(p)
            ? {
                en: cleanText(p.en, 240),
                vi: cleanText(p.vi, 240),
                noteVi: cleanText(p.noteVi, 240),
              }
            : null
        )
        .filter((p) => p && p.en)
        .slice(0, 10)
    : [];
  const examples = Array.isArray(raw.examples)
    ? raw.examples
        .map((ex) =>
          ex && typeof ex === 'object' && !Array.isArray(ex)
            ? {
                promptEn: cleanText(ex.promptEn, 320),
                answerEn: cleanText(ex.answerEn, 2400),
                noteVi: cleanText(ex.noteVi, 420),
                groundedInStory: Boolean(hasStory && ex.groundedInStory !== false),
              }
            : null
        )
        .filter((ex) => ex && ex.answerEn)
        .slice(0, 6)
    : [];

  if (!overviewVi && structure.length === 0 && examples.length === 0) {
    throw new Error('Empty guide output');
  }

  const mindsetMap = normalizeMindsetMap(raw.mindsetMap, partKey);
  return {
    part: partKey,
    band,
    groundedInStory: Boolean(hasStory),
    bandDisclaimerVi: 'Chỉ là mức mục tiêu tham khảo để định hướng luyện tập, không phải điểm IELTS chính thức.',
    overviewVi,
    structure,
    ideasVi,
    usefulPhrases,
    examples,
    ...(mindsetMap ? { mindsetMap } : {}),
  };
}
