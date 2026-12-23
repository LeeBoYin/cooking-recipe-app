import { t } from '../../i18n/index.ts';
import { type HolidayEntry, monthGrid, taiwanDate, type YearMonth } from './model.ts';

// 內頁的月曆（02 G〈時節卡〉）：節氣與節日寫在日期下面，連假是一條淡色底，今天畫圈。星期一開頭，週末排在一起。
// 對讀屏隱藏：同樣的事下面的列表都有寫
export function MonthCalendar({ year, month, holidays, longWeekends }: YearMonth & {
  holidays: HolidayEntry[];
  longWeekends: { start: string; end: string }[];
}) {
  const today = taiwanDate();
  return (
    <div aria-hidden className="grid grid-cols-7 gap-y-1 text-center">
      {[...'一二三四五六日'].map((w) => (
        <span key={w} className="pb-1 text-tab text-ink-muted">{w}</span>
      ))}
      {monthGrid({ year, month }, holidays, longWeekends).map(({ date, day, column, labels, weekend }) => (
        <div
          key={date}
          style={day === 1 ? { gridColumnStart: column + 1 } : undefined}
          className={`flex min-h-13 min-w-0 flex-col items-center py-0.5 ${weekend ? 'bg-brand-soft' : ''} ${weekend?.first ? 'rounded-l-card' : ''} ${weekend?.last ? 'rounded-r-card' : ''}`}
        >
          <span
            className={`flex size-8 items-center justify-center rounded-full text-list ${labels.length > 0 ? 'font-bold' : ''} ${date === today ? 'border-[1.5px] border-solid border-brand' : ''}`}
          >
            {day}
          </span>
          {labels.map((label) => (
            <span key={label} className="text-tab leading-tight font-bold whitespace-nowrap text-brand-text">{label}</span>
          ))}
          {weekend?.label && <span className="text-tab leading-tight font-bold whitespace-nowrap text-brand-text">{t('seasonal.longWeekend')}</span>}
        </div>
      ))}
    </div>
  );
}
