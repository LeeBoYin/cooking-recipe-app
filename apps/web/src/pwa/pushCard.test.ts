import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissPushCard, isPushCardDismissed, pushCardKind } from './pushCard.ts';

describe('推播提示卡', () => {
  it('三種狀態顯示、on 與 unsupported 不顯示', () => {
    expect(pushCardKind('off', false)).toBe('off');
    expect(pushCardKind('needs_install', false)).toBe('needs_install');
    expect(pushCardKind('blocked', false)).toBe('blocked');
    expect(pushCardKind('on', false)).toBeNull();
    expect(pushCardKind('unsupported', false)).toBeNull();
    expect(pushCardKind(null, false)).toBeNull();
  });
  it('關掉過就不顯示', () => {
    expect(pushCardKind('off', true)).toBeNull();
    expect(pushCardKind('blocked', true)).toBeNull();
  });
});

describe('關掉的記錄', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('記在這支手機', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    expect(isPushCardDismissed()).toBe(false);
    dismissPushCard();
    expect(isPushCardDismissed()).toBe(true);
  });
  it('localStorage 不能用時不出錯', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } });
    expect(isPushCardDismissed()).toBe(false);
    expect(() => dismissPushCard()).not.toThrow();
  });
});
