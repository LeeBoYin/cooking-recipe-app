import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate, useParams } from 'react-router';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { MonthIllustration } from '../shell/illustrations/index.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { monthHolidays, monthItems, parseYearMonth, shiftMonth, shortDate, taiwanMonth, type YearMonth } from './model.ts';
import { calendarQuery, seasonalPageQuery } from './queries.ts';

export function SeasonalPage() {
  const params = useParams();
  const ym = parseYearMonth(params.year, params.month);
  if (!ym) return <Navigate to="/seasonal" replace />;
  return <MonthPage {...ym} />;
}

// 時節卡的內頁（02 G）：開頭、這個月的日子、當季食材；上個月、下個月與所有月份
function MonthPage({ year, month }: YearMonth) {
  const navigate = useNavigate();
  const page = useQuery(seasonalPageQuery(year, month));
  const dictionary = useQuery(calendarQuery);
  const data = page.data;

  const go = (by: number) => {
    const next = shiftMonth({ year, month }, by);
    const now = taiwanMonth();
    if (next.year !== now.year || next.month !== now.month) track('seasonal.past_opened', { from: 'switch' });
    // 取代同一筆：返回回到進來的地方，不用一個月一個月退
    void navigate(`/seasonal/${next.year}/${next.month}`, { replace: true });
  };

  const switcher = (by: number, shown: boolean | undefined, label: string) => (
    <button
      type="button"
      onClick={() => go(by)}
      // 沒有那個月：位置留著，中間的年月不會跑
      className={`flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 font-[inherit] text-caption text-ink ${shown ? '' : 'invisible'}`}
    >
      {by < 0 && <Icon name="back" size={16} />}
      {label}
      {by > 0 && <Icon name="right" size={16} />}
    </button>
  );

  const holidays = data && dictionary.data ? monthHolidays(dictionary.data.calendar, dictionary.data.dishNames, data.holidays) : [];
  const groups = dictionary.data ? monthItems(dictionary.data.calendar, month) : [];

  return (
    <SubPage
      srTitle={t('seasonal.pageTitle')}
      right={
        <button
          type="button"
          onClick={() => void navigate('/seasonal')}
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

          {(holidays.length > 0 || data.longWeekends.length > 0) && (
            <section className="flex flex-col gap-4">
              <h2 className="m-0 text-body font-bold">{t('seasonal.days')}</h2>
              {holidays.map(({ holiday, date, dishes }) => (
                <div key={holiday.id} className="flex flex-col gap-1">
                  <h3 className="m-0 flex items-baseline justify-between gap-2 text-list font-bold">
                    {holiday.name}
                    <span className="text-caption font-normal text-ink-muted">{shortDate(date)}</span>
                  </h3>
                  <p className="m-0 text-body">{holiday.summary}</p>
                  {dishes.length > 0 && (
                    <p className="m-0 text-caption text-ink-muted">{t('seasonal.dishes', { dishes: dishes.join('、') })}</p>
                  )}
                </div>
              ))}
              {data.longWeekends.map((w) => (
                <p key={w.start} className="m-0 text-caption text-ink-muted">
                  {t('seasonal.longWeekend', { start: shortDate(w.start), end: shortDate(w.end) })}
                  {w.notes.length > 0 && `・${w.notes.join('、')}`}
                </p>
              ))}
            </section>
          )}

          {groups.length > 0 && (
            <section className="flex flex-col gap-4">
              <h2 className="m-0 text-body font-bold">{t('seasonal.items')}</h2>
              {groups.map(({ group, items }) => (
                <div key={group} className="flex flex-col gap-2">
                  <h3 className="m-0 text-caption font-bold text-ink-muted">{t(`seasonal.group.${group}`)}</h3>
                  <ul className="m-0 flex list-none flex-col gap-3 p-0">
                    {items.map((item) => (
                      <li key={item.name} className="flex flex-col">
                        <span className="text-list font-bold">{item.name}</span>
                        <span className="text-body">{item.note}</span>
                        {item.origin && <span className="text-small text-ink-muted">{t('seasonal.origin', { origin: item.origin })}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </SubPage>
  );
}
