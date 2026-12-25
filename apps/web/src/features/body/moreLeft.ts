// 摘要的「…更多」要放在第二行的哪裡：接在最後一個放得下的字後面（17 第三節畫面 1）

// 一個字一個字量，表情符號（例：👨‍🍳）不能從中間切開；舊瀏覽器沒有 Segmenter 時照字元切
function* graphemes(text: string): Generator<{ start: number; end: number }> {
  let start = 0;
  const parts = 'Segmenter' in Intl ? Array.from(new Intl.Segmenter('zh-TW').segment(text), (s) => s.segment) : Array.from(text);
  for (const part of parts) {
    yield { start, end: start + part.length };
    start += part.length;
  }
}

/** 內容都顯示完了回 null；more 是還有沒畫出來的內容 */
export function moreLeft({ box, content, label }: { box: HTMLElement; content: HTMLElement; label: HTMLElement }, more: boolean): number | null {
  const area = box.getBoundingClientRect();
  // 藏起來的時候（寬度是 0）量不到。差 1px 以內是小數點的誤差，不算超出
  if (area.width === 0 || (!more && content.getBoundingClientRect().height <= area.height + 1)) return null;

  // 走到這裡一定滿兩行，中線以下就是第二行
  const secondRow = area.top + area.height / 2;
  const limit = area.right - label.getBoundingClientRect().width;
  const range = document.createRange();
  const texts = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let left: number | null = null;
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    for (const { start, end } of graphemes(node.textContent ?? '')) {
      range.setStart(node, start);
      range.setEnd(node, end);
      const rect = range.getBoundingClientRect();
      const middle = rect.top + rect.height / 2;
      if (rect.width === 0 || middle < secondRow) continue;
      // 到第三行，或這個字會被「…更多」蓋到：停在前一個字
      if (middle > area.bottom || rect.right > limit) return (left ?? rect.left) - area.left;
      left = rect.right;
    }
  }
  return left === null ? null : left - area.left;
}
