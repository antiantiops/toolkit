"use strict";
const fs = require("fs"), assert = require("assert");
const { chromium } = require("playwright");
const src = fs.readFileSync("src/app/IeltsWriting.js", "utf8");
const start = src.indexOf("const handleSelectVocabFile =");
const end = src.indexOf("const handleRemoveVocabFile =");
assert.ok(start !== -1 && end > start, "vocab handlers not found");
const block = src.slice(start, end);
const inputTag = src.match(/<input\b[^>]*ref=\{vocabFileRef\}[^>]*>/s)?.[0] || "";
assert.ok(inputTag && /\bmultiple\b/.test(inputTag) && !/ref=\{fileRef\}/.test(inputTag), "bad vocab input");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const res = await page.evaluate(async (handlerCode) => {
      let err = null, crop = null, busy = [];
      const { handleSelectVocabFiles } = new Function(
        "combiningVocab", "setCombiningVocab", "setVocabError", "setCropSession", "validateImageFile", "vtext", "MAX_BYTES",
        `${handlerCode}\nreturn { handleSelectVocabFile, handleSelectVocabFiles };`
      )(false, (v) => busy.push(v), (v) => (err = v), (v) => (crop = v),
        (f) => (f && f.type.startsWith("image/") ? null : "invalid"), (_vi, en) => en, 5 * 1024 * 1024);
      const makeFile = async (color, name) => {
        const c = Object.assign(document.createElement("canvas"), { width: 40, height: 40 });
        const ctx = c.getContext("2d");
        ctx.fillStyle = color; ctx.fillRect(0, 0, 40, 40);
        return new File([await new Promise((r) => c.toBlob(r, "image/png"))], name, { type: "image/png" });
      };
      const sampleOrder = async (file, n) => {
        const bmp = await createImageBitmap(file);
        const c = Object.assign(document.createElement("canvas"), { width: bmp.width, height: bmp.height });
        const ctx = c.getContext("2d");
        ctx.drawImage(bmp, 0, 0);
        const vert = c.height >= c.width;
        return Array.from({ length: n }, (_, i) => {
          const x = vert ? c.width >> 1 : Math.floor(((i + 0.5) * c.width) / n);
          const y = vert ? Math.floor(((i + 0.5) * c.height) / n) : c.height >> 1;
          const [r, , b] = ctx.getImageData(x, y, 1, 1).data;
          return r > 180 && b < 80 ? "R" : b > 180 && r < 80 ? "B" : `?(${r},${b})`;
        });
      };
      const red = await makeFile("#ff0000", "r.png"), blue = await makeFile("#0000ff", "b.png");
      const run = async (files) => { crop = null; err = null; await handleSelectVocabFiles(files); return { crop, err }; };
      const s1 = await run([red]), s2 = await run([red, blue]);
      const s4 = await run([red, blue, red, blue]), s5 = await run([red, blue, red, blue, red]);
      return {
        single: { kind: s1.crop?.kind, same: s1.crop?.file === red, err: s1.err },
        two: { kind: s2.crop?.kind, err: s2.err, order: s2.crop?.file ? await sampleOrder(s2.crop.file, 2) : null },
        four: { kind: s4.crop?.kind, err: s4.err, order: s4.crop?.file ? await sampleOrder(s4.crop.file, 4) : null },
        five: { crop: s5.crop, err: s5.err },
      };
    }, block);
    assert.strictEqual(res.single.kind, "vocabulary");
    assert.strictEqual(res.single.same, true);
    assert.deepStrictEqual(res.two.order, ["R", "B"]);
    assert.deepStrictEqual(res.four.order, ["R", "B", "R", "B"]);
    assert.strictEqual(res.five.crop, null);
    assert.ok(res.five.err, "5 files must be rejected");
    console.log("PASS", JSON.stringify(res));
  } finally { await browser.close(); }
})();
