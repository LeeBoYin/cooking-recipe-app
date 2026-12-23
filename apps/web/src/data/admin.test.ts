import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, blockedRate, inviteUrl, isConsoleHardCap, toAdminError, usageMonths, type AiProtection } from './admin.ts';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('./supabase.ts', () => ({ supabase: () => ({ functions: { invoke } }) }));

const DEFAULT_PROTECTION: AiProtection = {
  schemaVersion: 1,
  perMinute: 6,
  perHour: 60,
  fairUse: { free: { dailyUsd: 1.5, monthlyUsd: 5 }, plus: { dailyUsd: 3, monthlyUsd: 10 } },
  anomaly: { rateBlockAlerts: 10, repeatedInputCount: 10, oversizedStreak: 10, oversizedRatio: 0.95, burstCalls: 20, burstDevices: 3, burstWindowMinutes: 10 },
  consoleHardCapUsd: 20,
};

describe('admin 連結與錯誤', () => {
  it('邀請連結的格式：帶 openExternalBrowser，讓 LINE 用手機的瀏覽器打開', () => {
    expect(inviteUrl('https://x.test', 'abc-_123')).toBe('https://x.test/invite/abc-_123?openExternalBrowser=1');
  });

  it('錯誤代號：認得的照原樣，沒見過的當 server_error', () => {
    expect(toAdminError({ error: 'invite_capacity' })).toBe('invite_capacity');
    expect(toAdminError({ error: 'weird' })).toBe('server_error');
    expect(toAdminError(null)).toBe('server_error');
  });
});

describe('AI 用量頁的小工具', () => {
  it('月份清單：本月加前 12 個月，跨年也對', () => {
    const months = usageMonths(new Date('2026-02-10T00:00:00Z'));
    expect(months).toHaveLength(13);
    expect(months[0]).toBe('2026-02');
    expect(months[1]).toBe('2026-01');
    expect(months[2]).toBe('2025-12');
    expect(months[12]).toBe('2025-02');
  });

  it('被擋下的比率：沒有檢查結果的任務是 null', () => {
    expect(blockedRate({ passed: 0, rewritten: 0, blocked: 0 })).toBeNull();
    expect(blockedRate({ passed: 6, rewritten: 3, blocked: 1 })).toBe(0.1);
  });
});

describe('Console 硬上限', () => {
  afterEach(() => invoke.mockReset());

  it('儲存時只換硬上限，不顯示的數值照資料庫現在的值原樣送回', async () => {
    invoke.mockResolvedValueOnce({ data: { data: { protection: DEFAULT_PROTECTION } }, error: null });
    invoke.mockResolvedValueOnce({ data: { data: null }, error: null });
    await adminApi.updateConsoleHardCap(35);
    expect(invoke.mock.calls.map((c) => c[1].body)).toEqual([
      { action: 'get_ai_protection' },
      { action: 'update_ai_protection', protection: { ...DEFAULT_PROTECTION, consoleHardCapUsd: 35 } },
    ]);
  });

  it('讀不到現在的數值就不送出修改', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: new Error('offline') });
    await expect(adminApi.updateConsoleHardCap(35)).rejects.toThrow('network');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('範圍和資料庫一樣', () => {
    expect(isConsoleHardCap(0)).toBe(true);
    expect(isConsoleHardCap(100000)).toBe(true);
    expect(isConsoleHardCap(-1)).toBe(false);
    expect(isConsoleHardCap(100001)).toBe(false);
    expect(isConsoleHardCap(Number.NaN)).toBe(false);
  });
});
