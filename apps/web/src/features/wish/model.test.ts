import { describe, expect, it } from 'vitest';
import { pastedUrl, sharedUrl } from './model.ts';

describe('sharedUrl', () => {
  it('url 欄位是網址就直接用', () => {
    expect(sharedUrl({ url: 'https://youtu.be/abc12345678', text: '看這個' })).toBe('https://youtu.be/abc12345678');
  });
  it('url 空的時候從 text 抓第一個網址', () => {
    expect(sharedUrl({ url: '', text: '超好吃的紅燒肉 https://youtu.be/abc12345678 快看' })).toBe('https://youtu.be/abc12345678');
  });
  it('text 和 url 都沒有時看 title', () => {
    expect(sharedUrl({ title: 'https://example.com/recipe' })).toBe('https://example.com/recipe');
  });
  it('找不到網址回 null', () => {
    expect(sharedUrl({ url: null, text: '只有文字', title: '' })).toBeNull();
    expect(sharedUrl({})).toBeNull();
  });
});

describe('pastedUrl', () => {
  it('整段話裡抓網址', () => {
    expect(pastedUrl(' 推薦 https://example.com/a。 ')).toBe('https://example.com/a');
  });
  it('沒有網址就原樣（去頭尾空白）', () => {
    expect(pastedUrl('  abc ')).toBe('abc');
  });
});
