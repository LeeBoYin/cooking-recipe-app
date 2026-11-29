import { describe, expect, it } from 'vitest';
import type { PantryItem } from '../../data/pantry.ts';
import type { ShoppingItem } from '../../data/shopping.ts';
import {
  applySort, chunks, draftRows, listText, newShoppingItems, putBack, renameItem, reorderPatches, restoreItems,
  stockBatches, stockZone,
} from './model.ts';

const shop = (id: string, raw_name: string, ingredient_id: string | null = null, note: string | null = null) =>
  ({ id, raw_name, ingredient_id, note }) as ShoppingItem;
const have = (id: string, raw_name: string, ingredient_id: string | null, zone: string, running_low = false) =>
  ({ id, raw_name, ingredient_id, zone, running_low }) as PantryItem;

describe('listText', () => {
  it('一行一樣，備註接在後面', () => {
    expect(listText([shop('a', '衛生紙', null, '兩串'), shop('b', '阿嬤的辣醬')])).toBe('衛生紙 兩串\n阿嬤的辣醬');
  });
});

describe('newShoppingItems', () => {
  it('清單上有的、彼此重複的不加', () => {
    let n = 0;
    const out = newShoppingItems(
      [{ raw_name: '醬油', ingredient_id: 'soy' }, { raw_name: '蛋', ingredient_id: 'egg' }, { raw_name: '雞蛋', ingredient_id: 'egg' }],
      [shop('x', '醬油', 'soy')],
      () => String(++n),
    );
    expect(out).toEqual([{ id: '1', raw_name: '蛋', ingredient_id: 'egg' }]);
  });
});

describe('stockZone', () => {
  it('廚房現在的 → 上次的 → 對不到字典的放常溫', () => {
    const item = shop('a', '豆腐', 'tofu');
    expect(stockZone(item, undefined, [have('p', '豆腐', 'tofu', 'freezer')], { tofu: 'fridge' })).toBe('freezer');
    expect(stockZone(item, undefined, [], { tofu: 'seasoning' })).toBe('seasoning');
    expect(stockZone(item, 'freezer', [], {})).toBe('freezer');
    expect(stockZone(shop('b', '衛生紙'), undefined, [], {})).toBe('pantry');
  });
});

describe('stockBatches', () => {
  it('取消勾選的只拿掉；其他帶著放哪裡送出', () => {
    const [b] = stockBatches([shop('a', '豆腐', 'tofu'), shop('b', '衛生紙')], new Set(['a']), { a: 'freezer' }, [], {});
    expect(b).toEqual({ items: [{ id: 'a', zone: 'freezer' }], done: ['b'] });
  });

  it('沒改放哪裡就送廚房現在那一筆的', () => {
    const pantry = [have('p', '阿嬤的辣醬', null, 'seasoning', true)];
    expect(stockBatches([shop('a', '阿嬤的辣醬')], new Set(['a']), {}, pantry, {})[0]?.items).toEqual([{ id: 'a', zone: 'seasoning' }]);
  });

  it('超過 100 樣分批', () => {
    const checked = Array.from({ length: 101 }, (_, i) => shop(String(i), `東西${i}`));
    expect(stockBatches(checked, new Set(), {}, [], {}).map((b) => b.done.length)).toEqual([100, 1]);
  });
});

const row = (id: string, sort_key: number, raw_name = id, ingredient_id: string | null = null) =>
  ({ id, raw_name, ingredient_id, note: null, sort_key, checked: false, source: 'manual', pantry_item_id: null, created_at: '2026-11-29T00:00:00Z' }) as ShoppingItem;

describe('renameItem', () => {
  const list = [row('a', 1, '衛生紙'), row('b', 2, '雞蛋', 'egg')];
  it('沒變或清空就不存', () => {
    expect(renameItem(list[0]!, ' 衛生紙 ', list).kind).toBe('same');
    expect(renameItem(list[0]!, '  ', list).kind).toBe('same');
  });
  it('重新比對字典', () => {
    expect(renameItem(list[0]!, ' 豆腐 ', list)).toEqual({ kind: 'save', patch: { raw_name: '豆腐', ingredient_id: expect.any(String) } });
    expect(renameItem(list[1]!, '垃圾袋', list)).toEqual({ kind: 'save', patch: { raw_name: '垃圾袋', ingredient_id: null } });
  });
  it('清單上已經有的擋下來', () => {
    expect(renameItem(list[1]!, '衛生紙', list).kind).toBe('taken');
  });
});

describe('reorderPatches', () => {
  const list = [row('a', 1), row('b', 2), row('c', 3)];
  it('只改拖的那一列：取前後的中間值', () => {
    expect(reorderPatches(list, 'c', 'b')).toEqual([{ id: 'c', sort_key: 1.5 }]);
    expect(reorderPatches(list, 'c', 'a')).toEqual([{ id: 'c', sort_key: 0 }]);
    expect(reorderPatches(list, 'a', 'c')).toEqual([{ id: 'a', sort_key: 4 }]);
    expect(applySort(list, reorderPatches(list, 'a', 'b')).map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });
  it('原地不動', () => {
    expect(reorderPatches(list, 'a', 'a')).toEqual([]);
    expect(reorderPatches(list, 'x', 'a')).toEqual([]);
  });
  it('中間插不下就整張重新編號', () => {
    const tied = [row('a', 5), row('b', 5), row('c', 9)];
    const patches = reorderPatches(tied, 'c', 'b');
    expect(applySort(tied, patches).map((x) => [x.id, x.sort_key])).toEqual([['a', 1], ['c', 2], ['b', 3]]);
  });
});

describe('加入與復原', () => {
  it('新的畫在最後面', () => {
    const drafts = draftRows([{ id: 'n', raw_name: '米', ingredient_id: null }], [row('a', 4)], 'k');
    expect(drafts[0]).toMatchObject({ id: 'n', sort_key: 5, checked: false });
  });
  it('放回原本的位置，不重複', () => {
    const [a, b, c] = [row('a', 1), row('b', 2), row('c', 3)];
    expect(putBack([a, c], [b, c]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('復原帶著備註、位置與勾選', () => {
    expect(restoreItems([{ ...row('a', 1.5), note: '兩串', checked: true }])).toEqual([
      { id: 'a', raw_name: 'a', ingredient_id: null, note: '兩串', sort_key: 1.5, checked: true, source: 'manual', pantry_item_id: null },
    ]);
  });
  it('分批', () => {
    expect(chunks([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });
});
