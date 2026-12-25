// 動態卡片的兩行摘要：照〈內文格式〉把內容攤成「一行一行」，列點與編號帶符號，只取前幾行。
// 這裡的一行是內文裡的換行；太長的一行在畫面上會折成好幾行，由 CookBodySummary 量
import type { BodyBlock, BodyLine } from '@zhusha/core';

export interface SummaryLine {
  // 行首符號（列點是「•」、編號是「1.」）；段落沒有
  marker: string | null;
  content: BodyLine;
}

export function summaryLines(blocks: readonly BodyBlock[], max: number): { lines: SummaryLine[]; more: boolean } {
  const out: SummaryLine[] = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      for (const content of block.lines) out.push({ marker: null, content });
    } else if (block.type === 'bullets') {
      for (const content of block.items) out.push({ marker: '•', content });
    } else {
      block.items.forEach((content, i) => out.push({ marker: `${i + 1}.`, content }));
    }
    if (out.length > max) break;
  }
  // more：後面還有沒取的
  return { lines: out.slice(0, max), more: out.length > max };
}
