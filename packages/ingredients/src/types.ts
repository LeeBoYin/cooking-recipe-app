// 食材字典的格式（05 字典、07 第三節）。字典檔用 camelCase；匯入資料庫時轉成 snake_case 的欄位。
export const INGREDIENT_CATEGORIES = [
  'vegetable', 'fruit', 'mushroom', 'meat', 'poultry', 'seafood', 'egg', 'dairy', 'tofu-bean', 'grain', 'noodle',
  'seasoning', 'sauce', 'spice', 'herb', 'oil', 'nut-seed', 'dried-goods', 'processed', 'beverage', 'other',
] as const;
export type IngredientCategory = (typeof INGREDIENT_CATEGORIES)[number];

export interface Ingredient {
  id: string;
  name: string;
  aliases: string[];
  family: string; // 匯總時可以往上歸類
  category: IngredientCategory;
  seasonMonths?: number[]; // 台灣的當季月份（階段四）
  deprecated?: boolean;
  replacedBy?: string;
}
