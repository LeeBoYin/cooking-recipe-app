// 時節卡的內頁與所有月份（02 G〈時節卡〉）。資料庫只回那一張卡片、那個月的日子與落點；
// 節氣節日的說明、應景菜與當季食材讀字典（dict_calendar）。
import type { IngredientGuide, TaiwanCalendar } from '@zhusha/dishes';
import { supabase } from './supabase.ts';

// 延伸閱讀的一篇（05 SeasonalLink）
export interface SeasonalLink {
  item_name: string;
  title: string;
  url: string;
  source: string; // 網站代碼，名稱在 i18n 的 seasonal.site.*
  published_month: string | null; // '2026-03'
}

export interface SeasonalPageData {
  title: string;
  body: string;
  // 節氣與節日落在哪天，照日期排
  holidays: { id: string; date: string }[];
  longWeekends: { start: string; end: string; notes: string[] }[];
  links: SeasonalLink[]; // 每樣食材最多 3 篇，已照順序排
  hasPrev: boolean;
  hasNext: boolean;
}

// 那個月沒有已發佈的時節卡是 null
export async function loadSeasonalPage(year: number, month: number): Promise<SeasonalPageData | null> {
  const { data, error } = await supabase().rpc('seasonal_card_page', { p_year: year, p_month: month });
  if (error) throw error;
  const r = data[0];
  if (!r) return null;
  return {
    title: r.title,
    body: r.body,
    holidays: r.holidays as unknown as SeasonalPageData['holidays'],
    longWeekends: r.long_weekends as unknown as SeasonalPageData['longWeekends'],
    // 前端比資料庫早更新的那幾分鐘沒有這一欄
    links: (r.links ?? []) as unknown as SeasonalLink[],
    hasPrev: r.has_prev,
    hasNext: r.has_next,
  };
}

// 已發佈的月份，新的在前
export async function loadSeasonalMonths(): Promise<{ year: number; month: number }[]> {
  const { data, error } = await supabase().rpc('seasonal_card_months');
  if (error) throw error;
  return data.map((r) => ({ year: r.year, month: r.month }));
}

export interface CalendarDictionary {
  calendar: TaiwanCalendar;
  // 應景菜的名字：一道菜的 ID → 菜名
  dishNames: Record<string, string>;
}

export async function loadCalendarDictionary(): Promise<CalendarDictionary> {
  const { data, error } = await supabase().from('dict_calendar').select('data').single();
  if (error) throw error;
  const calendar = data.data as unknown as TaiwanCalendar;
  const ids = [...new Set(calendar.holidays.flatMap((h) => h.dishIds))];
  const dishes = await supabase().from('dishes').select('id, name').in('id', ids);
  if (dishes.error) throw dishes.error;
  return { calendar, dishNames: Object.fromEntries(dishes.data.map((d) => [d.id, d.name])) };
}

// 抽屜用到的欄位（02 G〈食材的介紹〉）。照片目前不顯示，字典裡有也不用
export type ItemGuide = Pick<IngredientGuide, 'name' | 'about' | 'season' | 'pick' | 'store' | 'use' | 'makes'>;

// 只讀那個月用得到的幾樣；還沒寫介紹的食材不會回來
export async function loadIngredientGuides(names: string[]): Promise<ItemGuide[]> {
  const { data, error } = await supabase().from('dict_ingredient_guides').select('data').in('name', names);
  if (error) throw error;
  return data.map((r) => r.data as unknown as ItemGuide);
}
