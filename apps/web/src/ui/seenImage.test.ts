import { describe, expect, it } from 'vitest';
import { markImageSeen, seenImageAttrs } from './seenImage.ts';

describe('seenImageAttrs', () => {
  it('第一次載入：預設 lazy、非同步解碼', () => {
    expect(seenImageAttrs('https://x/new-1.webp')).toEqual({ loading: 'lazy', decoding: 'async' });
  });
  it('lazy=false：第一次載入也立刻載入，仍是非同步解碼', () => {
    expect(seenImageAttrs('https://x/new-2.webp', false)).toEqual({ loading: 'eager', decoding: 'async' });
  });
  it('載過的網址：不管 lazy，都立刻載入、同步解碼', () => {
    markImageSeen('https://x/seen.webp');
    expect(seenImageAttrs('https://x/seen.webp')).toEqual({ loading: 'eager', decoding: 'sync' });
    expect(seenImageAttrs('https://x/seen.webp', false)).toEqual({ loading: 'eager', decoding: 'sync' });
  });
  it('沒有網址：當成沒載過', () => {
    expect(seenImageAttrs(undefined)).toEqual({ loading: 'lazy', decoding: 'async' });
  });
});
