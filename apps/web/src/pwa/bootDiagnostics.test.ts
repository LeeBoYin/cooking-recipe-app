import { describe, expect, it } from 'vitest';
import {
  RECOVER_COOLDOWN_MS,
  RECOVER_GUARD_KEY,
  UPDATE_FLAG_TTL_MS,
  claimRecovery,
  describeBootReport,
  parseBootReport,
  pathOnly,
  wasUpdateRequested,
} from './bootDiagnostics.ts';

function memory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('claimRecovery', () => {
  it('第一次可以，冷卻時間內不行，之後又可以', () => {
    const s = memory();
    expect(claimRecovery(s, 1000)).toBe(true);
    expect(claimRecovery(s, 1000 + RECOVER_COOLDOWN_MS - 1)).toBe(false);
    expect(claimRecovery(s, 1000 + RECOVER_COOLDOWN_MS)).toBe(true);
    expect(s.data.get(RECOVER_GUARD_KEY)).toBe(String(1000 + RECOVER_COOLDOWN_MS));
  });
  it('存不了的環境不自動重新載入（避免無限循環）', () => {
    expect(claimRecovery(null, 1)).toBe(false);
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => undefined, removeItem: () => undefined };
    expect(claimRecovery(broken, 1)).toBe(false);
  });
});

describe('wasUpdateRequested', () => {
  it('TTL 內才算', () => {
    expect(wasUpdateRequested(String(1000), 1000 + UPDATE_FLAG_TTL_MS)).toBe(true);
    expect(wasUpdateRequested(String(1000), 1001 + UPDATE_FLAG_TTL_MS)).toBe(false);
    expect(wasUpdateRequested(null, 1000)).toBe(false);
    expect(wasUpdateRequested('abc', 1000)).toBe(false);
  });
});

describe('parseBootReport / describeBootReport', () => {
  it('壞資料回 null', () => {
    expect(parseBootReport(null)).toBeNull();
    expect(parseBootReport('{')).toBeNull();
    expect(parseBootReport('{"reason":"x"}')).toBeNull();
  });
  it('整理成錯誤回報的種類與位置（只含代號與檔名）', () => {
    const r = parseBootReport(
      JSON.stringify({ reason: 'stalled', elapsedSec: 12.4, hasController: true, afterUpdate: true, failed: ['https://a.b/assets/index-abc.js?x=1'] }),
    );
    expect(r).toEqual({ reason: 'stalled', elapsedSec: 12, hasController: true, afterUpdate: true, failed: ['/assets/index-abc.js'] });
    const d = describeBootReport(r!);
    expect(d.kind).toBe('boot_stalled');
    expect(d.location).toBe('t_lt30 sw_1 upd_1 f_index-abc.js');
    expect(d.location.length).toBeLessThanOrEqual(100);
  });
  it('沒有失敗的檔案、自動復原', () => {
    const d = describeBootReport({ reason: 'recovered', elapsedSec: 2, hasController: false, afterUpdate: false, failed: [] });
    expect(d).toEqual({ kind: 'boot_load_recovered', location: 't_lt10 sw_0 upd_0 f_none' });
  });
});

describe('pathOnly', () => {
  it('去掉網域與查詢字串', () => {
    expect(pathOnly('https://tsu-siann.today/assets/x.js?v=1')).toBe('/assets/x.js');
  });
});
