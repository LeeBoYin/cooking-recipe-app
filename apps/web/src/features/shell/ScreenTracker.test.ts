import { describe, expect, it } from 'vitest';
import { screenOf } from './ScreenTracker.tsx';

describe('screenOf', () => {
  it('路徑對應固定的畫面代碼，沒列到的算 other', () => {
    expect(screenOf('/')).toBe('home');
    expect(screenOf('/me/')).toBe('me');
    expect(screenOf('/nowhere')).toBe('other');
  });
});
