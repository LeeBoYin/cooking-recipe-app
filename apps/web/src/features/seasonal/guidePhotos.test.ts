// 食材介紹的照片檔（07 第四節〈食材的介紹〉）：放在 public/ingredients/、WebP、長邊 1080px 與 200KB 以內、不帶 EXIF。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calendar, ingredientGuides } from '@zhusha/dishes';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../../../public/ingredients/', import.meta.url));
const MAX_BYTES = 200 * 1024;
const MAX_EDGE = 1080;

/** 讀 WebP 的尺寸與有沒有中繼資料；三種格式（VP8、VP8L、VP8X）寫法不同。 */
function inspectWebp(buf: Buffer) {
  expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
  expect(buf.toString('ascii', 8, 12)).toBe('WEBP');
  const chunks: string[] = [];
  let width = 0;
  let height = 0;
  for (let at = 12; at + 8 <= buf.length; ) {
    const type = buf.toString('ascii', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    chunks.push(type);
    if (type === 'VP8X') {
      width = buf.readUIntLE(body + 4, 3) + 1;
      height = buf.readUIntLE(body + 7, 3) + 1;
    } else if (type === 'VP8 ' && width === 0) {
      width = buf.readUInt16LE(body + 6) & 0x3fff;
      height = buf.readUInt16LE(body + 8) & 0x3fff;
    } else if (type === 'VP8L' && width === 0) {
      const bits = buf.readUInt32LE(body + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
    at = body + size + (size % 2);
  }
  return { width, height, chunks };
}

const files = ingredientGuides.flatMap((g) => g.photos.map((p) => p.file));

describe('食材介紹的照片', () => {
  // 還沒有介紹的食材只列出來，不算失敗（分批補）
  it('列出還沒有介紹的食材', () => {
    const done = new Set(ingredientGuides.map((g) => g.name));
    const missing = [...new Set(calendar.items.map((i) => i.name))].filter((n) => !done.has(n));
    if (missing.length > 0) console.info(`還沒有介紹的食材（${missing.length}）：${missing.join('、')}`);
  });

  it('檔案都在，而且沒有沒用到的檔案', () => {
    const onDisk = existsSync(DIR) ? readdirSync(DIR).filter((f) => !f.startsWith('.')) : [];
    expect(onDisk.sort()).toEqual([...new Set(files)].sort());
  });

  it('WebP、大小與長邊在上限內、沒有 EXIF', () => {
    for (const file of new Set(files)) {
      const buf = readFileSync(`${DIR}${file}`);
      expect(buf.length, file).toBeLessThanOrEqual(MAX_BYTES);
      const { width, height, chunks } = inspectWebp(buf);
      expect(Math.max(width, height), file).toBeGreaterThan(0);
      expect(Math.max(width, height), file).toBeLessThanOrEqual(MAX_EDGE);
      expect(chunks, file).not.toContain('EXIF');
      expect(chunks, file).not.toContain('XMP ');
    }
  });
});
