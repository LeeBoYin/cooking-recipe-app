// 一道菜的字典格式（05 Dish、07 第二節）。字典檔用 camelCase；匯入資料庫時轉成 snake_case 的欄位。
export interface DictionaryDish {
  id: string;
  name: string; // 台灣的叫法
  aliases: string[]; // 台灣人實際會寫的其他說法；同一個別名不能出現在兩道菜
  relativeIds: string[]; // 近親，雙向寫
  seasonMonths?: number[]; // 台灣的時令（階段四）
  deprecated?: boolean;
  replacedBy?: string;
}
