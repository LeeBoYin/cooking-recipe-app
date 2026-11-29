import { describe, expect, it } from 'vitest';
import type { PantryItem } from '../../data/pantry.ts';
import type { ShoppingItem } from '../../data/shopping.ts';
import { listText, newShoppingItems, stockBatches, stockZone } from './model.ts';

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
  it('取消勾選的只拿掉；新食材放進廚房', () => {
    const [b] = stockBatches([shop('a', '豆腐', 'tofu'), shop('b', '衛生紙')], new Set(['a']), { a: 'freezer' }, [], {});
    expect(b).toEqual({ updates: [], items: [{ id: 'a', zone: 'freezer' }], done: ['b'] });
  });

  it('已經有的字典食材改了放哪裡，另外寫', () => {
    const pantry = [have('p', '豆腐', 'tofu', 'fridge', true)];
    const checked = [shop('a', '豆腐', 'tofu')];
    expect(stockBatches(checked, new Set(['a']), { a: 'freezer' }, pantry, {})[0]).toEqual(
      { updates: [{ id: 'p', zone: 'freezer' }], items: [{ id: 'a', zone: 'freezer' }], done: [] },
    );
    expect(stockBatches(checked, new Set(['a']), {}, pantry, {})[0]?.updates).toEqual([]);
  });

  it('已經有的自訂食材只取消快用完了，不多一筆', () => {
    const [b] = stockBatches([shop('a', '阿嬤的辣醬')], new Set(['a']), {}, [have('p', '阿嬤的辣醬', null, 'seasoning', true)], {});
    expect(b).toEqual({ updates: [{ id: 'p', zone: 'seasoning', running_low: false }], items: [], done: ['a'] });
  });

  it('超過 100 樣分批', () => {
    const checked = Array.from({ length: 101 }, (_, i) => shop(String(i), `東西${i}`));
    expect(stockBatches(checked, new Set(), {}, [], {}).map((b) => b.done.length)).toEqual([100, 1]);
  });
});
