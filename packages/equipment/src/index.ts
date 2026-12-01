// 廚具字典、手法字典（見 07）。前端與 Edge Functions 共用，部署時也匯入資料庫的 dict_* 表。
import equipmentTypesData from '../data/equipment-types.json' with { type: 'json' };
import techniquesData from '../data/techniques.json' with { type: 'json' };
import type { EquipmentType, Technique } from './types.ts';

export * from './types.ts';

export const techniques = techniquesData as Technique[];
export const equipmentTypes = equipmentTypesData as EquipmentType[];
