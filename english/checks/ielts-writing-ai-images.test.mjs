import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { aiImagePart, toAiImage } from '../src/app/api/ielts-writing/ai-images.mjs';

test('converts WebP for AI while preserving source bytes and two labeled image parts', async () => {
  const [mainWebp, vocabularyJpeg] = await Promise.all([
    sharp({ create: { width: 8, height: 6, channels: 3, background: '#d02020' } }).webp().toBuffer(),
    sharp({ create: { width: 5, height: 7, channels: 3, background: '#2040d0' } }).jpeg().toBuffer(),
  ]);
  const main = { buf: mainWebp, mime: 'image/webp' };
  const vocabulary = { buf: vocabularyJpeg, mime: 'image/jpeg' };
  const [aiMain, aiVocabulary] = await Promise.all([toAiImage(main, 'task'), toAiImage(vocabulary, 'vocabulary')]);
  assert.equal(main.buf, mainWebp);
  assert.equal(main.mime, 'image/webp');
  assert.equal(aiMain.aiMime, 'image/jpeg');
  assert.equal(aiVocabulary, vocabulary);
  const parts = [aiImagePart(aiMain), aiImagePart(aiVocabulary)];
  assert.match(parts[0].image_url.url, /^data:image\/jpeg;base64,/);
  assert.match(parts[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.notEqual(parts[0].image_url.url, parts[1].image_url.url);
  assert.deepEqual(await sharp(Buffer.from(parts[0].image_url.url.split(',')[1], 'base64')).metadata().then(({ format }) => format), 'jpeg');
});

test('rejects corrupt WebP with role-specific safe error', async () => {
  await assert.rejects(toAiImage({ buf: Buffer.from('broken'), mime: 'image/webp' }, 'vocabulary'), {
    isUnreadable: true,
    message: 'Không đọc được ảnh từ vựng WebP. Vui lòng tải lại ảnh JPEG hoặc PNG.',
  });
});
