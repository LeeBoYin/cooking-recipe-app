import { describe, expect, it } from 'vitest';
import { resolveLink, toLinkError } from './links.ts';

describe('toLinkError', () => {
  it('認得後端的錯誤碼', () => {
    expect(toLinkError({ error: 'invalid_url' }).code).toBe('invalid_url');
    expect(toLinkError({ error: 'invalid_input' }).code).toBe('invalid_url');
    expect(toLinkError({ error: 'rate_limited' }).code).toBe('rate_limited');
  });
  it('沒見過的、沒有內容的都算 unknown', () => {
    expect(toLinkError({ error: 'server_error' }).code).toBe('unknown');
    expect(toLinkError(null).code).toBe('unknown');
  });
});

describe('resolveLink', () => {
  it('不是網址就不打後端', async () => {
    await expect(resolveLink('紅燒肉')).rejects.toMatchObject({ code: 'invalid_url' });
  });
});
