import { describe, expect, it } from 'vitest';
import { promptKind } from './promptKind.ts';

const base = { phone: true, standalone: false, installedBefore: false, push: 'off' as const, granted: false };

describe('promptKind', () => {
  it('還沒安裝的手機提安裝', () => {
    expect(promptKind(base)).toBe('install');
    expect(promptKind({ ...base, push: 'needs_install' })).toBe('install');
  });
  it('電腦的瀏覽器、裝過的 Android 不提', () => {
    expect(promptKind({ ...base, phone: false })).toBeNull();
    expect(promptKind({ ...base, installedBefore: true })).toBeNull();
  });
  it('裝好了、通知沒開才提通知', () => {
    expect(promptKind({ ...base, standalone: true })).toBe('push');
    expect(promptKind({ ...base, standalone: true, push: 'on' })).toBeNull();
    expect(promptKind({ ...base, standalone: true, push: 'blocked' })).toBeNull();
    expect(promptKind({ ...base, standalone: true, push: 'unsupported' })).toBeNull();
  });
  it('已經允許過又自己關掉的不提', () => {
    expect(promptKind({ ...base, standalone: true, granted: true })).toBeNull();
  });
});
