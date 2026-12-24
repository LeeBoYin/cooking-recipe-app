import { describe, expect, it } from 'vitest';
import { calendar } from '@zhusha/dishes';
import { ITEM_ICONS } from './itemIcons.ts';
import { byYear, dayLabel, monthGrid, guidesByName, linkSource, monthHolidays, monthItems, parseYearMonth, shiftMonth, taiwanDate, taiwanMonth, weekdayLabel } from './model.ts';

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

  it('今天照台灣時間', () => {
    expect(taiwanDate(new Date('2026-12-22T16:00:00Z'))).toBe('2026-12-23');
  });

  it('列表的日期與星期，連假寫頭尾、跨月帶月份', () => {
    expect([dayLabel('2026-12-22'), weekdayLabel('2026-12-22')]).toEqual(['22', '週二']);
    expect([dayLabel('2026-12-25', '2026-12-27'), weekdayLabel('2026-12-25', '2026-12-27')]).toEqual(['25–27', '週五到日']);
    expect(dayLabel('2027-01-30', '2027-02-02')).toBe('1/30–2/2');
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

  it('當季食材照蔬菜、海鮮、水果分組', () => {
    const groups = monthItems(calendar, 1);
    expect(groups.map((g) => g.group)).toEqual(['vegetable', 'seafood', 'fruit'].filter((g) => groups.some((x) => x.group === g)));
    expect(groups.flatMap((g) => g.items).every((i) => i.months.includes(1))).toBe(true);
  });

  it('有介紹的食材才查得到，介紹沒讀到就都沒有', () => {
    const guides = guidesByName([{ name: '高麗菜' }]);
    expect(guides.has('高麗菜')).toBe(true);
    expect(guides.has('茼蒿')).toBe(false);
    expect(guidesByName(undefined).size).toBe(0);
  });

  it('每一樣當季食材都有插圖', () => {
    expect(calendar.items.map((i) => i.name).filter((name) => !ITEM_ICONS[name])).toEqual([]);
  });
});

describe('月曆', () => {
  const entry = (name: string, date: string) => ({ holiday: { ...calendar.holidays[0]!, name }, date, dishes: [] });

  it('補滿一個月，標出節日，週五到週日的連假排在同一排', () => {
    const grid = monthGrid({ year: 2026, month: 12 }, [entry('冬至', '2026-12-22')], [{ start: '2026-12-25', end: '2026-12-27' }]);
    expect(grid).toHaveLength(31);
    expect(grid[0]).toMatchObject({ date: '2026-12-01', column: 1, weekend: null });
    expect(grid[21]!.labels).toEqual(['冬至']);
    expect(grid.slice(24, 27).map((d) => d.weekend)).toEqual([
      { first: true, last: false, label: true },
      { first: false, last: false, label: false },
      { first: false, last: true, label: false },
    ]);
  });

  it('連假從上個月開始也標；「連假」寫在沒有節日的第一天', () => {
    const grid = monthGrid({ year: 2027, month: 2 }, [entry('春節', '2027-02-01')], [{ start: '2027-01-30', end: '2027-02-02' }]);
    expect(grid[0]!.weekend).toEqual({ first: true, last: false, label: false });
    expect(grid[1]!.weekend).toEqual({ first: false, last: true, label: true });
    // 2027-01-31 是星期日：那一週收尾
    const january = monthGrid({ year: 2027, month: 1 }, [], [{ start: '2027-01-30', end: '2027-02-02' }]);
    expect(january.slice(29).map((d) => d.weekend)).toEqual([
      { first: true, last: false, label: true },
      { first: false, last: true, label: false },
    ]);
    expect(grid[2]!.weekend).toBeNull();
  });
});

describe('延伸閱讀的來源', () => {
  it('網站名稱與年月；沒有年月只寫網站', () => {
    expect(linkSource({ source: 'agriharvest', published_month: '2026-03' })).toBe('農傳媒・2026 年 3 月');
    expect(linkSource({ source: 'fae', published_month: null })).toBe('食農教育資訊整合平臺');
  });
});
