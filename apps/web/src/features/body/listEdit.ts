// 做法和心得輸入框的清單編輯（純函式，方便測試）：工具列「列點」「編號」切換目前這行，
// 在清單行按換行自動接下一個符號或編號，空的一項按換行結束清單。
// 格式見 02 A〈內文格式〉：行首 `- ` 是列點、行首 `數字. ` 是編號。

export type ListKind = 'bullet' | 'number';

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

/** 游標所在的那一行是哪一種清單（不是清單回 null） */
export function lineKind(value: string, caret: number): ListKind | null {
  const { start, end } = lineBounds(value, caret);
  return markerOf(value.slice(start, end))?.kind ?? null;
}

/** 前一行如果是編號，這一行接它的下一號；否則從 1 開始 */
function nextNumber(value: string, lineStart: number): number {
  if (lineStart === 0) return 1;
  const prev = lineBounds(value, lineStart - 1);
  const m = markerOf(value.slice(prev.start, prev.end));
  return m?.kind === 'number' ? m.n + 1 : 1;
}

/** 工具列：目前這行已經是這種清單就取消；是另一種就換；不是清單就加上 */
export function toggleLine(value: string, caret: number, kind: ListKind): EditResult {
  const { start, end } = lineBounds(value, caret);
  const line = value.slice(start, end);
  const mark = markerOf(line);
  const want = kind === 'bullet' ? '- ' : `${nextNumber(value, start)}. `;
  const oldLen = mark?.length ?? 0;
  const newMark = mark?.kind === kind ? '' : want;
  const next = value.slice(0, start) + newMark + line.slice(oldLen) + value.slice(end);
  const delta = newMark.length - oldLen;
  // 游標在標記裡面時，退到標記後面
  const caretInLine = Math.max(caret - start, oldLen);
  return { value: next, caret: start + caretInLine + delta };
}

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
    return { value: value.slice(0, start) + value.slice(end), caret: start };
  }
  const next = mark.kind === 'bullet' ? '- ' : `${mark.n + 1}. `;
  const inserted = `\n${next}`;
  return { value: value.slice(0, caret) + inserted + value.slice(caret), caret: caret + inserted.length };
}
