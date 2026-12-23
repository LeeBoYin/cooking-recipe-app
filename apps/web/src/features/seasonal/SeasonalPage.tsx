import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate, useParams } from 'react-router';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { MonthIllustration } from '../shell/illustrations/index.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { ItemArt } from './ItemArt.tsx';
import { dayLabel, monthHolidays, monthItems, parseYearMonth, shiftMonth, taiwanMonth, weekdayLabel, type YearMonth } from './model.ts';
import { MonthCalendar } from './MonthCalendar.tsx';
import { calendarQuery, seasonalPageQuery } from './queries.ts';
import { SeasonalMonthsSheet } from './SeasonalMonthsSheet.tsx';

export function SeasonalPage() {
  const params = useParams();
  const ym = parseYearMonth(params.year, params.month);
  if (!ym) {
    const now = taiwanMonth();
    return <Navigate to={`/seasonal/${now.year}/${now.month}`} replace />;
  }
  return <MonthPage {...ym} />;
}

// 時節卡的內頁（02 G）：開頭、這個月的日子（月曆與說明）、當季食材；上個月、下個月與所有月份
function MonthPage({ year, month }: YearMonth) {
  const navigate = useNavigate();
  const page = useQuery(seasonalPageQuery(year, month));
  const dictionary = useQuery(calendarQuery);
  const data = page.data;

  const [picking, setPicking] = useState(false);

  const go = (next: YearMonth, from: 'switch' | 'all_months') => {
    const now = taiwanMonth();
    if (next.year !== now.year || next.month !== now.month) track('seasonal.past_opened', { from });
    // 取代同一筆：返回回到進來的地方，不用一個月一個月退
    void navigate(`/seasonal/${next.year}/${next.month}`, { replace: true });
  };

  const switcher = (by: number, shown: boolean | undefined, label: string) => (
    <button
      type="button"
      onClick={() => go(shiftMonth({ year, month }, by), 'switch')}
      // 沒有那個月：位置留著，中間的年月不會跑
      className={`flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 font-[inherit] text-caption text-ink ${shown ? '' : 'invisible'}`}
    >
      {by < 0 && <Icon name="back" size={16} />}
      {label}
      {by > 0 && <Icon name="right" size={16} />}
    </button>
  );

  const holidays = data && dictionary.data ? monthHolidays(dictionary.data.calendar, dictionary.data.dishNames, data.holidays) : [];
  // 節氣、節日、連假排在一起，照日期；同一天先寫節日
  const days = [
    ...holidays.map(({ holiday, date, dishes }) => ({ key: holiday.id, start: date, end: date, name: holiday.name, text: holiday.summary, dishes })),
    ...(data?.longWeekends ?? []).map((w) => ({ key: w.start, start: w.start, end: w.end, name: t('seasonal.longWeekend'), text: w.notes.join('、'), dishes: [] as string[] })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  const groups = dictionary.data ? monthItems(dictionary.data.calendar, month) : [];

  return (
    <SubPage
      srTitle={t('seasonal.pageTitle')}
      right={
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="flex min-h-11 items-center border-0 bg-transparent px-1 font-[inherit] text-caption font-bold text-ink"
        >
          {t('seasonal.allMonths')}
        </button>
      }
    >
      <div className="flex items-center justify-between gap-2">
        {switcher(-1, data?.hasPrev, t('seasonal.prev'))}
        <span className="text-caption text-ink-muted">{t('seasonal.heading', { year, month })}</span>
        {switcher(1, data?.hasNext, t('seasonal.next'))}
      </div>

      {page.isError || dictionary.isError ? (
        <p role="alert" className="m-0 pt-4 text-caption text-error">{t('seasonal.loadError')}</p>
      ) : page.isPending || dictionary.isPending ? (
        <FeedSkeleton count={1} />
      ) : !data ? (
        <p className="m-0 pt-6 text-center text-caption text-ink-muted">{t('seasonal.empty')}</p>
      ) : (
        <div className="flex flex-col gap-8 pt-2 pb-4">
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
      )}

      {picking && (
        <SeasonalMonthsSheet
          current={{ year, month }}
          onClose={(picked) => {
            setPicking(false);
            if (picked) go(picked, 'all_months');
          }}
        />
      )}
    </SubPage>
  );
}
