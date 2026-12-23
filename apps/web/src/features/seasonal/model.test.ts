import { describe, expect, it } from 'vitest';
import { calendar } from '@zhusha/dishes';
import { byYear, monthHolidays, monthItems, parseYearMonth, shiftMonth, shortDate, taiwanMonth } from './model.ts';

describe('時節卡的年月', () => {
  it('照台灣時間換月', () => {
    expect(taiwanMonth(new Date('2026-11-30T16:00:00Z'))).toEqual({ year: 2026, month: 12 });
    expect(taiwanMonth(new Date('2026-11-30T15:59:00Z'))).toEqual({ year: 2026, month: 11 });
  });

  it('上下個月可以跨年', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
  });

  it('網址上的年月', () => {
    expect(parseYearMonth('2026', '12')).toEqual({ year: 2026, month: 12 });
    expect(parseYearMonth('2026', '13')).toBeNull();
    expect(parseYearMonth('x', '1')).toBeNull();
  });

  it('日期帶星期', () => {
    expect(shortDate('2026-12-22')).toBe('12/22（二）');
  });

  it('所有月份：年新的在上面，月照順序', () => {
    expect(byYear([{ year: 2027, month: 1 }, { year: 2026, month: 12 }, { year: 2026, month: 11 }])).toEqual([
      { year: 2027, months: [1] },
      { year: 2026, months: [11, 12] },
    ]);
  });
});

describe('時節卡內頁的內容', () => {
  it('節氣節日照資料庫給的日期，應景菜寫菜名', () => {
    const [entry] = monthHolidays(calendar, { 'hot-pot': '火鍋' }, [{ id: 'xiaohan', date: '2027-01-05' }, { id: 'nope', date: '2027-01-06' }]);
    expect(entry).toMatchObject({ date: '2027-01-05', dishes: ['火鍋'], holiday: { name: '小寒' } });
  });

  it('當季食材照蔬菜、水果、海鮮分組', () => {
    const groups = monthItems(calendar, 1);
    expect(groups.map((g) => g.group)).toEqual(['vegetable', 'fruit', 'seafood'].filter((g) => groups.some((x) => x.group === g)));
    expect(groups.flatMap((g) => g.items).every((i) => i.months.includes(1))).toBe(true);
  });
});
