// 總覽的數據摘要（02 N〈總覽〉）：整張可以點，到「數據」看完整的。和「數據」同一份資料、同一個算法。
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { adminApi } from '../../data/admin.ts';
import { formatNumber, t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { PeopleMeter, Tile } from './charts.tsx';
import { change, useEngagement } from './engagement.ts';
import { nextGate } from './overview.ts';
import { OverviewSignals } from './Signals.tsx';
import { Card, ErrorText } from './ui.tsx';

function NextGate() {
  const q = useQuery({ queryKey: ['admin', 'gates'], queryFn: adminApi.gates, retry: false });
  if (!q.data) return null;
  const next = nextGate(q.data);
  return (
    <p className="m-0 mt-3 border-0 border-t border-solid border-divider pt-3 text-small text-ink-muted">
      {next ? t(`admin.summary.gate.${next.id}`, { n: next.missing.length }) : t('admin.recent.gap.done')}
    </p>
  );
}

export function EngagementSummary() {
  const q = useEngagement();
  const e = q.data;
  const signed = (n: number) => formatNumber(n, { signDisplay: 'exceptZero' });
  const week = e ? change(e.daily, 'wau', 7) : null;
  const month = e ? change(e.daily, 'mau', 28) : null;
  const yesterday = e?.daily.at(-2)?.dau;
  const latest = e?.weekly.at(-1);
  return (
    <Card>
      <Link to="/admin/metrics" className="block text-ink no-underline">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="m-0 text-card-title font-bold">{t('admin.summary.title')}</h2>
          <span className="flex items-center text-caption text-ink-muted">
            {t('admin.summary.more')}
            <Icon name="right" size={18} />
          </span>
        </div>
        {!e ? (
          q.isError ? <ErrorText error={q.error} /> : <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
        ) : (
          <>
            <OverviewSignals e={e} />
            <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0 md:grid-cols-6">
              <Tile label={t('admin.engage.dau')} value={formatNumber(e.active.today)} note={yesterday === undefined ? null : t('admin.engage.yesterday', { n: formatNumber(yesterday) })} />
              <Tile label={t('admin.engage.wau')} value={formatNumber(e.active.week)} note={week === null ? null : t('admin.engage.change.week', { n: signed(week) })} />
              <Tile label={t('admin.engage.mau')} value={formatNumber(e.active.month)} note={month === null ? null : t('admin.engage.change.month', { n: signed(month) })} />
              <Tile label={t('admin.engage.friendAverage')} value={formatNumber(e.friends.average)} note={t('admin.engage.friendMedian', { n: formatNumber(e.friends.median) })} />
              <Tile label={t('admin.summary.weekCooks')} value={formatNumber(latest?.cooks ?? 0)} note={t('admin.summary.recentDays')} />
              <Tile label={t('admin.summary.weekResponses')} value={formatNumber((latest?.reactions ?? 0) + (latest?.comments ?? 0))} note={t('admin.summary.recentDays')} />
            </ul>
            <p className="m-0 mt-4 text-small text-ink-muted">{t('admin.engage.join.hint', { n: formatNumber(e.active.month) })}</p>
            <ul className="m-0 grid list-none grid-cols-2 gap-x-6 p-0 md:grid-cols-4">
              {(['installed', 'push', 'cooked', 'invited'] as const).map((id) => (
                <PeopleMeter key={id} label={t(`admin.engage.item.${id}`)} n={e.active[id]} total={e.active.month} />
              ))}
            </ul>
          </>
        )}
        <NextGate />
      </Link>
    </Card>
  );
}
