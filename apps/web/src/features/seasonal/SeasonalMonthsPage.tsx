import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { MonthIllustration } from '../shell/illustrations/index.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { byYear, taiwanMonth } from './model.ts';
import { seasonalMonthsQuery } from './queries.ts';

// 所有月份（02 G）：每年一組、一排三格，點一格進那個月；目前這個月加框
export function SeasonalMonthsPage() {
  const months = useQuery(seasonalMonthsQuery);
  const now = taiwanMonth();

  return (
    <SubPage title={t('seasonal.allMonths')}>
      {months.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('seasonal.loadError')}</p>
      ) : months.isPending ? (
        <RowsSkeleton />
      ) : months.data.length === 0 ? (
        <p className="m-0 pt-6 text-center text-caption text-ink-muted">{t('seasonal.empty')}</p>
      ) : (
        <div className="flex flex-col gap-6">
          {byYear(months.data).map(({ year, months: list }) => (
            <section key={year} className="flex flex-col gap-2">
              <h2 className="m-0 text-body font-bold">{year}</h2>
              <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
                {list.map((month) => {
                  const current = year === now.year && month === now.month;
                  return (
                    <li key={month}>
                      <Link
                        to={`/seasonal/${year}/${month}`}
                        aria-current={current ? 'date' : undefined}
                        onClick={() => {
                          if (!current) track('seasonal.past_opened', { from: 'all_months' });
                        }}
                        className={`flex flex-col items-center gap-1 rounded-card border border-solid p-1 text-caption text-ink no-underline ${current ? 'border-brand' : 'border-transparent'}`}
                      >
                        <MonthIllustration month={month} thumbnail />
                        {t('seasonal.monthLabel', { month })}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </SubPage>
  );
}
