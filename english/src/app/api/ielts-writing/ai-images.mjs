import sharp from 'sharp';

const MAX_INPUT_PIXELS = 32_000_000;
const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;

export async function toAiImage(image, role) {
  if (image.mime !== 'image/webp') return image;
  try {
    const { data, info } = await sharp(image.buf, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    if (data.length > MAX_OUTPUT_BYTES) throw new Error('converted image too large');
    return { ...image, aiBuf: data, aiMime: 'image/jpeg', width: info.width, height: info.height };
  } catch {
    const err = new Error(role === 'task'
      ? 'Không đọc được ảnh đề bài WebP. Vui lòng tải lại ảnh JPEG hoặc PNG.'
      : 'Không đọc được ảnh từ vựng WebP. Vui lòng tải lại ảnh JPEG hoặc PNG.');
    err.isUnreadable = true;
    throw err;
  }
}

export function aiImagePart(image) {
  return { type: 'image_url', image_url: { url: `data:${image.aiMime || image.mime};base64,${(image.aiBuf || image.buf).toString('base64')}` } };
}
