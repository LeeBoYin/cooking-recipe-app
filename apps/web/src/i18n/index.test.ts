import { describe, expect, it } from 'vitest';
import { formatNumber, t, tOr } from './index.ts';
import { zhTW } from './zh-TW.ts';

describe('t', () => {
  it('代入值', () => {
    expect(t('me.name.hint', { max: 20 })).toBe('1 到 20 個字');
    expect(t('onboarding.vision.position', { index: 1, total: 3 })).toBe('第 1 張，共 3 張');
  });

  it('文字裡只有簡單的 {name}，沒有 ICU 的語法', () => {
    for (const [key, text] of Object.entries(zhTW)) expect(text.replace(/\{\w+\}/g, ''), key).not.toMatch(/[{}]/);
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
