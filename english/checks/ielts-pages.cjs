// Run: NODE_PATH=/app/node_modules node checks/ielts-pages.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const SOURCE_PATH = path.resolve(__dirname, "..", "src", "app", "IeltsWriting.js");
const START_MARKER = "const handleSelectFile = (nextFile) => {";
const END_MARKER = "setCombiningFiles(false);\n    }\n  };";

function extractHandlers() {
  const raw = fs.readFileSync(SOURCE_PATH, "utf8").replace(/\r\n/g, "\n");
  const start = raw.indexOf(START_MARKER);
  assert.notEqual(start, -1, `Missing start marker in ${SOURCE_PATH}`);
  const end = raw.indexOf(END_MARKER, start);
  assert.notEqual(end, -1, `Missing end marker in ${SOURCE_PATH}`);
  return raw.slice(start, end + END_MARKER.length);
}

async function main() {
  const handlerSource = extractHandlers();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body></body></html>");

    const results = await page.evaluate(async (source) => {
      const MAX_BYTES = 5 * 1024 * 1024;
      const vtext = (_vi, en) => en;
      const validateImageFile = () => null;

      const makeColorFile = async (name, color) => {
        const canvas = document.createElement("canvas");
        canvas.width = 40;
        canvas.height = 30;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        return new File([blob], name, { type: "image/png" });
      };

      const run = async (files) => {
        const state = { error: undefined, cropSession: null, combining: [] };
        const factory = new Function(
          "validateImageFile",
          "setError",
          "setCropSession",
          "setCombiningFiles",
          "vtext",
          "MAX_BYTES",
          `${source}\nreturn { handleSelectTaskFiles };`
        );
        const { handleSelectTaskFiles } = factory(
          validateImageFile,
          (err) => { state.error = err; },
          (session) => { state.cropSession = session; },
          (flag) => { state.combining.push(flag); },
          vtext,
          MAX_BYTES
        );
        await handleSelectTaskFiles(files);
        return state;
      };

      const sampleMerged = async (file) => {
        const url = URL.createObjectURL(file);
        try {
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error("Failed to decode merged image"));
            img.src = url;
          });
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const top = Array.from(ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 4), 1, 1).data);
          const bottom = Array.from(ctx.getImageData(Math.floor(canvas.width / 2), Math.floor((canvas.height * 3) / 4), 1, 1).data);
          return { width: img.naturalWidth, height: img.naturalHeight, top, bottom };
        } finally {
          URL.revokeObjectURL(url);
        }
      };

      const red = await makeColorFile("red.png", "#ff0000");
      const blue = await makeColorFile("blue.png", "#0000ff");

      const single = await run([red]);
      const merged = await run([red, blue]);
      const mergedImage = merged.cropSession?.file ? await sampleMerged(merged.cropSession.file) : null;
      const rejected = await run([red, blue, red, blue, red]);

      return {
        single: {
          error: single.error,
          kind: single.cropSession?.kind,
          sameFileRef: single.cropSession?.file === red,
          combining: single.combining,
        },
        merged: {
          error: merged.error,
          kind: merged.cropSession?.kind,
          name: merged.cropSession?.file?.name,
          type: merged.cropSession?.file?.type,
          combining: merged.combining,
          image: mergedImage,
        },
        rejected: {
          error: rejected.error,
          hasCropSession: rejected.cropSession !== null,
          combining: rejected.combining,
        },
      };
    }, handlerSource);

    // 1. Single image passes through unchanged
    assert.equal(results.single.error, null);
    assert.equal(results.single.kind, "task");
    assert.equal(results.single.sameFileRef, true);
    assert.deepEqual(results.single.combining, []);

    // 2. Two images merge vertically (red on top, blue on bottom)
    assert.equal(results.merged.error, null);
    assert.equal(results.merged.kind, "task");
    assert.equal(results.merged.name, "ielts-task-combined.jpg");
    assert.equal(results.merged.type, "image/jpeg");
    assert.deepEqual(results.merged.combining, [true, false]);
    assert.ok(results.merged.image, "Expected decoded merged image");
    assert.equal(results.merged.image.width, 40);
    assert.equal(results.merged.image.height, 60);
    const [tr, tg, tb] = results.merged.image.top;
    const [br, bg, bb] = results.merged.image.bottom;
    assert.ok(tr > 200 && tg < 60 && tb < 60, `Expected red top pixel, got rgba(${results.merged.image.top})`);
    assert.ok(br < 60 && bg < 60 && bb > 200, `Expected blue bottom pixel, got rgba(${results.merged.image.bottom})`);

    // 3. Five images rejected
    assert.equal(results.rejected.error, "Choose up to 4 images.");
    assert.equal(results.rejected.hasCropSession, false);
    assert.deepEqual(results.rejected.combining, []);

    console.log("PASS: ielts-pages task image selection regression check");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
