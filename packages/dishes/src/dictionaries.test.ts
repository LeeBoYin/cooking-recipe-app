// 一道菜的字典的一致性檢查。資料庫匯入時也會再檢查一次（private.import_dictionaries）。
import { findSharedTerms } from '@zhusha/core';
import { describe, expect, it } from 'vitest';
import { dishes } from './index.ts';

const DICT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('一道菜', () => {
  const byId = new Map(dishes.map((d) => [d.id, d]));

  it('ID 是英文小寫加連字號，而且不重複', () => {
    expect(byId.size).toBe(dishes.length);
    for (const d of dishes) expect(d.id).toMatch(DICT_ID);
  });

  it('名稱與別名不是空的', () => {
    for (const d of dishes) for (const term of [d.name, ...d.aliases]) expect(term.trim(), d.id).not.toBe('');
  });

  it('中文的名稱與別名沒有空白（「涼拌菠菜 韓式」這種是版本的寫法）', () => {
    for (const d of dishes)
      for (const term of [d.name, ...d.aliases]) if (/[㐀-鿿]/.test(term)) expect(term, d.id).not.toMatch(/\s/);
  });

  it('同一個名稱或別名不會出現在兩道菜', () => {
    expect(findSharedTerms(dishes)).toEqual([]);
  });

  it('近親存在、雙向都有寫、不指向自己', () => {
    for (const d of dishes)
      for (const r of d.relativeIds) {
        expect(r, d.id).not.toBe(d.id);
        expect(byId.get(r)?.relativeIds, `${d.id} → ${r}`).toContain(d.id);
      }
  });

  it('淘汰的項目指向存在的替代', () => {
    for (const d of dishes) if (d.replacedBy) expect(byId.has(d.replacedBy), d.id).toBe(true);
  });

  it('時令月份在 1–12', () => {
    for (const d of dishes) for (const m of d.seasonMonths ?? []) expect(m >= 1 && m <= 12, d.id).toBe(true);
  });
});
