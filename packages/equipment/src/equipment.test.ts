// 手法與廚具字典的一致性檢查。資料庫匯入時也會再檢查一次參照。
import { findSharedTerms } from '@zhusha/core';
import { describe, expect, it } from 'vitest';
import { EQUIPMENT_CATEGORIES, TECHNIQUE_GROUPS, equipmentTypes, techniques } from './index.ts';

const DICT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe.each([
  ['手法', techniques, 32],
  ['廚具', equipmentTypes, 70],
])('%s', (_label, items, count) => {
  const ids = new Set(items.map((i) => i.id));

  it('數量和 07 一致，ID 格式正確且不重複', () => {
    expect(items).toHaveLength(count);
    expect(ids.size).toBe(count);
    for (const i of items) expect(i.id).toMatch(DICT_ID);
  });

  it('名稱與別名不是空的，也不會出現在兩個項目', () => {
    for (const i of items) for (const term of [i.name, ...i.aliases]) expect(term.trim(), i.id).not.toBe('');
    expect(findSharedTerms(items)).toEqual([]);
  });

  it('淘汰的項目指向存在的替代', () => {
    for (const i of items) if (i.replacedBy) expect(ids).toContain(i.replacedBy);
  });
});

describe('分類', () => {
  it('手法的分組與廚具的分類在清單裡', () => {
    for (const t of techniques) expect(TECHNIQUE_GROUPS, t.id).toContain(t.group);
    for (const e of equipmentTypes) expect(EQUIPMENT_CATEGORIES, e.id).toContain(e.category);
  });
});
