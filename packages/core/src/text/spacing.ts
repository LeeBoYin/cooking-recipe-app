// 代入名字、菜名等文字時，英文字母或數字緊貼中文的那一側補一個半形空格：
// 「你也認識 Alex Chen 嗎？」「你也認識呆呆獸嗎？」「你也認識 handsome 的陳先生嗎？」。
// 只看代入的值和兩側文字接起來的地方，值本身的內容不動；數字（number）照模板原本寫的顯示。

// 中日文字：漢字、假名、注音。全形標點（「」，。？）不算，旁邊不補空格。
const CJK = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]$/u;
// 半形的英文字母（含有重音的拉丁字母、希臘、西里爾字母）與數字；全形英數（U+FF00 以後）不算。
const HALF = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]$/u;

function isHalf(ch: string): boolean {
  return HALF.test(ch) && ch.codePointAt(0)! < 0xff00;
}

/** 兩個相鄰的字之間要不要補空格：一邊是半形英數、另一邊是中日文字 */
export function needsSpace(left: string, right: string): boolean {
  return (isHalf(left) && CJK.test(right)) || (CJK.test(left) && isHalf(right));
}

function firstChar(s: string): string {
  return s ? String.fromCodePoint(s.codePointAt(0)!) : '';
}

function lastChar(s: string): string {
  if (!s) return '';
  const last = s.charCodeAt(s.length - 1);
  // 結尾是 surrogate pair 的後半（例如罕用漢字）時往前多拿一個
  return last >= 0xdc00 && last <= 0xdfff && s.length > 1 ? s.slice(-2) : s.slice(-1);
}

/** 兩段文字分開顯示（例如名字是粗體）、沒辦法用模板接起來時，中間要放的字：一個半形空格，或空字串 */
export function spaceBetween(left: string, right: string): '' | ' ' {
  return needsSpace(lastChar(left), firstChar(right)) ? ' ' : '';
}

/** 模板的一段文字，或代入的值 */
export type TextPart = string | { value: string | number };

/** 把模板文字和代入的值接起來；文字（string）的值和旁邊的中文之間補空格，數字不補 */
export function joinSpaced(parts: readonly TextPart[]): string {
  let out = '';
  let afterText = false; // 上一段是不是文字的值
  for (const part of parts) {
    if (typeof part === 'string') {
      if (afterText && needsSpace(lastChar(out), firstChar(part))) out += ' ';
      out += part;
      afterText = false;
    } else if (typeof part.value === 'string') {
      if (needsSpace(lastChar(out), firstChar(part.value))) out += ' ';
      out += part.value;
      afterText = part.value !== '';
    } else {
      out += String(part.value);
      afterText = false;
    }
  }
  return out;
}

/** 填入「{name}」格式的模板；沒給的值保留原本的「{name}」 */
export function fillTemplate(template: string, values: Readonly<Record<string, string | number>>): string {
  const pieces = template.split(/\{(\w+)\}/);
  const parts: TextPart[] = pieces.map((piece, i) => {
    if (i % 2 === 0) return piece;
    const value = Object.hasOwn(values, piece) ? values[piece] : undefined;
    return value === undefined ? `{${piece}}` : { value };
  });
  return joinSpaced(parts);
}

/** 樣板字串的版本：spaced`${who}想做你的${dish}` */
export function spaced(strings: TemplateStringsArray, ...values: (string | number)[]): string {
  const parts: TextPart[] = [];
  strings.forEach((s, i) => {
    parts.push(s);
    const value = values[i];
    if (value !== undefined) parts.push({ value });
  });
  return joinSpaced(parts);
}
