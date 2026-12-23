import { queryOptions } from '@tanstack/react-query';
import { loadCalendarDictionary, loadSeasonalMonths, loadSeasonalPage } from '../../data/seasonal.ts';

export const seasonalPageQuery = (year: number, month: number) =>
  queryOptions({ queryKey: ['seasonal', 'page', year, month], queryFn: () => loadSeasonalPage(year, month) });

export const seasonalMonthsQuery = queryOptions({ queryKey: ['seasonal', 'months'], queryFn: loadSeasonalMonths });

// 字典只在部署時改
export const calendarQuery = queryOptions({ queryKey: ['seasonal', 'calendar'], queryFn: loadCalendarDictionary, staleTime: 60 * 60_000 });
