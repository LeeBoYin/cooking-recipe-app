// 系統 → 錯誤紀錄（02 N〈錯誤紀錄〉）：現在的狀況、排程上次成功的時間、最近的錯誤。
// 只有代號、位置、版本、平台與次數，沒有分析 ID，也沒有任何人的內容。
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { adminApi, type AdminErrorRow } from '../../data/admin.ts';
import { formatDate, formatNumber, t, tOr } from '../../i18n/index.ts';
import { useOverview } from './overview.ts';
import { Card, ErrorText, field, HealthList } from './ui.tsx';

const time = (at: string) => formatDate(at, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function ErrorRow({ row }: { row: AdminErrorRow }) {
  const where = [row.source, row.app_version, row.platform && tOr(`admin.metrics.platform:${row.platform}`, row.platform)].filter(Boolean).join('・');
  return (
    <li className="border-t border-divider py-2.5 first:border-t-0">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 font-mono text-caption font-bold break-all">{row.kind}</span>
        {row.severity === 'critical' && (
          <span className="shrink-0 rounded-full border border-error px-2 text-small font-bold text-error">{t('admin.errors.critical')}</span>
        )}
        <span className="ml-auto shrink-0 font-bold tabular-nums">{t('admin.errors.count', { n: formatNumber(row.count) })}</span>
      </div>
      <div className="font-mono text-small break-all text-ink-muted">{row.location}</div>
      <div className="flex flex-wrap justify-between gap-x-3 text-small text-ink-muted">
        <span>{where}</span>
        <span>{row.first_at === row.last_at ? time(row.last_at) : t('admin.errors.range', { first: time(row.first_at), last: time(row.last_at) })}</span>
      </div>
    </li>
  );
}

export function ErrorsPage() {
  const [days, setDays] = useState<7 | 30>(7);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const overview = useOverview();
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'errors', days, criticalOnly],
    queryFn: () => adminApi.errors(days, criticalOnly),
    placeholderData: keepPreviousData,
  });
  // 清單載入成功才算看過。記下之後總覽與導覽的數字重讀；這一次仍列出記下之前的狀況。
  // 停在這一頁時不再重記（切回分頁也不會），離開再進來才重記
  const seen = useQuery({
    queryKey: ['admin', 'errors-seen'],
    queryFn: async () => {
      const before = await adminApi.markErrorsSeen();
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      return before;
    },
    enabled: q.isSuccess,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const problems = (seen.data ?? overview.data)?.health_problems ?? [];
  const status = q.isError ? <ErrorText error={q.error} /> : <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>;

  return (
    <div className="flex flex-col gap-4">
      {problems.length > 0 && (
        <div role="alert" className="rounded-card border-2 border-error bg-surface px-4 py-3">
          <HealthList problems={problems} />
        </div>
      )}
      <Card title={t('admin.errors.runs')}>
        {q.data ? (
          <ul className="m-0 list-none p-0">
            {q.data.runs.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-3 border-t border-divider py-2 first:border-t-0">
                <span>{t(`admin.errors.run.${r.id}`)}</span>
                <span className={`text-right text-caption tabular-nums ${r.stale ? 'font-bold text-error' : 'text-ink-muted'}`}>
                  {r.stale && <span className="mr-2">{t('admin.errors.run.stale')}</span>}
                  {r.last_ok_at ? time(r.last_ok_at) : t('admin.errors.run.never')}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          status
        )}
      </Card>
      <Card title={t('admin.errors.title')}>
        <div className="mb-2 flex flex-wrap items-center gap-4">
          <select aria-label={t('admin.errors.days.label')} className={field} value={days} onChange={(e) => setDays(e.target.value === '30' ? 30 : 7)}>
            <option value={7}>{t('admin.errors.days', { n: 7 })}</option>
            <option value={30}>{t('admin.errors.days', { n: 30 })}</option>
          </select>
          <label className="flex min-h-10 items-center gap-2 text-caption">
            <input type="checkbox" className="size-5" checked={criticalOnly} onChange={(e) => setCriticalOnly(e.target.checked)} />
            {t('admin.errors.criticalOnly')}
          </label>
        </div>
        {!q.data ? (
          status
        ) : q.data.errors.length === 0 ? (
          <p className="m-0 text-caption text-ink-muted">{t('admin.errors.empty')}</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {q.data.errors.map((r) => (
              <ErrorRow key={[r.source, r.kind, r.location, r.severity, r.app_version, r.platform].join('|')} row={r} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
