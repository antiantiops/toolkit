import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.resolve(here, '../src/lib/lookup/oxford.js');
const require = createRequire(pathToFileURL(sourcePath));
const parserPath = require.resolve('next/dist/compiled/node-html-parser/index.js');
const source = fs.readFileSync(sourcePath, 'utf8').replace(
  "import htmlParser from 'next/dist/compiled/node-html-parser/index.js';",
  `import htmlParser from ${JSON.stringify(pathToFileURL(parserPath).href)};`,
);
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const { parseOxfordHtml } = await import(moduleUrl);
const page = (definition = '<li class="sense"><span class="sensetop"><span class="def"> at the end of a period of time or a series of   events </span></span></li>') => `
  <div id="entryContent"><div class="entry">
    ${definition}
    <div class="example"><span class="def">wrong example</span></div>
    <div class="phonetics"><div class="phons_br"><span class="phon">/test/</span></div></div>
  </div></div>
  <div class="sense"><span class="def">wrong related entry</span></div>`;

const result = parseOxfordHtml(page(), 'https://www.oxfordlearnersdictionaries.com/entry');
assert.equal(result.definition, 'at the end of a period of time or a series of events');
assert.equal(parseOxfordHtml(page('<div class="sense"><span class="def"> main &amp;   entry </span></div>')).definition, 'main & entry');
assert.equal(result.uk, '/test/');
const withoutDefinition = parseOxfordHtml(page(''), 'https://www.oxfordlearnersdictionaries.com/entry');
assert.equal(Object.hasOwn(withoutDefinition, 'definition'), false);
assert.equal(withoutDefinition.uk, '/test/');
console.log('Oxford definition checks passed');
