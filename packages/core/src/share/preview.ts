// 公開分享頁的預覽卡片文字（02 L〈公開頁的預覽卡片〉）：share 函式給 Netlify 改寫 meta 用，
// App 的確認畫面也用同一份，作者看到的才和貼出去的一樣。
import { inlineText, parseBody } from '../body/body.ts';
import { spaced } from '../text/spacing.ts';

/** 說明最多幾個字（含結尾的「…」） */
export const SHARE_DESCRIPTION_MAX = 80;

export interface SharePreviewSource {
  title: string;
  subtitle: string | null;
  body: string | null;
  authorName: string;
}

export interface SharePreviewText {
  title: string;
  description: string;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** 心得變成一行純文字：列點與編號的符號拿掉、連結只留顯示的文字、換行改成空格 */
function bodyLine(body: string | null): string {
  const lines = parseBody(body).flatMap((block) => (block.type === 'paragraph' ? block.lines : block.items));
  return oneLine(lines.map((line) => line.map((p) => (p.type === 'text' ? p.text : (p.text ?? p.url))).join('')).join(' '));
}

const graphemes = (text: string): string[] =>
  [...new Intl.Segmenter('zh-TW', { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);

/** 超過長度時在字的邊界截斷加「…」：不切開 emoji，也不切在英文單字中間 */
export function truncateText(text: string, max: number): string {
  const chars = graphemes(text);
  if (chars.length <= max) return text;
  let cut = chars.slice(0, max - 1);
  const isWord = (ch: string | undefined): boolean => ch !== undefined && /^[\p{Script=Latin}\p{M}0-9'’-]+$/u.test(ch);
  if (isWord(cut[cut.length - 1]) && isWord(chars[max - 1])) {
    let end = cut.length;
    while (end > 0 && isWord(cut[end - 1])) end -= 1;
    // 整段就是一個很長的字（例：網址）時只好切開
    if (end > 0) cut = cut.slice(0, end);
  }
  return `${cut.join('').trimEnd()}…`;
}

export function sharePreviewText(source: SharePreviewSource): SharePreviewText {
  const author = oneLine(source.authorName);
  const text = bodyLine(source.body) || oneLine(inlineText(source.subtitle ?? ''));
  return {
    title: spaced`${author}做的${oneLine(source.title)}`,
    description: text ? truncateText(text, SHARE_DESCRIPTION_MAX) : spaced`點進來看看${author}怎麼做的。`,
  };
}
