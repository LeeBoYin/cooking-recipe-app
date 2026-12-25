// 總覽（02 N〈總覽〉）：今天要處理什麼、數據的摘要、容量。只有統計。
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { AdminOverview } from '../../data/admin.ts';
import { formatDate, formatNumber, t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { EngagementSummary } from './EngagementSummary.tsx';
import { capacities, formatBytes, useOverview, type Capacity } from './overview.ts';
import { Card, ErrorText, HealthList } from './ui.tsx';

function Loading() {
  return <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>;
}

function TodoRow({ to, label, detail }: { to: string; label: string; detail: string }) {
  return (
    <li className="border-t border-divider first:border-t-0">
      <Link to={to} className="flex min-h-12 items-center gap-3 text-ink no-underline">
        <span className="min-w-0 flex-1 font-bold">{label}</span>
        <span className="text-caption text-ink-muted">{detail}</span>
        <Icon name="right" size={18} />
      </Link>
    </li>
  );
}

function Todos({ o }: { o: AdminOverview }) {
  const rows: ReactNode[] = [];
  if (o.new_feedback > 0) {
    rows.push(<TodoRow key="feedback" to="/admin/feedback" label={t('admin.todo.feedback')} detail={t('admin.todo.feedback.detail', { n: formatNumber(o.new_feedback) })} />);
  }
  if (o.seasonal_draft) {
    const date = formatDate(`${o.seasonal_draft.publish_on}T00:00:00Z`, { month: 'long', day: 'numeric', timeZone: 'UTC' });
    rows.push(
      <TodoRow key="seasonal" to="/admin/seasonal" label={t('admin.todo.seasonal', { month: o.seasonal_draft.month })} detail={t('admin.todo.seasonal.detail', { date })} />,
    );
  }
  if (o.unmatched_new) {
    rows.push(<TodoRow key="dishes" to="/admin/dictionary" label={t('admin.todo.dishes')} detail={t('admin.todo.dishes.detail', { n: formatNumber(o.unmatched_new) })} />);
  }
  if (o.open_ai_alerts) {
    rows.push(<TodoRow key="alerts" to="/admin/ai" label={t('admin.todo.alerts')} detail={t('admin.todo.alerts.detail', { n: formatNumber(o.open_ai_alerts) })} />);
  }
  const problems = o.health_problems;
  if (problems.length === 0 && rows.length === 0) return <p className="m-0 text-body">{t('admin.todo.none')}</p>;
  return (
    <>
      {problems.length > 0 && (
        <Link to="/admin/errors" className="flex items-center gap-3 rounded-card border-2 border-error px-3 py-2 text-ink no-underline">
          <span className="min-w-0 flex-1"><HealthList problems={problems} /></span>
          <Icon name="right" size={18} />
        </Link>
      )}
      {rows.length > 0 && <ul className="m-0 list-none p-0">{rows}</ul>}
    </>
  );
}

function amount(c: Capacity, value: number): string {
  if (c.id === 'users') return formatNumber(value);
  if (c.id === 'ai') return `US$${formatNumber(value, { maximumFractionDigits: 2 })}`;
  return formatBytes(value);
}

function CapacityRow({ c }: { c: Capacity }) {
  const label = t(`admin.capacity.${c.id}`);
  return (
    <li className="py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-caption">{label}</span>
        <span className={`text-right font-bold tabular-nums ${c.near ? 'text-error' : ''}`}>
          {c.near && <span className="mr-2 text-small">{t('admin.capacity.near')}</span>}
          {amount(c, c.used)}／{amount(c, c.limit)}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(c.ratio * 100)}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-divider"
      >
        <div className={`h-full rounded-full ${c.near ? 'bg-error' : 'bg-ink'}`} style={{ width: `${c.ratio * 100}%` }} />
      </div>
    </li>
  );
}

export function OverviewPage() {
  const q = useOverview();
  const o = q.data;
  const status = q.isError && !o ? <ErrorText error={q.error} /> : <Loading />;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">{t('admin.overview.title')}</h1>
      <Card title={t('admin.todo.title')}>{o ? <Todos o={o} /> : status}</Card>
      <EngagementSummary />
      <Card title={t('admin.capacity.title')}>
        {o ? (
          <ul className="m-0 list-none p-0">
            {capacities(o).map((c) => (
              <CapacityRow key={c.id} c={c} />
            ))}
          </ul>
        ) : (
          status
        )}
      </Card>
    </div>
  );
}
