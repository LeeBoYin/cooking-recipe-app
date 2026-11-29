import { describe, expect, test } from 'vitest';
import { lowShopping, withShopping, type LowChange } from './runningLow.ts';

const change = (id: string, ingredient_id: string | null, was: boolean, now: boolean, raw_name = id): LowChange => ({
  id, raw_name, ingredient_id, was, now,
});
const ids = () => {
  let n = 0;
  return () => `s${++n}`;
};

describe('lowShopping', () => {
  test('只算從「沒有」變成「快用完了」的', () => {
    const plan = lowShopping(
      [change('a', 'soy-sauce', false, true, '醬油'), change('b', 'egg', true, true), change('c', 'milk', true, false), change('d', 'rice', false, false)],
      [],
      ids(),
    );
    expect(plan?.shopping).toEqual([{ id: 's1', raw_name: '醬油', ingredient_id: 'soy-sauce', pantry_item_id: 'a' }]);
    expect(plan?.added.map((a) => a.id)).toEqual(['a']);
  });

  test('沒有任何一樣剛變成快用完了：null（取消快用完了不動清單）', () => {
    expect(lowShopping([change('a', 'egg', true, false), change('b', 'milk', true, true)], [])).toBeNull();
    expect(lowShopping([], [])).toBeNull();
  });

  test('清單上已經有的跳過（字典比 ID、自訂名稱比名稱）', () => {
    const plan = lowShopping(
      [change('a', 'soy-sauce', false, true), change('b', null, false, true, '阿嬤的辣醬'), change('c', 'egg', false, true)],
      [{ ingredient_id: 'soy-sauce', raw_name: '醬油' }, { ingredient_id: null, raw_name: ' 阿嬤的辣醬 ' }],
      ids(),
    );
    expect(plan?.added.map((a) => a.id)).toEqual(['c']);
  });

  test('全部都已經在清單上：有算到，但沒有要加的', () => {
    expect(lowShopping([change('a', 'egg', false, true)], [{ ingredient_id: 'egg', raw_name: '雞蛋' }])).toEqual({ shopping: [], added: [] });
  });

  test('同一次兩樣一樣的只加一次', () => {
    expect(lowShopping([change('a', 'egg', false, true), change('b', 'egg', false, true)], [])?.shopping).toHaveLength(1);
  });
});

describe('withShopping', () => {
  const shopping = [
    { id: 's1', raw_name: '蛋', ingredient_id: 'egg', pantry_item_id: 'a' },
    { id: 's2', raw_name: '米', ingredient_id: 'rice', pantry_item_id: 'b' },
  ];

  test('跟著改到那樣食材的那一批（新增或修改）', () => {
    const batches = withShopping([{ add: [], update: [{ id: 'a', running_low: true }] }, { add: [{ id: 'b', raw_name: '米' }], update: [] }], shopping);
    expect(batches.map((b) => b.shopping?.map((s) => s.id))).toEqual([['s1'], ['s2']]);
  });

  test('沒有要加的就原樣', () => {
    const batch = { add: [], update: [{ id: 'z' }] };
    expect(withShopping([batch], shopping)[0]).toBe(batch);
  });
});
