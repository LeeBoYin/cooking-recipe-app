import { describe, expect, it } from 'vitest';
import { formatDate, formatNumber, relativeTime, t, tOr } from './index.ts';
import { zhTWAdmin } from './zh-TW.admin.ts';
import { zhTWInner } from './zh-TW.inner.ts';
import { zhTWPrivacy } from './zh-TW.privacy.ts';
import { zhTW } from './zh-TW.ts';

describe('t', () => {
  it('代入值', () => {
    expect(t('me.name.hint', { max: 20 })).toBe('1 到 20 個字');
    expect(t('onboarding.vision.position', { index: 1, total: 3 })).toBe('第 1 張，共 3 張');
  });

  it('代入的英文名字和中文之間補空格', () => {
    expect(t('feed.welcome.know', { name: 'Alex Chen' })).toBe('你也認識 Alex Chen 嗎？');
    expect(t('feed.welcome.know', { name: '呆呆獸' })).toBe('你也認識呆呆獸嗎？');
    expect(t('feed.welcome.know', { name: 'handsome 的陳先生' })).toBe('你也認識 handsome 的陳先生嗎？');
  });

  it('不認得的 key（舊版遇到新的代號）回空字串，不丟錯', () => {
    expect(t('reaction.not_yet_known' as 'reaction.yummy')).toBe('');
  });

  it('文字裡只有簡單的 {name}，沒有 ICU 的語法', () => {
    for (const [key, text] of Object.entries({ ...zhTW, ...zhTWInner, ...zhTWAdmin, ...zhTWPrivacy })) expect(text.replace(/\{\w+\}/g, ''), key).not.toMatch(/[{}]/);
  });
});

describe('後台的文字', () => {
  it('key 都是 admin. 開頭，和一般的文字不重複', () => {
    expect(Object.keys(zhTWAdmin).filter((k) => !k.startsWith('admin.'))).toEqual([]);
    expect(Object.keys(zhTWPrivacy).filter((k) => !k.startsWith('privacy.'))).toEqual([]);
    expect(Object.keys({ ...zhTW, ...zhTWInner }).filter((k) => k.startsWith('admin.'))).toEqual([]);
  });

  it('內頁的文字和啟動時的不重複', () => {
    expect(Object.keys(zhTWInner).filter((k) => k in zhTW)).toEqual([]);
  });

  it('載入後台的文字之後才查得到', async () => {
    await import('./admin.ts');
    expect(t('admin.title')).toBe('管理後台');
  });
});

describe('tOr', () => {
  it('沒有對應文字時用 fallback，物件原型上的名字也一樣', () => {
    expect(tOr('admin.action.unknown_code', 'unknown_code')).toBe('unknown_code');
    expect(tOr('toString', 'x')).toBe('x');
  });
});

describe('formatNumber', () => {
  it('用台灣的格式', () => {
    expect(formatNumber(12345)).toBe('12,345');
  });
});

describe('relativeTime', () => {
  const now = new Date(2026, 11, 4, 15, 30, 0);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const MIN = 60_000;
  it('1 分鐘內是剛剛，1 小時內是幾分鐘前', () => {
    expect(relativeTime(ago(30_000), now)).toBe('剛剛');
    expect(relativeTime(ago(5 * MIN), now)).toBe('5 分鐘前');
    expect(relativeTime(ago(59 * MIN), now)).toBe('59 分鐘前');
  });
  it('晚於現在（時鐘差一點）也是剛剛', () => expect(relativeTime(new Date(now.getTime() + 5000), now)).toBe('剛剛'));
  it('今天是幾小時前', () => expect(relativeTime(new Date(2026, 11, 4, 12, 0), now)).toBe('3 小時前'));
  it('跨午夜：1 小時內仍是分鐘，超過 1 小時是昨天', () => {
    const early = new Date(2026, 11, 4, 0, 20);
    expect(relativeTime(new Date(2026, 11, 3, 23, 50), early)).toBe('30 分鐘前');
    expect(relativeTime(new Date(2026, 11, 3, 22, 0), early)).toBe('昨天');
  });
  it('7 天內是幾天前，剛好 7 天顯示日期', () => {
    expect(relativeTime(new Date(2026, 11, 1, 9, 0), now)).toBe('3 天前');
    expect(relativeTime(new Date(2026, 10, 28, 9, 0), now)).toBe('6 天前');
    expect(relativeTime(new Date(2026, 10, 27, 9, 0), now)).toBe('11 月 27 日');
  });
  it('跨年顯示年份', () => {
    const jan = new Date(2026, 0, 10, 12, 0);
    expect(relativeTime(new Date(2025, 11, 3, 9, 0), jan)).toBe('2025 年 12 月 3 日');
    expect(relativeTime(new Date(2025, 11, 31, 9, 0), jan)).toBe('2025 年 12 月 31 日');
    expect(relativeTime(new Date(2026, 0, 2, 9, 0), jan)).toBe('1 月 2 日');
  });
  it('跨年的昨天', () => expect(relativeTime(new Date(2025, 11, 31, 20, 0), new Date(2026, 0, 1, 9, 0))).toBe('昨天'));
});

describe('formatDate', () => {
  it('數字和中文之間補空格；沒有中文的日期不動', () => {
    const date = new Date(2025, 11, 3, 15, 20);
    expect(formatDate(date, { month: 'long', day: 'numeric' })).toBe('12 月 3 日');
    expect(formatDate(date, { dateStyle: 'medium' })).toBe('2025 年 12 月 3 日');
    expect(formatDate(date, { month: 'numeric', day: 'numeric' })).toBe('12/3');
    expect(formatDate(date, { dateStyle: 'medium', timeStyle: 'short' })).toBe('2025 年 12 月 3 日 下午 3:20');
  });
});
