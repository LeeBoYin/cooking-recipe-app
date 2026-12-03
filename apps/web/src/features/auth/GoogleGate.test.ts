import { describe, expect, it } from 'vitest';
import { gateState } from './GoogleGate.tsx';

describe('gateState', () => {
  it('確認過的帳號：結果出來前放行，network 照常放行，只有 no_invite 擋下', () => {
    expect(gateState(null, true)).toBe('pass');
    expect(gateState('ready', true)).toBe('pass');
    expect(gateState('network', true)).toBe('pass');
    expect(gateState('no_invite', true)).toBe('block');
  });
  it('第一次登入：等確認，失敗都擋下', () => {
    expect(gateState(null, false)).toBe('wait');
    expect(gateState('ready', false)).toBe('pass');
    expect(gateState('network', false)).toBe('block');
    expect(gateState('no_invite', false)).toBe('block');
  });
});
