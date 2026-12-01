// 基礎菜色的字典檔格式。字典檔用 camelCase；匯入資料庫時轉成 snake_case 的欄位。
export type LanguageTag = string;
export type RegionCode = string;
export type LocalizedText = { 'zh-TW': string } & Record<LanguageTag, string>;

export interface BaseDishDifficulty {
  ingredients: 1 | 2 | 3 | 4 | 5;
  equipment: 1 | 2 | 3 | 4 | 5;
  time: 1 | 2 | 3 | 4 | 5;
  technique: 1 | 2 | 3 | 4 | 5;
  failureRisk: 1 | 2 | 3 | 4 | 5;
}

export interface BaseDish {
  id: string;
  name: LocalizedText;
  regions: RegionCode[];
  cuisineKeys: string[];
  ingredientIds: string[];
  techniques: string[];
  equipmentTypeIds: string[];
  difficulty: BaseDishDifficulty;
  deprecated?: boolean;
  replacedBy?: string;
}
