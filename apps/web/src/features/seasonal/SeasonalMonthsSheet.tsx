import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { MonthIllustration } from '../shell/illustrations/MonthIllustration.tsx';
import { byYear, type YearMonth } from './model.ts';
import { seasonalMonthsQuery } from './queries.ts';

// 所有月份（02 G）：每年一組、一排三格，正在看的月份加框。
// 點一格：抽屜先收起來，內頁再換月份（onClose 帶選到的月份；沒選就是直接關掉）
export function SeasonalMonthsSheet({ current, onClose }: { current: YearMonth; onClose: (picked?: YearMonth) => void }) {
  const months = useQuery(seasonalMonthsQuery);
  const picked = useRef<YearMonth | undefined>(undefined);

  return (
    <Sheet label={t('seasonal.allMonths')} onClose={() => onClose(picked.current)}>
      {(close) => (
        <>
          <h2 className="m-0 text-card-title font-bold">{t('seasonal.allMonths')}</h2>
          {months.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('seasonal.loadError')}</p>
          ) : months.isPending ? (
            <RowsSkeleton />
          ) : months.data.length === 0 ? (
            <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('seasonal.empty')}</p>
          ) : (
            <div className="flex flex-col gap-6">
              {byYear(months.data).map(({ year, months: list }) => (
                <section key={year} className="flex flex-col gap-2">
                  <h3 className="m-0 text-body font-bold">{year}</h3>
                  <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
                    {list.map((month) => {
                      const selected = year === current.year && month === current.month;
                      return (
                        <li key={month}>
                          <button
                            type="button"
                            aria-current={selected ? 'true' : undefined}
                            onClick={() => {
                              if (!selected) picked.current = { year, month };
                              close();
                            }}
                            className={`flex w-full flex-col items-center gap-1 rounded-card border border-solid bg-transparent p-1 font-[inherit] text-caption text-ink ${selected ? 'border-brand' : 'border-transparent'}`}
                          >
                            <MonthIllustration month={month} thumbnail />
                            {t('seasonal.monthLabel', { month })}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
