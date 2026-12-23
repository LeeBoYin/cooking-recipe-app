// 台灣的日曆（05 TaiwanCalendar、07 第四節）：節氣與節日的說明與應景菜、當季食材。時節卡用。
// 部署時匯入資料庫的 dict_calendar（private.import_calendar 會再檢查一次）。
import calendarData from '../data/calendar.json' with { type: 'json' };

/** 24 節氣，寫法和中央氣象署的日曆資料一樣（CalendarDay.solarTerm 用同樣的字）。 */
export const SOLAR_TERMS = [
  '小寒', '大寒', '立春', '雨水', '驚蟄', '春分', '清明', '穀雨', '立夏', '小滿', '芒種', '夏至',
  '小暑', '大暑', '立秋', '處暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
] as const;
export type SolarTerm = (typeof SOLAR_TERMS)[number];

export type HolidayDate =
  | { type: 'fixed'; month: number; day: number }
  | { type: 'nth_weekday'; month: number; weekday: number; n: number } // weekday：0 是星期日
  | { type: 'lunar'; month: number; day: number; offsetDays?: number } // 除夕：正月初一往前一天
  | { type: 'solar_term'; term: SolarTerm };

export interface Holiday {
  id: string;
  name: string;
  date: HolidayDate; // 只寫規則；落在哪一天由每年的日曆算
  summary: string; // 意義、習俗
  dishIds: string[]; // 應景菜
}

export interface SeasonalItem {
  name: string; // 台灣的說法
  group: 'vegetable' | 'fruit' | 'seafood';
  months: number[]; // 照季節的順序寫，可以跨年：[12, 1, 2]。同名的兩筆月份不能重疊
  origin?: string; // 產地
  note: string; // 這時候好吃在哪，一句
  ingredientId?: string; // 對得到食材字典時填
}

export interface TaiwanCalendar {
  schemaVersion: 1;
  greetings: string[]; // 時節卡短文開頭的問候語，12 句，照 1 月到 12 月
  seasons: { key: 'spring' | 'summer' | 'autumn' | 'winter'; months: number[] }[];
  holidays: Holiday[];
  items: SeasonalItem[];
}

export const calendar = calendarData as TaiwanCalendar;
