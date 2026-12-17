import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const port = process.env.IELTS_TEST_PORT;
const secret = process.env.IELTS_TEST_SECRET;
const cacheDir = process.env.IELTS_TEST_CACHE_DIR;
assert.match(port ?? '', /^\d{1,5}$/);
assert(Number(port) > 0 && Number(port) <= 65535, 'invalid port');
assert(secret, 'IELTS_TEST_SECRET required');
assert(cacheDir && path.isAbsolute(cacheDir), 'IELTS_TEST_CACHE_DIR must be absolute');
assert.equal(path.dirname(cacheDir), os.tmpdir(), 'cache must be direct child of os.tmpdir()');
assert.match(path.basename(cacheDir), /^ielts-story-qa\.[A-Za-z0-9_-]+$/, 'cache must be named ielts-story-qa.*');
const base = `http://127.0.0.1:${port}/api/ielts-writing-preferences`;
const origin = 'https://english.nimtechnology.com';
const ids = [randomUUID(), randomUUID()];
const headers = (id) => ({
  'x-english-gateway': secret,
  'x-userinfo': Buffer.from(JSON.stringify({ sub: id, email: `${id}@test.invalid`, email_verified: true })).toString('base64'),
  origin,
  'content-type': 'application/json',
});
const request = (method, data, id = ids[0], extra = {}) => fetch(base, {
  method, headers: { ...headers(id), ...extra },
  ...(data === undefined ? {} : { body: JSON.stringify(data) }),
});
const body = async (response) => response.json();
const ownerFile = (id) => `account_${createHash('sha256').update(id).digest('hex')}`;
const prefsDir = path.join(cacheDir, 'ielts-writing-preferences');

try {
  assert.equal((await request('GET', undefined, ids[0], { 'x-english-gateway': '' })).status, 401, 'anonymous request');
  assert.equal((await request('PATCH', {}, ids[0], { origin: 'https://wrong.invalid' })).status, 403, 'wrong origin');

  for (const invalid of [
    { storyPreference: { storyEnabled: true } },
    { storyPreference: { storyEnabled: true, story: 'x'.repeat(3001) } },
  ]) assert.equal((await request('PATCH', invalid)).status, 400, 'invalid Story payload');

  const legacy = { storyEnabled: false, story: '', formatEnabled: true, format: 'legacy-format', formats: [], band: '7', vocabEnabled: true, vocabPrompt: 'old prompt' };
  let response = await request('PUT', legacy);
  assert.equal(response.status, 200, `legacy PUT: ${response.status}`);
  response = await request('GET');
  assert.equal(response.status, 200);
  assert.equal((await body(response)).vocabPrompt, 'old prompt');

  response = await request('PATCH', { storyPreference: { storyEnabled: true, story: '' } }, ids[1]);
  assert.equal(response.status, 200, `new-account Story PATCH: ${response.status}`);
  assert.deepEqual((await body(response)).storyPreference, { storyEnabled: true, story: '' });
  const storyText = 'My saved IELTS story';
  response = await request('PATCH', { storyPreference: { storyEnabled: true, story: storyText } }, ids[1]);
  assert.equal(response.status, 200);
  const storyFile = path.join(prefsDir, `${ownerFile(ids[1])}.json.story`);
  const saved = JSON.parse(await readFile(storyFile, 'utf8'));
  assert.equal(saved.story, storyText);
  assert.equal(typeof saved.storySavedAt, 'number');
  const savedAt = saved.storySavedAt;

  response = await request('PATCH', { storyPreference: { storyEnabled: false, story: storyText } }, ids[1]);
  assert.equal(response.status, 200);
  const disabled = JSON.parse(await readFile(storyFile, 'utf8'));
  assert.equal(disabled.story, storyText);
  assert.equal(disabled.storySavedAt, savedAt, 'disable must preserve exact saved timestamp');

  response = await request('PUT', { vocabPrompt: 'updated legacy prompt', formatEnabled: true, format: 'manual-format' }, ids[1]);
  assert.equal(response.status, 200, 'PUT without Story fields remains allowed');
  response = await request('GET', undefined, ids[1]);
  assert.equal((await body(response)).format, 'manual-format', 'PUT updates format before stale Story test');
  const { vocabPrompt: _legacyVocabPrompt, ...legacyWithoutVocabPrompt } = legacy;
  response = await request('PUT', { ...legacyWithoutVocabPrompt, storyEnabled: false, story: 'stale legacy Story' }, ids[1]);
  assert.equal(response.status, 200);
  response = await request('GET', undefined, ids[1]);
  const current = await body(response);
  assert.equal(current.story, storyText, 'legacy PUT must not override Story sidecar');
  assert.equal(current.format, 'legacy-format');
  assert.equal(current.vocabPrompt, 'updated legacy prompt');

  response = await request('PATCH', { storyPreference: { storyEnabled: true, story: 'Story after format update' } }, ids[1]);
  assert.equal(response.status, 200);
  response = await request('GET', undefined, ids[1]);
  assert.equal((await body(response)).format, 'legacy-format', 'PATCH must preserve manual format');
  response = await request('GET', undefined, ids[0]);
  const otherAccount = await body(response);
  assert.equal(otherAccount.vocabPrompt, 'old prompt', 'other account unchanged');
  assert.equal(otherAccount.story, '', 'other account Story remains empty');
  assert.equal(otherAccount.storyEnabled, false, 'other account Story remains disabled');

  response = await request('PATCH', { storyPreference: { storyEnabled: false, story: '' } }, ids[1]);
  assert.equal(response.status, 200);
  response = await request('GET', undefined, ids[1]);
  assert.equal((await body(response)).story, '', 'explicit clear');

  await mkdir(prefsDir, { recursive: true });
  await writeFile(storyFile, JSON.stringify({ storyEnabled: true, story: 'expired fixture', storySavedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
  response = await request('GET', undefined, ids[1]);
  const expired = await body(response);
  assert.equal(expired.story, '', 'expired Story hidden on GET');
  assert.equal(expired.storyEnabled, false, 'expired Story disabled on GET');
  response = await request('PATCH', { storyPreference: { storyEnabled: true, story: 'expired fixture' } }, ids[1]);
  assert.equal(response.status, 200);
  const { storyPreference: expiredPatch } = await body(response);
  assert.equal(expiredPatch.story, '', 'same-text PATCH cannot revive expired Story');
  assert.equal(expiredPatch.storyEnabled, false, 'same-text PATCH keeps expired Story disabled');

  console.log('PASS IELTS Story autosave HTTP regression');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
