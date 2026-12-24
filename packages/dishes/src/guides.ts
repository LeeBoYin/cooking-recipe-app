// 當季食材的介紹（05 IngredientGuide、07 第四節〈食材的介紹〉）。時節卡的抽屜用。
// 部署時匯入資料庫的 dict_ingredient_guides（private.import_ingredient_guides 會再檢查一次）。
// 照片放在 apps/web/public/ingredients/。
import guidesData from '../data/ingredient-guides.json' with { type: 'json' };

export interface GuidePhoto {
  file: string; // 'mustard-greens-market.webp'
  kind: 'market' | 'field'; // 市場上的樣子｜田裡或產地的樣子
  alt: string; // 給讀屏的描述
  credit: string; // 作者
  license: 'CC0' | 'PD' | 'CC BY' | 'CC BY-SA' | 'OGDL' | 'own'; // OGDL：政府資料開放授權；own：自己或朋友拍的
  licenseUrl?: string; // own 以外都要有
  sourceUrl?: string; // 原始頁面；own 以外都要有
}

export interface IngredientGuide {
  name: string; // 對到 SeasonalItem.name；同名的兩筆共用一份
  photos: GuidePhoto[]; // 0～2 張（還沒有照片就是空的）；有照片時第一張一定是 market
  about: string; // 特色與口味
  season: string; // 這個季節特別在哪；一年有兩季的寫在一起
  pick: string; // 怎麼挑
  store: string; // 怎麼放
  use: string; // 怎麼用
  makes: string[]; // 可以做成：4～6 個名字，每個最多 10 字
  references: string[]; // 寫介紹時查的資料網址，只留在字典檔給人查證，不匯入
}

export const ingredientGuides = guidesData as IngredientGuide[];
