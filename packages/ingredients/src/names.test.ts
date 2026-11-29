import { describe, expect, it } from 'vitest';
import { matchIngredientName, parseIngredientNames, sameItem, splitIngredientNames } from './index.ts';

describe('splitIngredientNames', () => {
  it('空白、全形空白、換行、逗號、頓號都能隔開', () => {
    expect(splitIngredientNames('雞蛋 青江菜、豆腐,牛奶，紅藜\u3000蔥\n薑')).toEqual(['雞蛋', '青江菜', '豆腐', '牛奶', '紅藜', '蔥', '薑']);
  });
  it('多餘的分隔與空字串不算', () => {
    expect(splitIngredientNames('  、雞蛋、、 ，')).toEqual(['雞蛋']);
    expect(splitIngredientNames('   ')).toEqual([]);
  });
  it('名稱最長 60 個字', () => {
    expect(splitIngredientNames('菜'.repeat(80))[0]).toHaveLength(60);
  });
});

describe('matchIngredientName', () => {
  it('名稱或別名完全相同才算', () => {
    expect(matchIngredientName('雞蛋')).toBe('egg');
    expect(matchIngredientName('生抽')).toBe('soy-sauce');
    expect(matchIngredientName('不存在的東西')).toBeNull();
    expect(matchIngredientName('自製雞高湯')).toBeNull();
  });
});

describe('parseIngredientNames', () => {
  it('同一樣只留第一個（含不同叫法與重複打的自訂名稱）', () => {
    expect(parseIngredientNames('醬油 生抽 神祕香料 神祕香料').map((p) => p.raw_name)).toEqual(['醬油', '神祕香料']);
  });
  it('標出已經有的：字典食材比 ID，自訂的比名稱', () => {
    const have = [
      { id: 'a', ingredient_id: 'soy-sauce', raw_name: '醬油' },
      { id: 'b', ingredient_id: null, raw_name: '神祕香料' },
    ];
    const out = parseIngredientNames('生抽、神祕香料、雞蛋', have);
    expect(out.map((p) => p.existing?.id)).toEqual(['a', 'b', undefined]);
  });
  it('對不到字典的 ingredient_id 是空的', () => {
    expect(parseIngredientNames('雞蛋 紅藜醬').map((p) => p.ingredient_id)).toEqual(['egg', null]);
  });
});

describe('sameItem', () => {
  it('一邊沒有對到字典時比名稱', () => {
    expect(sameItem({ ingredient_id: 'egg', raw_name: '蛋' }, { ingredient_id: null, raw_name: '蛋' })).toBe(true);
    expect(sameItem({ ingredient_id: 'egg', raw_name: '蛋' }, { ingredient_id: 'tofu', raw_name: '蛋' })).toBe(false);
  });
});
