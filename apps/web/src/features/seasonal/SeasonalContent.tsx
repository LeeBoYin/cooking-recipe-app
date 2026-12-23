import type { CalendarDictionary, SeasonalPageData } from '../../data/seasonal.ts';
import { t } from '../../i18n/index.ts';
import { MonthIllustration } from '../shell/illustrations/index.tsx';
import { ItemArt } from './ItemArt.tsx';
import { dayLabel, monthHolidays, monthItems, weekdayLabel, type YearMonth } from './model.ts';
import { MonthCalendar } from './MonthCalendar.tsx';

// 時節卡內頁的內容（02 G）：開頭、這個月的日子（月曆與說明）、當季食材。內頁與後台的預覽共用
export function SeasonalContent({ year, month, data, dictionary }: YearMonth & {
  data: Pick<SeasonalPageData, 'title' | 'body' | 'holidays' | 'longWeekends'>;
  dictionary: CalendarDictionary;
}) {
  const holidays = monthHolidays(dictionary.calendar, dictionary.dishNames, data.holidays);
  // 節氣、節日、連假排在一起，照日期；同一天先寫節日
  const days = [
    ...holidays.map(({ holiday, date, dishes }) => ({ key: holiday.id, start: date, end: date, name: holiday.name, text: holiday.summary, dishes })),
    ...data.longWeekends.map((w) => ({ key: w.start, start: w.start, end: w.end, name: t('seasonal.longWeekend'), text: w.notes.join('、'), dishes: [] as string[] })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  const groups = monthItems(dictionary.calendar, month);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <MonthIllustration month={month} />
        <h2 className="m-0 break-words text-title font-bold">{data.title}</h2>
        <p className="m-0 whitespace-pre-line break-words text-body">{data.body}</p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="m-0 text-heading font-bold">{t('seasonal.days')}</h2>
        <MonthCalendar year={year} month={month} holidays={holidays} longWeekends={data.longWeekends} />
        {days.length > 0 && (
          <ul className="m-0 flex list-none flex-col p-0">
            {days.map((d) => (
              <li key={d.key} className="grid grid-cols-[4rem_1fr] gap-3 border-0 border-t border-solid border-divider py-3.5">
                <div className="flex flex-col">
                  <span className="text-card-title font-bold">{dayLabel(d.start, d.end)}</span>
                  <span className="text-small text-ink-muted">{weekdayLabel(d.start, d.end)}</span>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="m-0 text-body font-bold">{d.name}</h3>
                  {d.text && <p className="m-0 text-body">{d.text}</p>}
                  {d.dishes.length > 0 && <p className="m-0 text-caption text-ink-muted">{t('seasonal.dishes', { dishes: d.dishes.join('、') })}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {groups.length > 0 && (
        <section className="flex flex-col gap-5">
          <h2 className="m-0 text-heading font-bold">{t('seasonal.items')}</h2>
          {groups.map(({ group, items }) => (
            <div key={group} className="flex flex-col gap-2">
              <h3 className="m-0 text-card-title font-bold">{t(`seasonal.group.${group}`)}</h3>
              {/* 同一排的卡片一樣高；產地推到最下面，文字長短不同時底部還是對齊 */}
              <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0">
                {items.map((item) => (
                  <li key={item.name} className="flex min-w-0 flex-col rounded-card bg-surface p-3">
                    <ItemArt name={item.name} />
                    <span className="mt-1.5 text-body font-bold">{item.name}</span>
                    <span className="text-caption">{item.note}</span>
                    {item.origin && (
                      <span className="mt-auto pt-2 text-right text-small text-ink-muted">
                        <span className="sr-only">{t('seasonal.origin')}</span>
                        {item.origin}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
