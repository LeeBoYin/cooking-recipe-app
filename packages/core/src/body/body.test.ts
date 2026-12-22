import { describe, expect, it } from 'vitest';
import { inlineText, parseBody, parseInline } from './body.ts';

const t = (text: string) => ({ type: 'text' as const, text });
const l = (url: string) => ({ type: 'link' as const, url });

describe('parseBody：段落', () => {
  it('空字串、null、只有空白都是空陣列', () => {
    expect(parseBody('')).toEqual([]);
    expect(parseBody(null)).toEqual([]);
    expect(parseBody(undefined)).toEqual([]);
    expect(parseBody('  \n \n')).toEqual([]);
  });
  it('一行是一個段落', () => {
    expect(parseBody('先炒蛋')).toEqual([{ type: 'paragraph', lines: [[t('先炒蛋')]] }]);
  });
  it('直接換行留在同一段，空一行是新段落', () => {
    expect(parseBody('第一行\n第二行\n\n第三段')).toEqual([
      { type: 'paragraph', lines: [[t('第一行')], [t('第二行')]] },
      { type: 'paragraph', lines: [[t('第三段')]] },
    ]);
  });
  it('多個空行也只是一次分段', () => {
    expect(parseBody('a\n\n\n\nb')).toHaveLength(2);
  });
  it('認 \\r\\n 與 \\r', () => {
    expect(parseBody('a\r\nb\rc')).toEqual([{ type: 'paragraph', lines: [[t('a')], [t('b')], [t('c')]] }]);
  });
  it('行尾空白拿掉、行首空白保留', () => {
    expect(parseBody('a  \n  b')).toEqual([{ type: 'paragraph', lines: [[t('a')], [t('  b')]] }]);
  });
});

describe('parseBody：列點', () => {
  it('行首 "- " 是列點，連續的合成一份清單', () => {
    expect(parseBody('- 蛋\n- 番茄')).toEqual([{ type: 'bullets', items: [[t('蛋')], [t('番茄')]] }]);
  });
  it('清單和前後的文字分開', () => {
    expect(parseBody('材料：\n- 蛋\n- 番茄\n煮法')).toEqual([
      { type: 'paragraph', lines: [[t('材料：')]] },
      { type: 'bullets', items: [[t('蛋')], [t('番茄')]] },
      { type: 'paragraph', lines: [[t('煮法')]] },
    ]);
  });
  it('空行把清單切成兩份', () => {
    expect(parseBody('- a\n\n- b')).toHaveLength(2);
  });
  it('"-" 後面沒有空白、沒有內容、或是破折號都不是列點', () => {
    expect(parseBody('-蛋')).toEqual([{ type: 'paragraph', lines: [[t('-蛋')]] }]);
    expect(parseBody('- ')).toEqual([{ type: 'paragraph', lines: [[t('-')]] }]);
    expect(parseBody('-- 蛋')).toEqual([{ type: 'paragraph', lines: [[t('-- 蛋')]] }]);
  });
  it('只在行首認：行中間的 "- " 是一般文字', () => {
    expect(parseBody('蛋 - 番茄')).toEqual([{ type: 'paragraph', lines: [[t('蛋 - 番茄')]] }]);
  });
  it('行首空白縮排的 "- " 不算列點（不做巢狀）', () => {
    expect(parseBody('  - 蛋')).toEqual([{ type: 'paragraph', lines: [[t('  - 蛋')]] }]);
  });
  it('"* " 與 "+ " 不是列點', () => {
    expect(parseBody('* 蛋\n+ 蛋')).toEqual([{ type: 'paragraph', lines: [[t('* 蛋')], [t('+ 蛋')]] }]);
  });
});

describe('parseBody：編號', () => {
  it('行首 "數字. " 是編號', () => {
    expect(parseBody('1. 打蛋\n2. 炒')).toEqual([{ type: 'numbered', items: [[t('打蛋')], [t('炒')]] }]);
  });
  it('編號照寫的順序重新編：結構裡只有項目，沒有原本的數字', () => {
    const [block] = parseBody('3. a\n7. b\n1. c');
    expect(block).toEqual({ type: 'numbered', items: [[t('a')], [t('b')], [t('c')]] });
  });
  it('列點與編號相鄰時各自成一份', () => {
    expect(parseBody('- a\n1. b\n- c').map((b) => b.type)).toEqual(['bullets', 'numbered', 'bullets']);
  });
  it('"1.5 公斤"、"1)"、"1.蛋"、"一. " 都不是編號', () => {
    for (const s of ['1.5 公斤', '1) 蛋', '1.蛋', '一. 蛋', '. 蛋']) {
      expect(parseBody(s)[0]?.type).toBe('paragraph');
    }
  });
  it('四位數以上的開頭不算編號（像年份）', () => {
    expect(parseBody('2026. 今年')[0]?.type).toBe('paragraph');
  });
});

describe('parseInline：連結', () => {
  it('只認 http 與 https', () => {
    expect(parseInline('看 https://example.com/a')).toEqual([t('看 '), l('https://example.com/a')]);
    expect(parseInline('http://example.com')).toEqual([l('http://example.com')]);
    expect(parseInline('HTTPS://EXAMPLE.COM')).toEqual([l('HTTPS://EXAMPLE.COM')]);
  });
  it('其他協定不是連結', () => {
    for (const s of ['javascript:alert(1)', 'ftp://example.com', 'data:text/html,hi', 'mailto:a@b.c', '//example.com', 'www.example.com']) {
      expect(parseInline(s)).toEqual([t(s)]);
    }
  });
  it('只有協定、沒有網域不是連結', () => {
    expect(parseInline('https://')).toEqual([t('https://')]);
    expect(parseInline('https:// 蛋')).toEqual([t('https:// 蛋')]);
  });
  it('句尾標點不算網址的一部分', () => {
    expect(parseInline('見 https://a.com/x.')).toEqual([t('見 '), l('https://a.com/x'), t('.')]);
    expect(parseInline('https://a.com/x, 然後')).toEqual([l('https://a.com/x'), t(', 然後')]);
    expect(parseInline('https://a.com?')).toEqual([l('https://a.com'), t('?')]);
  });
  it('網址後面接中文與全形標點時在那裡結束', () => {
    expect(parseInline('https://a.com/x很好吃')).toEqual([l('https://a.com/x'), t('很好吃')]);
    expect(parseInline('（https://a.com/x）')).toEqual([t('（'), l('https://a.com/x'), t('）')]);
    expect(parseInline('https://a.com/x，另外')).toEqual([l('https://a.com/x'), t('，另外')]);
  });
  it('括號：沒有配對的右括號拿掉，有配對的留著', () => {
    expect(parseInline('(https://a.com/x)')).toEqual([t('('), l('https://a.com/x'), t(')')]);
    expect(parseInline('https://en.wikipedia.org/wiki/Egg_(food)')).toEqual([l('https://en.wikipedia.org/wiki/Egg_(food)')]);
  });
  it('保留查詢字串、錨點、百分比編碼', () => {
    expect(parseInline('https://a.com/s?q=%E8%9B%8B&p=1#top')).toEqual([l('https://a.com/s?q=%E8%9B%8B&p=1#top')]);
  });
  it('一行裡有多個連結', () => {
    expect(parseInline('https://a.com 和 https://b.com')).toEqual([l('https://a.com'), t(' 和 '), l('https://b.com')]);
  });
  it('尖括號與引號結束網址', () => {
    expect(parseInline('<https://a.com>')).toEqual([t('<'), l('https://a.com'), t('>')]);
    expect(parseInline('"https://a.com"')).toEqual([t('"'), l('https://a.com'), t('"')]);
  });
  it('清單裡的連結也認', () => {
    expect(parseBody('- https://a.com/x\n1. 看 https://b.com')).toEqual([
      { type: 'bullets', items: [[l('https://a.com/x')]] },
      { type: 'numbered', items: [[t('看 '), l('https://b.com')]] },
    ]);
  });
  it('沒有連結時就是一段文字', () => {
    expect(parseInline('')).toEqual([]);
    expect(parseInline('abc')).toEqual([t('abc')]);
  });
});

describe('parseInline：自訂文字的連結', () => {
  const ll = (text: string, url: string) => ({ type: 'link', url, text });
  it('[文字](網址) 顯示文字', () => {
    expect(parseInline('看[阿嬤的作法](https://a.com/x)，很香')).toEqual([t('看'), ll('阿嬤的作法', 'https://a.com/x'), t('，很香')]);
    expect(parseInline('[a](https://a.com)[b](http://b.com)')).toEqual([ll('a', 'https://a.com'), ll('b', 'http://b.com')]);
  });
  it('網址裡可以有成對的括號', () => {
    expect(parseInline('[蛋](https://en.wikipedia.org/wiki/Egg_(food))')).toEqual([ll('蛋', 'https://en.wikipedia.org/wiki/Egg_(food)')]);
  });
  it('和直接貼的網址混在一起、在清單裡都可以', () => {
    expect(parseInline('https://b.com 和 [蛋](https://a.com)')).toEqual([l('https://b.com'), t(' 和 '), ll('蛋', 'https://a.com')]);
    expect(parseBody('- [蛋](https://a.com)')).toEqual([{ type: 'bullets', items: [[ll('蛋', 'https://a.com')]] }]);
  });
  it('格式不完整、不是 http／https 的不變成自訂文字的連結', () => {
    for (const s of ['[蛋]', '[蛋]()', '[蛋](a.com)', '[蛋](javascript:alert(1))', '[蛋](https://)']) {
      expect(parseInline(s)).toEqual([t(s)]);
    }
    expect(parseInline('[](https://a.com)').some((p) => p.type === 'link' && 'text' in p)).toBe(false);
    expect(parseInline('[ ](https://a.com)').some((p) => p.type === 'link' && 'text' in p)).toBe(false);
  });
  it('顯示文字是別的網域時照原樣顯示、不能點', () => {
    for (const s of [
      '[https://bank.com](https://evil.com)',
      '[bank.com](https://evil.com)',
      '[請到 www.bank.com 看](https://evil.com)',
      '[https://bank.com](https://bank.com@evil.com/x)',
    ]) {
      expect(parseInline(s)).toEqual([t(s)]);
    }
    expect(parseInline('[a.com/x](https://www.a.com/x)')).toEqual([ll('a.com/x', 'https://www.a.com/x')]);
  });
  it('inlineText：只留顯示的文字', () => {
    expect(inlineText('看[作法](https://a.com)\nhttps://b.com')).toBe('看作法\nhttps://b.com');
  });
});

describe('parseBody：其他符號照原樣當一般文字', () => {
  it('Markdown 的粗體、標題、反引號不處理', () => {
    expect(parseBody('# 標題\n**粗** `code`')).toEqual([
      { type: 'paragraph', lines: [[t('# 標題')], [t('**粗** `code`')]] },
    ]);
  });
  it('保留給階段二、三的提及與 #標籤，這次是一般文字', () => {
    const s = '@[阿美](user:abc) 的 @[紅燒肉](cook:def) #颱風天';
    expect(parseBody(s)).toEqual([{ type: 'paragraph', lines: [[t(s)]] }]);
  });
  it('HTML 標籤不處理（當文字）', () => {
    expect(parseBody('<b>粗</b><script>x</script>')).toEqual([
      { type: 'paragraph', lines: [[t('<b>粗</b><script>x</script>')]] },
    ]);
  });
});
