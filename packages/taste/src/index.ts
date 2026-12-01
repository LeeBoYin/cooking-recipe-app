// 基礎菜色的字典。部署時匯入資料庫的 dict_base_dishes。
import baseDishesData from '../data/base-dishes.json' with { type: 'json' };
import type { BaseDish } from './types.ts';

export * from './types.ts';

export const baseDishes = baseDishesData as BaseDish[];
