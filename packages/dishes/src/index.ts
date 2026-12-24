// 一道菜的字典。部署時匯入資料庫的 dishes（origin = 'dictionary'）。
import dishesData from '../data/dishes.json' with { type: 'json' };
import type { DictionaryDish } from './types.ts';

export * from './calendar.ts';
export * from './guides.ts';
export * from './types.ts';

export const dishes = dishesData as DictionaryDish[];
