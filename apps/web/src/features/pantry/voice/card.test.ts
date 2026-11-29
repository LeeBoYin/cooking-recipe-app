import { describe, expect, it } from 'vitest';
import type { PantryProposal } from '@zhusha/core';
import type { PantryItem } from '../../../data/pantry.ts';
import type { ShoppingItem } from '../../../data/shopping.ts';
import { autoShopping, changeCount, dropAuto, editUpdate, pruneProposal, rowKey, stillThereCandidate, toChanges, toCurrent } from './card.ts';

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

  it('快用完了的列自動加購物清單；清單上有或整理卡已經列了就不重複', () => {
    const p = proposal({ add: [add('豆腐', 'tofu', true)], update: [{ id: 'm', running_low: true }] });
    expect(autoShopping(p, new Set(), [milk], []).map((a) => a.name)).toEqual(['牛奶', '豆腐']);
    expect(autoShopping(p, new Set([rowKey.update({ id: 'm' })]), [milk], []).map((a) => a.name)).toEqual(['豆腐']);
    const onList = [{ ingredient_id: 'milk', raw_name: '牛奶' } as ShoppingItem];
    expect(autoShopping(p, new Set(), [milk], onList).map((a) => a.name)).toEqual(['豆腐']);
    const explicit = { ...p, shopping: [{ name: '牛奶', ingredient_id: 'milk', note: '兩瓶' }] };
    expect(autoShopping(explicit, new Set(), [milk], []).map((a) => a.name)).toEqual(['豆腐']);
    expect(autoShopping(explicit, new Set([rowKey.shopping({ name: '牛奶' })]), [milk], []).map((a) => a.name)).toEqual(['牛奶', '豆腐']);
  });

  it('取消自動那一列：來源只有這件事就整列取消，否則只拿掉快用完了', () => {
    const only = proposal({ update: [{ id: 'm', running_low: true }] });
    expect([...dropAuto(only, new Set(), 'update:m').unchecked]).toEqual(['update:m']);
    const more = proposal({ update: [{ id: 'm', running_low: true, zone: 'freezer' }], add: [add('豆腐', 'tofu', true)] });
    expect(dropAuto(more, new Set(), 'update:m').proposal.update).toEqual([{ id: 'm', zone: 'freezer' }]);
    expect(dropAuto(more, new Set(), 'add:豆腐').proposal.add[0]?.running_low).toBe(false);
    const rebought = proposal({ update: [{ id: 'm', restock: true, running_low: true }] });
    expect(dropAuto(rebought, new Set(), 'update:m').proposal.update).toEqual([{ id: 'm', restock: true, running_low: false }]);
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
