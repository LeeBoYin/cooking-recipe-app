// 廚具與手法字典的格式（05 字典、07 第三節）。字典檔用 camelCase；匯入資料庫時轉成 snake_case 的欄位。
export const TECHNIQUE_GROUPS = ['heat', 'no-heat', 'time-temp'] as const;
export type TechniqueGroup = (typeof TECHNIQUE_GROUPS)[number];

export const EQUIPMENT_CATEGORIES = [
  'heat-source', 'cookware', 'appliance', 'blending', 'knife-prep', 'special', 'measuring', 'baking',
] as const;
export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number];

export interface Technique {
  id: string;
  name: string;
  aliases: string[];
  group: TechniqueGroup;
  deprecated?: boolean;
  replacedBy?: string;
}

export interface EquipmentType {
  id: string;
  name: string;
  aliases: string[];
  category: EquipmentCategory;
  deprecated?: boolean;
  replacedBy?: string;
}
