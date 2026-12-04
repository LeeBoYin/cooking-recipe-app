// 產品數據（02 N、14 第四節）：每月匯總，最近 12 個月。全站總數一律顯示；分組（依平台）人數少於 5 人不產生。
// 一律只有匯總，沒有查單一使用者的功能。
import { useQuery } from '@tanstack/react-query';
import { adminApi, type MetricRow } from '../../data/admin.ts';
import { formatNumber, t, tOr } from '../../i18n/index.ts';
import { Card, ErrorText } from './ui.tsx';

const SITE_METRICS = [
  'users_registered',
  'cooks_published',
  'cook_authors_ratio',
  'continue_cooks',
  'adopt_cooks',
  'wishes_added',
  'friendships_accepted',
  'comments',
  'reactions',
  'ai_cost_usd',
] as const;

// 漏斗：發紀錄、想做、新手引導
const FUNNELS: ReadonlyArray<{ id: string; events: readonly string[] }> = [
  { id: 'cook', events: ['cook.start', 'cook.photos_picked', 'cook.publish'] },
  { id: 'wish', events: ['wish.add', 'wish.marked_done', 'wish.cooked'] },
  { id: 'onboarding', events: ['onboarding.step'] },
];

function fmt(metric: string, value: number): string {
  if (metric === 'cook_authors_ratio') return `${formatNumber(Math.round(value * 1000) / 10)}%`;
  if (metric === 'ai_cost_usd') return `US$${formatNumber(value, { maximumFractionDigits: 2 })}`;
  return formatNumber(value);
}

function Table({ months, rows }: { months: string[]; rows: ReadonlyArray<{ key: string; label: string; metric: string; segment: string }> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-caption">
        <thead>
          <tr>
            <th scope="col" className="p-2 text-left font-bold" />
            {months.map((m) => (
              <th key={m} scope="col" className="p-2 text-right font-bold whitespace-nowrap">{m}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-divider">
              <th scope="row" className="p-2 text-left font-normal">{r.label}</th>
              {months.map((m) => (
                <td key={m} className="p-2 text-right whitespace-nowrap">
                  {cell(m, r.metric, r.segment)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

let current: Map<string, MetricRow> = new Map();
function cell(month: string, metric: string, segment: string): string {
  const row = current.get(`${month}|${metric}|${segment}`);
  return row ? fmt(metric, row.value) : '—';
}

export function MetricsPage() {
  const q = useQuery({ queryKey: ['admin', 'metrics'], queryFn: () => adminApi.productMetrics(), retry: false });
  const data = q.data ?? [];
  current = new Map(data.map((r) => [`${r.month}|${r.metric}|${r.segment}`, r]));
  const months = [...new Set(data.map((r) => r.month))].sort().reverse().slice(0, 6);

  const siteRows = SITE_METRICS.map((m) => ({ key: m, metric: m, segment: '', label: t(`admin.metrics.name.${m}`) }));
  const funnelRows = (events: readonly string[]) =>
    events.map((e) => ({ key: e, metric: `event:${e}`, segment: '', label: tOr(`admin.metrics.event.${e}`, e) }));
  const platformRows = [...new Set(data.filter((r) => r.segment.startsWith('platform:')).map((r) => r.segment))].sort().map((s) => ({
    key: s,
    metric: 'event:app.open',
    segment: s,
    label: t('admin.metrics.platformOpen', { platform: tOr(`admin.metrics.${s}`, s) }),
  }));

  return (
    <div className="flex flex-col gap-4">
      <Card title={t('admin.metrics.title')}>
        <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.metrics.hint')}</p>
        {q.isError ? (
          <ErrorText error={q.error} />
        ) : q.isPending ? (
          <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
        ) : months.length === 0 ? (
          <p className="m-0 text-caption text-ink-muted">{t('admin.metrics.empty')}</p>
        ) : (
          <Table months={months} rows={siteRows} />
        )}
      </Card>
      {months.length > 0 && (
        <>
          {FUNNELS.map((f) => (
            <Card key={f.id} title={tOr(`admin.metrics.funnel.${f.id}`, f.id)}>
              <Table months={months} rows={funnelRows(f.events)} />
            </Card>
          ))}
          <Card title={t('admin.metrics.platformTitle')}>
            {platformRows.length === 0 ? (
              <p className="m-0 text-caption text-ink-muted">{t('admin.metrics.platformEmpty')}</p>
            ) : (
              <Table months={months} rows={platformRows} />
            )}
          </Card>
        </>
      )}
    </div>
  );
}
