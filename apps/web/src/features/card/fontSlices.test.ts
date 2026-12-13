import { describe, expect, it } from 'vitest';
import unicode from '@fontsource/iansui/unicode.json';
import { neededSlices, parseUnicodeRange } from './fontSlices.ts';

describe('芫荽的切檔', () => {
  it('讀得懂 unicode-range', () => {
    expect(parseUnicodeRange('U+41,U+61-7a, U+203b7')).toEqual([[0x41, 0x41], [0x61, 0x7a], [0x203b7, 0x203b7]]);
  });
  it('只挑字會用到的幾檔', () => {
    const ranges = { a: 'U+41-5a', b: 'U+4e00-4e0f', c: 'U+9000' };
    expect(neededSlices('A一', ranges)).toEqual(['a', 'b']);
  });
  it('實際的字型：一句話只用到少數幾檔', () => {
    const picked = neededSlices('我的料理足跡 2026 年', unicode as Record<string, string>);
    expect(picked.length).toBeGreaterThan(0);
    expect(picked.length).toBeLessThan(15);
  });
});
