import { describe, expect, it } from 'vitest';
import { isInAppBrowser, passwordLoginEnabled } from './loginMethods.ts';

describe('passwordLoginEnabled', () => {
  it('正式站的建置：不顯示', () => {
    expect(passwordLoginEnabled({ DEV: false })).toBe(false);
    expect(passwordLoginEnabled({})).toBe(false);
    expect(passwordLoginEnabled({ DEV: false, VITE_ENABLE_PASSWORD_LOGIN: 'false' })).toBe(false);
  });
  it('本機開發與測試站：顯示', () => {
    expect(passwordLoginEnabled({ DEV: true })).toBe(true);
    expect(passwordLoginEnabled({ DEV: false, VITE_ENABLE_PASSWORD_LOGIN: 'true' })).toBe(true);
  });
});

describe('isInAppBrowser', () => {
  it('認得 LINE、Facebook、Instagram', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) AppleWebKit Mobile Safari Line/14.0.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) Mobile [FBAN/FBIOS;FBAV/450.0]')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone) Mobile Instagram 300.0')).toBe(true);
  });
  it('一般的 Safari 與 Chrome 不算', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36')).toBe(false);
  });
});
