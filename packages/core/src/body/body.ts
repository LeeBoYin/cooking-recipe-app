// 做法和心得（cooks.body）的內文格式：純文字、Markdown 的一小部分（02 A〈內文格式〉、05 Cook〈內文格式〉）。
// 階段一只認：換行與空行分段、行首 `- ` 列點、行首 `數字. ` 編號、http／https 網址自動變連結、
// `[顯示文字](網址)` 是自訂文字的連結。
// 其他符號（包括保留給之後的 `@[..](..)`、`#標籤`）一律當一般文字，不轉成 HTML；
// 顯示端拿這裡的結構自己畫（React 元素等），不要把 body 轉成 HTML 字串。

export type BodyInline =
  | { type: 'text'; text: string }
  // text：自訂的顯示文字；直接貼網址的沒有，顯示網址本身
  | { type: 'link'; url: string; text?: string };

/** 一行的內容：文字與連結交錯 */
export type BodyLine = BodyInline[];

export type BodyBlock =
  /** 連續的非清單行；行與行之間是換行 */
  | { type: 'paragraph'; lines: BodyLine[] }
  | { type: 'bullets'; items: BodyLine[] }
  /** 編號照寫的順序重新編（1, 2, 3…），不管原本寫的數字 */
  | { type: 'numbered'; items: BodyLine[] };

const BULLET = /^-[ \t]+(\S.*)$/;
const NUMBERED = /^\d{1,3}\.[ \t]+(\S.*)$/;
// 網址只收 ASCII 可見字元（遇到中文、空白就結束），不含 < > "
const URL_PATTERN = /https?:\/\/[\x21\x23-\x3b\x3d\x3f-\x7e]+/gi;
// [顯示文字](網址)：文字不含中括號；網址可以有一層成對的括號
const LABELED_LINK = /\[([^[\]\r\n]+)\]\((https?:\/\/(?:[^\s()<>"]|\([^\s()<>"]*\))+)\)/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'*_~]$/;
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** 網址後面常黏著標點（句號、右括號）：句尾標點拿掉；右括號只有在前面沒有配對的左括號時才拿掉 */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url[url.length - 1];
    if (last === undefined) return url;
    if (TRAILING_PUNCTUATION.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    const opener = CLOSERS[last];
    if (opener !== undefined) {
      const opens = url.split(opener).length - 1;
      const closes = url.split(last).length - 1;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    return url;
  }
}

function hasHost(url: string): boolean {
  const host = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1];
  return host !== undefined && /^[\w.\-:@[\]%]+$/.test(host) && /\w/.test(host);
}

function hostName(url: string): string {
  const authority = /^(?:https?:\/\/)?([^/?#]*)/i.exec(url)?.[1] ?? '';
  return authority.replace(/^.*@/, '').replace(/:\d*$/, '').replace(/^www\./i, '').toLowerCase();
}

/** 顯示文字看起來是網址、網域卻和實際的不同：會讓人以為要去別的地方 */
function isMisleading(text: string, url: string): boolean {
  const shown: string[] = text.match(/https?:\/\/[^\s/?#]+|www\.[^\s/?#]+/gi) ?? [];
  const bare = /^\s*((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/?#:]\S*)?\s*$/i.exec(text)?.[1];
  if (bare !== undefined) shown.push(bare);
  return shown.some((s) => hostName(s) !== hostName(url));
}

/** 一行文字拆成文字與連結；沒有連結時就是一段文字 */
export function parseInline(line: string): BodyLine {
  const out: BodyLine = [];
  let last = 0;
  for (const match of line.matchAll(LABELED_LINK)) {
    const text = (match[1] as string).trim();
    const url = match[2] as string;
    if (text === '' || !hasHost(url)) continue;
    if (match.index > last) out.push(...parseBareLinks(line.slice(last, match.index)));
    // 會誤導的整段照原樣顯示，裡面的網址也不變成連結
    out.push(isMisleading(text, url) ? { type: 'text', text: match[0] } : { type: 'link', url, text });
    last = match.index + match[0].length;
  }
  if (last < line.length) out.push(...parseBareLinks(line.slice(last)));
  return out;
}

/** 只顯示純文字的地方（預覽、圖卡）：自訂文字的連結只留文字，其他照原樣 */
export function inlineText(text: string): string {
  return parseInline(text).map((part) => (part.type === 'text' ? part.text : (part.text ?? part.url))).join('');
}

function parseBareLinks(line: string): BodyLine {
  const out: BodyLine = [];
  let last = 0;
  for (const match of line.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const url = trimUrl(match[0]);
    if (!hasHost(url)) continue;
    if (start > last) out.push({ type: 'text', text: line.slice(last, start) });
    out.push({ type: 'link', url });
    last = start + url.length;
  }
  if (last < line.length) out.push({ type: 'text', text: line.slice(last) });
  return out;
}

/** body → 段落、列點、編號的結構。空字串、null 回空陣列 */
export function parseBody(body: string | null | undefined): BodyBlock[] {
  if (body === null || body === undefined) return [];
  const blocks: BodyBlock[] = [];
  let current: BodyBlock | null = null;

  const push = (type: BodyBlock['type'], line: string): void => {
    const content = parseInline(line);
    if (current !== null && current.type === type) {
      if (current.type === 'paragraph') current.lines.push(content);
      else current.items.push(content);
      return;
    }
    const block: BodyBlock = type === 'paragraph' ? { type, lines: [content] } : { type, items: [content] };
    current = block;
    blocks.push(block);
  };

  for (const rawLine of body.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/[ \t]+$/, '');
    if (line.trim() === '') {
      current = null;
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet !== null) {
      push('bullets', bullet[1] as string);
      continue;
    }
    const numbered = NUMBERED.exec(line);
    if (numbered !== null) {
      push('numbered', numbered[1] as string);
      continue;
    }
    push('paragraph', line);
  }
  return blocks;
}
