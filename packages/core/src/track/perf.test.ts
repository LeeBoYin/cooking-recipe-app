import { describe, expect, it } from 'vitest';
import { validateBatch } from './events.ts';
import { cleanBuildId, PERF_MAX_BATCH, validatePerfSample, validatePerfSamples } from './perf.ts';

const ID = '01234567-89ab-cdef-0123-456789abcdef';
const lcp = (extra: Record<string, unknown> = {}) => ({ id: ID, metric: 'lcp', value: 1234.6, screen: 'home', source: 'cold', ...extra });
const nav = (extra: Record<string, unknown> = {}) => lcp({ metric: 'nav', source: 'nav', waitMs: 900.4, paintMs: 30, cached: false, ...extra });

describe('validatePerfSample', () => {
  it('合格：毫秒取整數、cls 留四位小數、只留白名單的欄位', () => {
    expect(validatePerfSample(lcp({ url: '/cook/1', network: '4g' }))).toEqual({ id: ID, metric: 'lcp', value: 1235, screen: 'home', source: 'cold', network: '4g' });
    expect(validatePerfSample(lcp({ metric: 'cls', value: 0.123456 }))?.value).toBe(0.1235);
    expect(validatePerfSample(nav())).toMatchObject({ waitMs: 900, paintMs: 30, cached: false });
  });

  it('指標、畫面、來源、網路只能是清單裡的；數值要合理', () => {
    for (const bad of [{ metric: 'x' }, { screen: '/cook/1' }, { source: 'push' }, { network: 'wifi' }, { id: 'abc' }, { value: -1 }, { value: 600_001 }, { value: '1' }, { value: Number.NaN }]) {
      expect(validatePerfSample(lcp(bad))).toBeNull();
    }
    expect(validatePerfSample(null)).toBeNull();
    expect(validatePerfSample([])).toBeNull();
  });

  it('只有換頁與開 App 帶等資料、畫畫面、快取，而且三個都要有', () => {
    expect(validatePerfSample(lcp({ cached: true }))).toBeNull();
    expect(validatePerfSample(nav({ cached: undefined }))).toBeNull();
    expect(validatePerfSample(nav({ waitMs: -5 }))).toBeNull();
  });
});

describe('整批', () => {
  it('不合格的只丟那幾筆，超過上限的丟掉', () => {
    expect(validatePerfSamples([lcp(), 5, lcp({ metric: 'x' })])).toHaveLength(1);
    expect(validatePerfSamples(Array.from({ length: PERF_MAX_BATCH + 3 }, () => lcp()))).toHaveLength(PERF_MAX_BATCH);
    expect(validatePerfSamples('x')).toEqual([]);
  });

  it('量測格式不對不影響事件，也不算進丟掉的事件', () => {
    const base = { appVersion: '0.1.0', platform: 'ios', installed: true, events: [{ name: 'app.open', sessionId: ID, at: '2026-12-17T00:00:00Z' }] };
    const now = Date.parse('2026-12-17T00:00:10Z');
    expect(validateBatch(base, now)).toMatchObject({ dropped: 0, batch: { vitals: [], buildId: '' } });
    const r = validateBatch({ ...base, buildId: 'abc1234', vitals: [lcp(), 'x'] }, now);
    expect(r).toMatchObject({ dropped: 0, batch: { buildId: 'abc1234' } });
    expect(r?.batch.events).toHaveLength(1);
    expect(r?.batch.vitals).toHaveLength(1);
  });

  it('build 只收 commit 的格式', () => {
    expect(cleanBuildId('abc1234')).toBe('abc1234');
    for (const v of ['', 'main', 'abc', 'abc1234; drop', 5, undefined]) expect(cleanBuildId(v)).toBe('');
  });
});
