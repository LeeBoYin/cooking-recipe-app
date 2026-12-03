import { afterEach, describe, expect, it, vi } from 'vitest';
import { cookShareUrl, shareOrCopy } from './shareLink.ts';

const setNavigator = (value: Partial<Navigator>) => vi.stubGlobal('navigator', value);

afterEach(() => vi.unstubAllGlobals());

describe('shareOrCopy', () => {
  it('支援系統分享就用它', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share });
    expect(await shareOrCopy('hi')).toBe('shared');
    expect(share).toHaveBeenCalledWith({ text: 'hi' });
  });
  it('使用者關掉選單算取消，不退回複製', async () => {
    const writeText = vi.fn();
    setNavigator({ share: vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')), clipboard: { writeText } as unknown as Clipboard });
    expect(await shareOrCopy('hi')).toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });
  it('不支援系統分享就複製', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ clipboard: { writeText } as unknown as Clipboard });
    expect(await shareOrCopy('hi')).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('hi');
  });
  it('複製也失敗回 failed', async () => {
    setNavigator({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } as unknown as Clipboard });
    expect(await shareOrCopy('hi')).toBe('failed');
  });
});

describe('cookShareUrl', () => {
  it('組出紀錄頁網址', () => {
    expect(cookShareUrl('https://x.test', 'abc')).toBe('https://x.test/cook/abc');
  });
});
