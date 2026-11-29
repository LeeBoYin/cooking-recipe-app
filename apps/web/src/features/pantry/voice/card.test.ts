import { describe, expect, it } from 'vitest';
import type { PantryProposal } from '@zhusha/core';
import type { PantryItem } from '../../../data/pantry.ts';
import { changeCount, editUpdate, lowRows, pruneProposal, stillThereCandidate, toChanges, toCurrent } from './card.ts';

const TODAY = '2026-11-29';
const item = (id: string, ingredient_id: string | null, raw_name: string, patch: Partial<PantryItem> = {}): PantryItem =>
  ({
    id, ingredient_id, raw_name, zone: 'fridge', added_on: '2026-11-20', want_to_use_soon: false, running_low: false,
    expires_at: null, still_there_asked_on: null, ...patch,
  }) as PantryItem;

const milk = item('m', 'milk', '牛奶');
const cabbage = item('c', 'cabbage', '高麗菜', { added_on: '2026-11-08' });
const proposal = (patch: Partial<PantryProposal> = {}): PantryProposal => ({ add: [], update: [], remove: [], shopping: [], ...patch });
const add = (name: string, ingredient_id: string | null, running_low = false) => ({
  name, ingredient_id, zone: null, want_to_use_soon: false, running_low, expires_at: null,
});

describe('stillThereCandidate', () => {
  it('冷藏的生鮮、超過 14 天、挑放最久的一樣', () => {
    const older = item('o', 'milk', '牛奶', { added_on: '2026-11-01' });
    expect(stillThereCandidate([cabbage, older, milk], TODAY)?.id).toBe('o');
  });
  it('剛好 14 天、不是冷藏、不是生鮮、沒對到字典的都不問', () => {
    const items = [
      item('1', 'cabbage', '高麗菜', { added_on: '2026-11-15' }),
      item('2', 'cabbage', '高麗菜', { added_on: '2026-11-01', zone: 'freezer' }),
      item('3', 'soy-sauce', '醬油', { added_on: '2026-11-01' }),
      item('4', null, '神秘醬', { added_on: '2026-11-01' }),
    ];
    expect(stillThereCandidate(items, TODAY)).toBeUndefined();
  });
  it('30 天內問過的不問，過了再問', () => {
    expect(stillThereCandidate([{ ...cabbage, still_there_asked_on: '2026-10-30' }], TODAY)).toBeUndefined();
    expect(stillThereCandidate([{ ...cabbage, still_there_asked_on: '2026-10-29' }], TODAY)?.id).toBe('c');
  });
});

describe('整理卡', () => {
  it('送出去的清單最多 300 樣，名稱用字典的', () => {
    const many = Array.from({ length: 301 }, (_, i) => item(`i${i}`, null, `自訂${i}`));
    expect(toCurrent(many)).toHaveLength(300);
    expect(toCurrent([item('x', 'milk', '鮮奶')])[0]?.name).toBe('牛奶');
  });

  it('已經不在廚房的修改與移除不列', () => {
    const p = proposal({ update: [{ id: 'm', running_low: true }, { id: 'gone', running_low: true }], remove: [{ id: 'gone' }] });
    expect(pruneProposal(p, [milk])).toEqual(proposal({ update: [{ id: 'm', running_low: true }] }));
  });

  it('改一列修改：只留和原本不一樣的；「又買了」留著旗標與快用完了', () => {
    expect(editUpdate(milk, { id: 'm', want_to_use_soon: true }, { zone: 'freezer' })).toEqual({ id: 'm', zone: 'freezer', want_to_use_soon: true });
    expect(editUpdate(milk, { id: 'm', want_to_use_soon: true }, { want_to_use_soon: false })).toEqual({ id: 'm' });
    const rebought = { id: 'm', restock: true, running_low: false } as const;
    expect(editUpdate(milk, rebought, { zone: 'freezer' })).toEqual({ ...rebought, zone: 'freezer' });
    expect(editUpdate({ ...milk, running_low: true }, rebought, { running_low: true })).toEqual({ ...rebought, running_low: true });
    expect(editUpdate(milk, { id: 'm', expires_at: '2026-12-01' }, { expires_at: null })).toEqual({ id: 'm' });
  });

  it('套用：取消勾選與沒有要改的列不送；新增帶預設的放哪裡；同一列同一個 id', () => {
    const p = proposal({
      add: [add('豆腐', 'tofu'), add('紅藜', null)],
      update: [{ id: 'm' }, { id: 'c', want_to_use_soon: true }],
      remove: [{ id: 'm' }],
      shopping: [{ name: '衛生紙', ingredient_id: null, note: null }],
    });
    let n = 0;
    const ids = new Map<string, string>();
    const idFor = (k: string) => ids.get(k) ?? ids.set(k, `id${++n}`).get(k)!;
    const { changes: c, counts } = toChanges(p, new Set(['add:紅藜', 'remove:m']), [milk, cabbage], { tofu: 'freezer' }, idFor);
    expect(c.add).toEqual([{ id: 'id1', raw_name: '豆腐', ingredient_id: 'tofu', zone: 'freezer', want_to_use_soon: false, running_low: false, expires_at: null }]);
    expect(c.update).toEqual([{ id: 'c', want_to_use_soon: true }]);
    expect(c.remove).toEqual([]);
    expect(c.shopping).toEqual([{ id: 'id2', raw_name: '衛生紙', ingredient_id: null, note: null }]);
    expect(changeCount(counts)).toBe(3);
    expect(toChanges(p, new Set(['add:紅藜']), [milk, cabbage], {}, idFor).changes.add[0]?.id).toBe('id1');
  });

  it('又買了：有字典的走新增（加入日期更新），其他欄位另外修改', () => {
    const custom = item('x', null, '神秘醬', { zone: 'seasoning', running_low: true });
    const p = proposal({
      update: [
        { id: 'm', restock: true, running_low: false },
        { id: 'c', restock: true, running_low: false, zone: 'freezer', expires_at: '2026-12-10' },
        { id: 'x', restock: true, running_low: false },
      ],
    });
    const { changes, counts } = toChanges(p, new Set(), [milk, cabbage, custom], {}, (k) => `new-${k}`);
    expect(changes.add).toEqual([
      { id: 'new-update:m', raw_name: '牛奶', ingredient_id: 'milk', zone: 'fridge', running_low: false },
      { id: 'new-update:c', raw_name: '高麗菜', ingredient_id: 'cabbage', zone: 'freezer', running_low: false },
    ]);
    expect(changes.update).toEqual([{ id: 'c', zone: 'freezer', expires_at: '2026-12-10' }, { id: 'x', running_low: false }]);
    expect(counts).toEqual({ adds: 0, updates: 3, removes: 0, shopping: 0 });
  });
});

describe('lowRows（快用完了順便加到購物清單）', () => {
  const idFor = (k: string) => `new-${k}`;
  const low = item('l', 'egg', '雞蛋', { running_low: true });
  const p = proposal({
    add: [add('紅藜', null, true), add('豆腐', 'tofu')],
    update: [{ id: 'm', running_low: true }, { id: 'l', running_low: true }, { id: 'c', want_to_use_soon: true }],
  });

  it('只列剛變成快用完了的（新增的與修改的），帶食材 ID', () => {
    expect(lowRows(p, new Set(), [milk, cabbage, low], [], idFor)).toEqual([
      { id: 'new-low:new-add:紅藜', raw_name: '紅藜', ingredient_id: null, pantry_item_id: 'new-add:紅藜' },
      { id: 'new-low:m', raw_name: '牛奶', ingredient_id: 'milk', pantry_item_id: 'm' },
    ]);
  });

  it('取消勾選的列、清單上已經有的、大廚已經列進購物清單的都不列', () => {
    expect(lowRows(p, new Set(['add:紅藜']), [milk, cabbage, low], [{ ingredient_id: 'milk', raw_name: '牛奶' }], idFor)).toEqual([]);
    const asked = { ...p, shopping: [{ name: '牛奶', ingredient_id: 'milk', note: null }] };
    expect(lowRows(asked, new Set(['add:紅藜', 'shopping:牛奶']), [milk, cabbage, low], [], idFor)).toEqual([]);
  });

  it('跟著整理卡一起送；取消勾選就不送', () => {
    const rows = lowRows(p, new Set(), [milk, cabbage, low], [], idFor);
    const all = toChanges(p, new Set(), [milk, cabbage, low], {}, idFor, rows);
    expect(all.changes.shopping.map((s) => s.pantry_item_id)).toEqual(['new-add:紅藜', 'm']);
    expect(all.changes.add[0]?.id).toBe('new-add:紅藜');
    expect(all.counts.shopping).toBe(2);
    expect(toChanges(p, new Set(['low:m']), [milk, cabbage, low], {}, idFor, rows).counts.shopping).toBe(1);
  });
});
