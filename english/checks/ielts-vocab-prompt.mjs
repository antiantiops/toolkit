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
  assert.equal(stored.band, '7', 'legacy Band restored');

  response = await request('GET');
  assert.equal(response.status, 200);
  const legacyPrefs = await json(response);
  assert.equal(legacyPrefs.vocabPrompt, 'legacy', 'GET returns legacy prompt');
  assert.equal(legacyPrefs.band, '7', 'GET restores legacy Band');

  const withoutBand = ({ band, ...prefs }) => prefs;
  const prefsBeforeBandPatch = withoutBand(legacyPrefs);
  response = await request('PATCH', { band: '7.5' });
  assert.equal(response.status, 200, `Band PATCH: ${response.status}`);
  assert.equal((await json(response)).band, '7.5', 'Band-only PATCH saves 7.5');
  response = await request('GET');
  assert.equal(response.status, 200);
  let actualPrefs = await json(response);
  assert.equal(actualPrefs.band, '7.5', 'GET preserves saved Band');
  assert.deepEqual(withoutBand(actualPrefs), prefsBeforeBandPatch, 'Band PATCH preserves all other preferences');

  response = await request('PATCH', { band: '' });
  assert.equal(response.status, 200, `empty Band PATCH: ${response.status}`);
  assert.equal((await json(response)).band, '', 'Band-only PATCH saves explicit empty');
  response = await request('GET');
  assert.equal(response.status, 200);
  actualPrefs = await json(response);
  assert.equal(actualPrefs.band, '', 'GET preserves explicit empty Band');
  assert.deepEqual(withoutBand(actualPrefs), prefsBeforeBandPatch, 'empty Band PATCH preserves all other preferences');

  const expectedPrefs = actualPrefs;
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
  const stalePutPrefs = await json(response);
  assert.equal(stalePutPrefs.vocabPrompt, '', 'stale PUT cannot overwrite separately saved prompt');
  assert.equal(stalePutPrefs.band, '', 'stale PUT cannot overwrite separately saved empty Band');

  response = await request('PATCH', { band: '6.5' }, account(other));
  assert.equal(response.status, 200, 'separate account saves own Band');
  response = await request('GET', undefined, account(other));
  assert.equal(response.status, 200);
  assert.equal((await json(response)).band, '6.5', 'separate account reads own Band');
  assert.equal((await json(await request('GET'))).band, '', 'separate account cannot change main Band');

  for (const invalid of [
    { band: 7.5 }, { band: null }, { band: 'bad' }, { band: '7.5', vocabPrompt: 'mixed' },
    { vocabPrompt: 'ok', extra: true }, { vocabPrompt: 'x'.repeat(2001) },
  ]) {
    response = await request('PATCH', invalid);
    assert.equal(response.status, 400, 'PATCH rejects invalid autosave payload');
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
