import { describe, expect, it } from 'vitest';
import { inviteUrl, toInviteError } from './invite.ts';

describe('toInviteError', () => {
  it('認得後端回的錯誤代碼', () => {
    expect(toInviteError({ error: 'invite_expired' })).toBe('invite_expired');
    expect(toInviteError({ error: 'code_locked', lockedUntil: 'x' })).toBe('code_locked');
    expect(toInviteError({ error: 'invalid_code' })).toBe('invalid_code');
  });
  it('沒見過的、格式不對的都算 unknown', () => {
    expect(toInviteError({ error: 'server_error' })).toBe('unknown');
    expect(toInviteError(null)).toBe('unknown');
    expect(toInviteError('invalid_invite')).toBe('unknown');
  });
});

describe('inviteUrl', () => {
  it('帶 openExternalBrowser，讓 LINE 用手機的瀏覽器打開', () => {
    expect(inviteUrl('https://x.test', 'abc-_123')).toBe('https://x.test/invite/abc-_123?openExternalBrowser=1');
  });
});
