import { describe, expect, it } from 'vitest';
import { screenOf } from './ScreenTracker.tsx';

describe('screenOf', () => {
  it('路徑對應固定的畫面代碼，沒列到的算 other', () => {
    expect(screenOf('/')).toBe('home');
    expect(screenOf('/me/')).toBe('me');
    expect(screenOf('/dishes')).toBe('mine');
    expect(screenOf('/wishes')).toBe('wishes');
    expect(screenOf('/settings')).toBe('settings');
    expect(screenOf('/trash')).toBe('trash');
    expect(screenOf('/drafts')).toBe('drafts');
    expect(screenOf('/friends')).toBe('friends');
    expect(screenOf('/friend-link')).toBe('friends');
    expect(screenOf('/blocks')).toBe('friends');
    expect(screenOf('/invite-friends')).toBe('friends');
    expect(screenOf('/friend/abc-_123')).toBe('friends');
    expect(screenOf('/record')).toBe('record');
    expect(screenOf('/record/0190-abc')).toBe('record');
    expect(screenOf('/record/0190-abc/write')).toBe('record');
    expect(screenOf('/cook/0190-abc')).toBe('cook');
    expect(screenOf('/history/0190-abc')).toBe('history');
    expect(screenOf('/share')).toBe('share');
    expect(screenOf('/nowhere')).toBe('other');
  });
});
