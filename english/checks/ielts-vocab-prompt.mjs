import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const port = process.env.IELTS_TEST_PORT || '34244';
const secret = process.env.IELTS_TEST_SECRET;
assert.match(port, /^\d{1,5}$/);
assert(Number(port) > 0 && Number(port) <= 65535, 'invalid port');
assert(secret, 'IELTS_TEST_SECRET required');
const base = `http://127.0.0.1:${port}/api/ielts-writing-preferences`;
const origin = 'https://english.nimtechnology.com';
const sub = `ielts-vocab-regression-${randomUUID()}`;
const account = (id) => ({
  'x-english-gateway': secret,
  'x-userinfo': Buffer.from(JSON.stringify({ sub: id, email: `${id}@test.invalid`, email_verified: true })).toString('base64'),
  origin,
  'content-type': 'application/json',
});
const request = async (method, data, headers = account(sub)) => fetch(base, {
  method,
  headers,
  ...(data === undefined ? {} : { body: JSON.stringify(data) }),
});
const json = async (response) => response.json();
const initial = { storyEnabled: false, story: '', formatEnabled: false, format: '', band: '7', vocabEnabled: true, vocabPrompt: 'legacy' };

try {
  let response = await request('PUT', initial);
  assert.equal(response.status, 200, `initial PUT: ${response.status} ${(await response.clone().text()).slice(0, 300)}`);
  const stored = await json(response);
  assert.equal(stored.vocabPrompt, 'legacy');

  response = await request('GET');
  assert.equal(response.status, 200);
  assert.equal((await json(response)).vocabPrompt, 'legacy', 'GET returns legacy prompt');

  const expectedPrefs = { ...stored };
  for (const prompt of ['  vocab\n  prompt — café 🧪  ', '']) {
    response = await request('PATCH', { vocabPrompt: prompt });
    assert.equal(response.status, 200, `PATCH: ${response.status}`);
    assert.equal((await json(response)).vocabPrompt, prompt, 'PATCH response preserves exact text');
    response = await request('GET');
    assert.equal(response.status, 200);
    const actual = await json(response);
    assert.equal(actual.vocabPrompt, prompt, 'GET preserves exact text');
    assert.deepEqual({ ...actual, vocabPrompt: expectedPrefs.vocabPrompt }, expectedPrefs, 'PATCH preserves remaining preferences');
    expectedPrefs.vocabPrompt = prompt;
  }

  const other = `ielts-vocab-regression-${randomUUID()}`;
  response = await request('GET', undefined, account(other));
  assert.equal(response.status, 200);
  assert.equal((await json(response)).vocabPrompt, '', 'separate account has no saved prompt');
  assert.equal((await request('PATCH', { vocabPrompt: 'other user' }, account(other))).status, 200);
  assert.equal((await json(await request('GET', undefined, account(other)))).vocabPrompt, 'other user');
  assert.equal((await json(await request('GET'))).vocabPrompt, '', 'separate account cannot change own prompt');

  response = await request('PUT', { ...initial, band: '8', vocabPrompt: 'stale overwrite' });
  assert.equal(response.status, 200, 'stale PUT succeeds');
  response = await request('GET');
  assert.equal((await json(response)).vocabPrompt, '', 'stale PUT cannot overwrite separately saved prompt');

  for (const invalid of [{ vocabPrompt: 'ok', extra: true }, { vocabPrompt: 'x'.repeat(2001) }]) {
    response = await request('PATCH', invalid);
    assert.equal(response.status, 400, 'PATCH rejects invalid prompt payload');
  }
  response = await request('PATCH', { vocabPrompt: 'wrong origin' }, { ...account(sub), origin: 'https://attacker.invalid' });
  assert.equal(response.status, 403, 'wrong Origin rejected');
  response = await request('GET', undefined, { origin });
  assert.equal(response.status, 401, 'missing auth rejected');
  console.log('PASS ielts-vocab-prompt regression');
} catch (error) {
  console.error(`FAIL ielts-vocab-prompt regression: ${error.message}`);
  process.exitCode = 1;
}
