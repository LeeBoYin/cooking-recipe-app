// 動態卡片的兩行摘要：照〈內文格式〉把內容攤成「一行一行」，列點與編號帶符號，只取前幾行
import type { BodyBlock, BodyLine } from '@zhusha/core';

export interface SummaryLine {
  // 行首符號（列點是「•」、編號是「1.」）；段落沒有
  marker: string | null;
  content: BodyLine;
}

export function summaryLines(blocks: readonly BodyBlock[], max: number): SummaryLine[] {
  const out: SummaryLine[] = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      for (const content of block.lines) out.push({ marker: null, content });
    } else if (block.type === 'bullets') {
      for (const content of block.items) out.push({ marker: '•', content });
    } else {
      block.items.forEach((content, i) => out.push({ marker: `${i + 1}.`, content }));
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}
