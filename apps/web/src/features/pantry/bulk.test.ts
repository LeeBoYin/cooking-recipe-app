import { describe, expect, it } from 'vitest';
import type { PantryItem } from '../../data/pantry.ts';
import { allFlagged, flagPlan, removePlan, shoppingPlan } from './bulk.ts';

const item = (id: string, patch: Partial<PantryItem> = {}) =>
  ({ id, ingredient_id: null, raw_name: id, want_to_use_soon: false, running_low: false, ...patch }) as PantryItem;
const many = (n: number) => Array.from({ length: n }, (_, i) => item(`i${i}`));

describe('flagPlan', () => {
  it('有一樣還沒標就全部標上；只改原本沒有的，復原改回去', () => {
    const p = flagPlan([item('a', { running_low: true }), item('b')], 'running_low');
    expect(p).toMatchObject({ value: true, action: 'running_low', count: 1 });
    expect(p.apply).toEqual([{ add: [], update: [{ id: 'b', running_low: true }] }]);
    expect(p.undo).toEqual([{ add: [], update: [{ id: 'b', running_low: false }] }]);
  });
  it('全部都有才是取消', () => {
    const selected = [item('a', { want_to_use_soon: true }), item('b', { want_to_use_soon: true })];
    expect(allFlagged(selected, 'want_to_use_soon')).toBe(true);
    const p = flagPlan(selected, 'want_to_use_soon');
    expect(p).toMatchObject({ value: false, action: 'clear_use_soon', count: 2 });
    expect(p.undo[0]?.update).toEqual([{ id: 'a', want_to_use_soon: true }, { id: 'b', want_to_use_soon: true }]);
  });
  it('什麼都沒選不算全部都有', () => {
    expect(allFlagged([], 'running_low')).toBe(false);
  });
  it('超過 100 樣分批', () => {
    expect(flagPlan(many(201), 'running_low').apply.map((c) => c.update.length)).toEqual([100, 100, 1]);
  });
});

describe('shoppingPlan', () => {
  it('帶食材的 ID；清單上有的與重複的跳過', () => {
    let n = 0;
    const p = shoppingPlan(
      [item('1', { ingredient_id: 'milk', raw_name: '鮮奶' }), item('2', { raw_name: '辣醬' }), item('3', { raw_name: '辣醬' }), item('4', { raw_name: '米' })],
      [{ ingredient_id: 'milk', raw_name: '牛奶' }],
      () => `s${++n}`,
    );
    expect(p.apply).toEqual([{ add: [], update: [], shopping: [
      { id: 's1', raw_name: '辣醬', ingredient_id: null, pantry_item_id: '2' },
      { id: 's2', raw_name: '米', ingredient_id: null, pantry_item_id: '4' },
    ] }]);
    expect(p.added).toEqual(['s1', 's2']);
    expect(p.skipped).toBe(2);
  });
  it('全部都在清單上就什麼都不送', () => {
    const p = shoppingPlan([item('米')], [{ ingredient_id: null, raw_name: '米' }]);
    expect(p).toMatchObject({ apply: [], added: [], skipped: 1 });
  });
});

describe('removePlan', () => {
  it('移除與復原都一次最多 100 樣', () => {
    const p = removePlan(many(101));
    expect(p.apply.map((c) => c.remove?.length)).toEqual([100, 1]);
    expect(p.undo.map((ids) => ids.length)).toEqual([100, 1]);
  });
});
