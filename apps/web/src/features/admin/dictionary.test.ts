import { describe, expect, it } from 'vitest';
import '../../i18n/admin.ts';
import type { DishOption, DishSuggestion, UnmatchedDish } from '../../data/admin.ts';
import { searchDishes, suggestionText, unmatchedText } from './dictionary.ts';

const dish = (id: string, name: string, ...aliases: string[]): DishOption => ({ id, name, terms: [name, ...aliases] });
const DISHES = [dish('beef-curry-rice', '牛肉咖哩飯'), dish('curry-rice', '咖哩飯', 'curryrice'), dish('lu-rou-fan', '滷肉飯', '魯肉飯')];

describe('searchDishes', () => {
  it('完全相同的在前，名稱和別名都找得到', () => {
    expect(searchDishes(DISHES, '咖哩飯').map((d) => d.id)).toEqual(['curry-rice', 'beef-curry-rice']);
    expect(searchDishes(DISHES, '魯肉').map((d) => d.id)).toEqual(['lu-rou-fan']);
    expect(searchDishes(DISHES, 'Curry Rice').map((d) => d.id)).toEqual(['curry-rice']);
  });
  it('沒有輸入、找不到都是空的；有上限', () => {
    expect(searchDishes(DISHES, ' ')).toEqual([]);
    expect(searchDishes(DISHES, '披薩')).toEqual([]);
    expect(searchDishes(DISHES, '飯', 1)).toHaveLength(1);
  });
});

const suggest = (over: Partial<DishSuggestion>): DishSuggestion => ({
  kind: 'not_dish', dish_id: null, dish_name: null, new_name: null, reason: '理由', issue: null, issue_dish_name: null, ...over,
});
const ALIAS = suggest({ kind: 'alias', dish_id: 'radish-cake', dish_name: '蘿蔔糕' });

describe('suggestionText', () => {
  it('建議、沒通過的原因、理由', () => {
    expect(suggestionText(ALIAS)).toBe('補別名 → 蘿蔔糕｜理由');
    expect(suggestionText(suggest({ kind: 'new_dish', new_name: '菠蘿蜜炒肉', reason: '' }))).toBe('新的菜：菠蘿蜜炒肉');
    expect(suggestionText(suggest({ kind: 'too_broad' }))).toBe('太寬，不收｜理由');
    expect(suggestionText(suggest({ kind: 'new_dish', new_name: '菜頭粿', issue: 'taken', issue_dish_name: '蘿蔔糕' }))).toBe('新的菜：菜頭粿｜沒通過檢查：這個說法已經是「蘿蔔糕」｜理由');
    expect(suggestionText(suggest({ kind: 'alias', issue: 'invalid' }))).toBe('補別名｜沒通過檢查：AI 沒給出可用的答案｜理由');
  });
});

describe('unmatchedText', () => {
  const row = (name: string, review_status: UnmatchedDish['review_status'], suggestion: DishSuggestion | null = null): UnmatchedDish => ({
    name_key: name, name, review_status, suggestion,
  });
  it('一行一個菜名，不收的不放', () => {
    const lines = unmatchedText([row('清冰箱鍋', 'new'), row('晚餐', 'skip'), row('怪怪湯', 'seen')]).split('\n');
    expect(lines.slice(1)).toEqual(['', '還沒有建議', '- 清冰箱鍋', '- 怪怪湯']);
  });
  it('照建議分段；AI 認為不收的不放，沒通過檢查的附原因', () => {
    const text = unmatchedText([
      row('怪怪湯', 'new'),
      row('古早味粿', 'new', ALIAS),
      row('菠蘿蜜炒豬肉', 'new', suggest({ kind: 'new_dish', new_name: '菠蘿蜜炒肉' })),
      row('炒料', 'new', suggest({ kind: 'alias', dish_id: 'fried-rice', dish_name: '炒飯', issue: 'broad' })),
      row('青菜', 'new', suggest({ kind: 'too_broad' })),
      row('晚餐', 'new', suggest({})),
      row('標過不收', 'skip', ALIAS),
    ]);
    expect(text.split('\n\n').slice(1)).toEqual([
      '補別名\n- 古早味粿 → 蘿蔔糕（radish-cake）：理由',
      '新的菜\n- 菠蘿蜜炒豬肉 → 菠蘿蜜炒肉：理由',
      '要你判斷\n- 炒料：補別名 → 炒飯｜可能太寬：會把別的菜也對過來｜理由',
      '還沒有建議\n- 怪怪湯',
    ]);
  });
  it('沒有要收的是空字串', () => {
    expect(unmatchedText([row('晚餐', 'skip')])).toBe('');
  });
});
