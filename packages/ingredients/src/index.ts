// 標準食材字典。前端與 Edge Functions 共用，部署時也匯入資料庫的 dict_ingredients。
import ingredientsData from '../data/ingredients.json' with { type: 'json' };
import type { Ingredient } from './types.ts';

export * from './types.ts';

export const ingredients = ingredientsData as Ingredient[];
