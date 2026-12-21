import { describe, expect, it } from 'vitest';
import { AWAY_MS, OVERDUE_MS, PUSH_GRACE_MS, readSince, shouldAutoUpdate, shouldPrompt } from './appUpdate.ts';

describe('回來時要不要自動換新版', () => {
  const ok = { ready: true, awayMs: AWAY_MS, online: true, editing: false, sincePushMs: Infinity };

  it('有新版、離開夠久、沒有在寫東西才換', () => {
    expect(shouldAutoUpdate(ok)).toBe(true);
  });

  it.each([
    ['沒有新版', { ready: false }],
    ['只離開一下（選照片、開相機）', { awayMs: AWAY_MS - 1 }],
    ['沒有網路', { online: false }],
    ['正在寫、還沒儲存', { editing: true }],
    ['剛點推播打開', { sincePushMs: PUSH_GRACE_MS - 1 }],
  ])('%s：不換', (_name, change) => {
    expect(shouldAutoUpdate({ ...ok, ...change })).toBe(false);
  });
});

describe('要不要顯示提示', () => {
  it('等滿 24 小時才顯示', () => {
    expect(shouldPrompt({ ready: true, takenOver: false, since: 1000 }, 1000 + OVERDUE_MS - 1)).toBe(false);
    expect(shouldPrompt({ ready: true, takenOver: false, since: 1000 }, 1000 + OVERDUE_MS)).toBe(true);
  });

  it('沒有新版就不顯示', () => {
    expect(shouldPrompt({ ready: false, takenOver: false, since: null }, Date.now())).toBe(false);
  });

  it('別的分頁已經換成新版、這一頁還沒重新載入：馬上顯示', () => {
    expect(shouldPrompt({ ready: true, takenOver: true, since: 1000 }, 1000)).toBe(true);
  });
});

describe('從什麼時候開始等', () => {
  it('手機上有記就接著算', () => {
    expect(readSince('500', 1000)).toBe(500);
  });

  it.each([null, '', 'abc', '-5', '2000'])('沒有、壞掉或在未來（%s）就從現在算', (raw) => {
    expect(readSince(raw, 1000)).toBe(1000);
  });
});
