// 做法和心得輸入框的清單編輯（純函式，方便測試）：
// 在清單行按換行自動接下一個符號或編號，空的一項按換行結束清單；行數變了就把編號重新排好。
// 格式見 02 A〈內文格式〉：行首 `- ` 是列點、行首 `數字. ` 是編號。

type ListKind = 'bullet' | 'number';

export interface EditResult {
  value: string;
  // 新的游標位置（沒有選取範圍）
  caret: number;
}

const BULLET_MARK = /^- /;
const NUMBER_MARK = /^(\d{1,3})\. /;

function lineBounds(value: string, pos: number): { start: number; end: number } {
  const start = value.lastIndexOf('\n', pos - 1) + 1;
  const nl = value.indexOf('\n', pos);
  return { start, end: nl === -1 ? value.length : nl };
}

function markerOf(line: string): { kind: ListKind; length: number; n: number } | null {
  if (BULLET_MARK.test(line)) return { kind: 'bullet', length: 2, n: 0 };
  const m = NUMBER_MARK.exec(line);
  if (m) return { kind: 'number', length: m[0].length, n: Number(m[1]) };
  return null;
}

/**
 * 把每一段連續的編號行改成 1、2、3…（和畫面顯示的編號一致）。空行、一般文字行、列點行會把清單分開。
 * 游標跟著同一行的字走。編號本來就對時回傳原樣。
 */
export function renumberLists(value: string, caret: number): EditResult {
  let n = 0;
  let from = 0; // 這一行在原本內容的開頭
  let shift = 0; // 到目前為止多了（少了）幾個字
  let nextCaret = caret;
  const lines = value.split('\n').map((line) => {
    const start = from;
    from += line.length + 1;
    const m = NUMBER_MARK.exec(line);
    if (!m) {
      n = 0;
      if (caret >= start && caret < from) nextCaret = caret + shift;
      return line;
    }
    const mark = `${++n}. `;
    const diff = mark.length - m[0].length;
    if (caret >= start && caret < from) {
      const column = caret - start;
      // 游標在標記裡：不超出新的標記
      nextCaret = start + shift + (column < m[0].length ? Math.min(column, mark.length) : column + diff);
    }
    shift += diff;
    return mark + line.slice(m[0].length);
  });
  return { value: lines.join('\n'), caret: nextCaret };
}

// 換行、刪行、貼上、剪下才重排；只在某一行打字時不動
export const lineCountChanged = (before: string, after: string): boolean =>
  before.split('\n').length !== after.split('\n').length;

/**
 * 在清單行按換行（游標沒有選取範圍）：
 * - 這一項有內容：接下一個 `- ` 或下一個編號（游標後面的字帶到新的一行）
 * - 這一項是空的（只有標記）：把標記拿掉，結束清單
 * 不是清單行回 null，交給輸入框原本的換行。
 */
export function continueList(value: string, caret: number): EditResult | null {
  const { start, end } = lineBounds(value, caret);
  const line = value.slice(start, end);
  const mark = markerOf(line);
  if (!mark) return null;
  // 游標在標記裡面：不攔截
  if (caret - start < mark.length) return null;
  if (line.length === mark.length) {
    // 清單在這裡分成兩段，下面那段從 1 開始
    return renumberLists(value.slice(0, start) + value.slice(end), start);
  }
  const next = mark.kind === 'bullet' ? '- ' : `${mark.n + 1}. `;
  const inserted = `\n${next}`;
  // 插在清單中間時，下面幾項的編號一起往後
  return renumberLists(value.slice(0, caret) + inserted + value.slice(caret), caret + inserted.length);
}
