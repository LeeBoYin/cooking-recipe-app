import { afterEach, describe, expect, it, vi } from 'vitest';
import { shareText } from './share.ts';

afterEach(() => vi.unstubAllGlobals());

const error = (name: string) => Object.assign(new Error(name), { name });

describe('shareText', () => {
  it('支援分享選單就用它', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share });
    expect(await shareText({ text: '蛋' })).toBe('shared');
    expect(share).toHaveBeenCalledWith({ text: '蛋' });
  });

  it('使用者關掉分享選單時不複製', async () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(error('AbortError')), clipboard: { writeText } });
    expect(await shareText({ text: '蛋' })).toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('不支援或開不起來時複製', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await shareText({ text: '蛋' })).toBe('copied');
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(error('NotAllowedError')), clipboard: { writeText } });
    expect(await shareText({ text: '蛋' })).toBe('copied');
  });

  it('連複製都不行', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(error('x')) } });
    expect(await shareText({ text: '蛋' })).toBe('failed');
  });
});
