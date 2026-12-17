import { describe, expect, it } from 'vitest';
import '../../i18n/admin.ts';
import type { PerfCell } from '../../data/admin.ts';
import { perfText, versionRows, worsePercent } from './perf.ts';

const cell = (p75: number, count = 50): PerfCell => ({ p75, count, rating: 'good' });

describe('perfText', () => {
  it('1 秒以上寫秒，不到寫毫秒，位移沒有單位', () => {
    expect(perfText('lcp', 2345)).toBe('2.3 秒');
    expect(perfText('nav', 999.6)).toBe('1.0 秒');
    expect(perfText('inp', 87.5)).toBe('88 毫秒');
    expect(perfText('cls', 0.1234)).toBe('0.123');
  });
});

describe('worsePercent', () => {
  it('變差超過 20% 才標', () => {
    expect(worsePercent('lcp', cell(1250), cell(1000))).toBe(25);
    expect(worsePercent('lcp', cell(1200), cell(1000))).toBeNull();
    expect(worsePercent('lcp', cell(500), cell(1000))).toBeNull();
  });
  it('任何一邊筆數不夠、或沒有上一版就不比', () => {
    expect(worsePercent('lcp', cell(2000, 19), cell(1000))).toBeNull();
    expect(worsePercent('lcp', cell(2000), cell(1000, 19))).toBeNull();
    expect(worsePercent('lcp', cell(2000), undefined)).toBeNull();
  });
  it('位移很小的差別不算', () => {
    expect(worsePercent('cls', cell(0.004), cell(0.001))).toBeNull();
    expect(worsePercent('cls', cell(0.1), cell(0.05))).toBe(100);
    expect(worsePercent('cls', cell(0.05), cell(0))).not.toBeNull();
  });
});

describe('versionRows', () => {
  it('每一列和下面那一列（上一版）比', () => {
    const v = (build_id: string, p75: number) => ({ build_id, first_at: '2026-12-17T00:00:00Z', count: 50, metrics: { nav: cell(p75) } });
    const rows = versionRows([v('b', 900), v('a', 600)]);
    expect(rows.map((r) => r.cells.find((c) => c.metric === 'nav')?.worse)).toEqual([50, null]);
  });
});
