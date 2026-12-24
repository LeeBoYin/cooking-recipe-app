import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate, useParams } from 'react-router';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { parseYearMonth, shiftMonth, taiwanMonth, type YearMonth } from './model.ts';
import { calendarQuery, seasonalPageQuery } from './queries.ts';
import { SeasonalContent } from './SeasonalContent.tsx';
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

  // 沒有那個月（或還在讀）：變淡、不能按，位置留著，連按時按鈕不會跑
  const barButton = (icon: 'arrowLeft' | 'calendar' | 'arrowRight', label: string, onClick: () => void, enabled = true) => (
    <button
      type="button"
      aria-label={label}
      disabled={!enabled}
      onClick={onClick}
      className="flex size-11 shrink-0 items-center justify-center rounded-card border-0 bg-transparent p-0 text-ink disabled:opacity-30"
    >
      <Icon name={icon} size={22} />
    </button>
  );

  return (
    <SubPage
      title={t('seasonal.heading', { year, month })}
      right={
        <div className="flex">
          {barButton('arrowLeft', t('seasonal.prev'), () => go(shiftMonth({ year, month }, -1), 'switch'), !!data?.hasPrev)}
          {barButton('calendar', t('seasonal.allMonths'), () => setPicking(true))}
          {barButton('arrowRight', t('seasonal.next'), () => go(shiftMonth({ year, month }, 1), 'switch'), !!data?.hasNext)}
        </div>
      }
    >
      {page.isError || dictionary.isError ? (
        <p role="alert" className="m-0 pt-4 text-caption text-error">{t('seasonal.loadError')}</p>
      ) : page.isPending || dictionary.isPending ? (
        <FeedSkeleton count={1} />
      ) : !data ? (
        <p className="m-0 pt-6 text-center text-caption text-ink-muted">{t('seasonal.empty')}</p>
      ) : (
        // 插圖直接接在頂端列下面
        <div className="-mt-3 pb-4">
          <SeasonalContent
            year={year}
            month={month}
            data={data}
            dictionary={dictionary.data}
            onItemOpen={() => track('seasonal.item_opened')}
            onLinkOpen={() => track('seasonal.link_opened')}
          />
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
