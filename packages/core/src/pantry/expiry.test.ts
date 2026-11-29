import { describe, expect, it } from 'vitest';
import { expiryLevel } from './expiry.ts';

// 設定日固定，用到期日決定總效期，再移動「今天」
const on = (today: string, expiresAt: string, setOn: string | null = '2026-01-01') => expiryLevel(expiresAt, setOn, today);

describe('expiryLevel', () => {
  it('沒設期限就沒有分級', () => {
    expect(expiryLevel(null, null, '2026-01-01')).toBeNull();
    expect(expiryLevel(undefined, '2026-01-01', '2026-01-01')).toBeNull();
  });

  it('短效期（3 天）：到期前 1 天盡快使用、當天即將到期', () => {
    expect(on('2026-01-02', '2026-01-04')).toBeNull(); // 剩 2 天，25% 是 0.75，下限 1
    expect(on('2026-01-03', '2026-01-04')).toBe('soon');
    expect(on('2026-01-04', '2026-01-04')).toBe('urgent');
  });

  it('一週：剩 2 天還沒有，剩 1 天盡快使用', () => {
    expect(on('2026-01-06', '2026-01-08')).toBeNull(); // 25% = 1.75
    expect(on('2026-01-07', '2026-01-08')).toBe('soon');
  });

  it('剛好在比例的界線上算進去', () => {
    // 總效期 40 天：25% = 10、10% = 4
    expect(on('2026-01-30', '2026-02-10')).toBeNull(); // 剩 11
    expect(on('2026-01-31', '2026-02-10')).toBe('soon'); // 剩 10
    expect(on('2026-02-05', '2026-02-10')).toBe('soon'); // 剩 5
    expect(on('2026-02-06', '2026-02-10')).toBe('urgent'); // 剩 4
  });

  it('長效期（兩年）：上限 30 天與 7 天', () => {
    expect(on('2027-12-01', '2028-01-01')).toBeNull(); // 剩 31
    expect(on('2027-12-02', '2028-01-01')).toBe('soon'); // 剩 30
    expect(on('2027-12-24', '2028-01-01')).toBe('soon'); // 剩 8
    expect(on('2027-12-25', '2028-01-01')).toBe('urgent'); // 剩 7
  });

  it('到期當天是即將到期，隔天是已過期', () => {
    expect(on('2026-07-01', '2026-07-01')).toBe('urgent');
    expect(on('2026-07-02', '2026-07-01')).toBe('expired');
  });

  it('設定當天就到期、或設定時已經過期', () => {
    expect(on('2026-01-01', '2026-01-01')).toBe('urgent');
    expect(on('2026-01-01', '2025-12-31')).toBe('expired');
  });

  it('沒有設定日時只用下限', () => {
    expect(on('2026-01-08', '2026-01-10', null)).toBeNull();
    expect(on('2026-01-09', '2026-01-10', null)).toBe('soon');
    expect(on('2026-01-10', '2026-01-10', null)).toBe('urgent');
    expect(on('2026-01-11', '2026-01-10', null)).toBe('expired');
  });
});
