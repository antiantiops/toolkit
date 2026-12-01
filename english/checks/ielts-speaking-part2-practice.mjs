import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../src/app/IeltsSpeaking.js", import.meta.url), "utf8");

// Extract pure Part 2 practice helper definitions to verify timer transitions deterministically.
const startIdx = src.indexOf("const PART2_PREP_MS =");
const endIdx = src.indexOf("function guideKeyFor(");
assert.ok(startIdx !== -1 && endIdx > startIdx, "Expected Part 2 practice helpers block");

const helperCode = `${src.slice(startIdx, endIdx)}
globalThis.__part2 = {
  PART2_PREP_MS,
  PART2_SPEAK_MIN_SECONDS,
  PART2_SPEAK_MAX_MS,
  PART2_PREP_HINTS,
  INITIAL_PART2_PRACTICE,
  formatPart2Clock,
  getPart2PrepHintIndex,
  advancePart2PracticeState,
};`;

const ctx = {};
vm.runInNewContext(helperCode, ctx);
const {
  PART2_PREP_MS,
  PART2_SPEAK_MAX_MS,
  PART2_PREP_HINTS,
  formatPart2Clock,
  getPart2PrepHintIndex,
  advancePart2PracticeState,
} = ctx.__part2;

// 1. Clock formatting & prep hint boundaries (0-10s story, 10-50s keywords, 50-60s opening)
assert.equal(formatPart2Clock(0), "00:00");
assert.equal(formatPart2Clock(59), "00:59");
assert.equal(formatPart2Clock(60), "01:00");
assert.equal(formatPart2Clock(120), "02:00");
assert.equal(getPart2PrepHintIndex(0), 0);
assert.equal(getPart2PrepHintIndex(9), 0);
assert.equal(getPart2PrepHintIndex(10), 1);
assert.equal(getPart2PrepHintIndex(49), 1);
assert.equal(getPart2PrepHintIndex(50), 2);
assert.equal(getPart2PrepHintIndex(59), 2);

// 2. Absolute timestamp progression through prep -> speaking -> review
const t0 = 1_700_000_000_000;
let state = {
  phase: "prep",
  startedAtMs: t0,
  deadlineMs: t0 + PART2_PREP_MS,
  nowMs: t0,
  spokenSeconds: 0,
  announcement: PART2_PREP_HINTS[0].announcement,
};

// Within first 10s: announcement stays stable (not per-second)
const s5 = advancePart2PracticeState(state, t0 + 5_000);
assert.equal(s5.phase, "prep");
assert.equal(s5.announcement, PART2_PREP_HINTS[0].announcement);

// Same visual second tick returns identical state reference (no unnecessary rerenders)
assert.equal(advancePart2PracticeState(s5, t0 + 5_200), s5);

// At 10s -> keywords hint announcement
const s10 = advancePart2PracticeState(s5, t0 + 10_000);
assert.equal(s10.announcement, PART2_PREP_HINTS[1].announcement);

// At 50s -> opening hint announcement
const s50 = advancePart2PracticeState(s10, t0 + 50_000);
assert.equal(s50.announcement, PART2_PREP_HINTS[2].announcement);

// At 60s (or background tab jump past 60s) -> speaking phase
const speak0 = advancePart2PracticeState(s50, t0 + 60_500);
assert.equal(speak0.phase, "speaking");
assert.equal(speak0.startedAtMs, t0 + 60_500);
assert.equal(speak0.deadlineMs, t0 + 60_500 + PART2_SPEAK_MAX_MS);
assert.equal(speak0.spokenSeconds, 0);

// At 59s speaking: min 60s not yet reached, announcement unchanged
const speak59 = advancePart2PracticeState(speak0, speak0.startedAtMs + 59_000);
assert.equal(speak59.phase, "speaking");
assert.equal(speak59.spokenSeconds, 59);
assert.equal(speak59.announcement, speak0.announcement);

// At 60s speaking: min 60s reached announcement updates once
const speak60 = advancePart2PracticeState(speak59, speak0.startedAtMs + 60_000);
assert.equal(speak60.phase, "speaking");
assert.equal(speak60.spokenSeconds, 60);
assert.notEqual(speak60.announcement, speak0.announcement);

// At 120s speaking -> review phase
const review = advancePart2PracticeState(speak60, speak0.startedAtMs + 120_000);
assert.equal(review.phase, "review");
assert.equal(review.spokenSeconds, 120);
assert.equal(review.deadlineMs, null);

// 3. Static safety checks on IeltsSpeaking.js
assert.match(src, /readOnly=\{part2Practice\.phase !== "prep"\}/, "Notes must become readOnly after prep");
assert.match(src, /useEffect\(\(\) => \{\s*setPart2Practice\(INITIAL_PART2_PRACTICE\);\s*setPart2Notes\(""\);\s*\}, \[analysis\]\);/, "Notes must clear on analysis change");
assert.ok(!src.includes("localStorage") && !src.includes("sessionStorage"), "Must not persist ephemeral notes to browser storage");
const guideBodyMatches = [...src.matchAll(/body:\s*JSON\.stringify\(\{[\s\S]*?\}\)/g)];
assert.ok(
  guideBodyMatches.length > 0 && guideBodyMatches.every((m) => !m[0].includes("part2Notes")),
  "Ephemeral notes must not be passed in API payloads"
);

console.log("PART2 PRACTICE CHECK OK");
