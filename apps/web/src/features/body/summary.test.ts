import { parseBody } from '@zhusha/core';
import { describe, expect, it } from 'vitest';
import { summaryLines } from './summary.ts';

describe('summaryLines', () => {
  it('沒有內容是空的', () => {
    expect(summaryLines(parseBody(''), 2)).toEqual([]);
  });
  it('段落一行一行，只取前兩行', () => {
    const lines = summaryLines(parseBody('a\nb\nc'), 2);
    expect(lines.map((l) => l.marker)).toEqual([null, null]);
    expect(lines).toHaveLength(2);
  });
  it('列點帶「•」、編號從 1 重新編', () => {
    expect(summaryLines(parseBody('- 蛋\n- 番茄\n- 鹽'), 2).map((l) => l.marker)).toEqual(['•', '•']);
    expect(summaryLines(parseBody('3. a\n9. b'), 2).map((l) => l.marker)).toEqual(['1.', '2.']);
  });
  it('跨區塊接著取', () => {
    expect(summaryLines(parseBody('材料\n\n- 蛋'), 2).map((l) => l.marker)).toEqual([null, '•']);
  });
});
