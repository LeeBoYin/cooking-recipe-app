// 產品數據（02 N、14 第四節）：最上面是開工的門檻（18 第三節，現算）；下面是每月匯總，最近 12 個月。全站總數一律顯示；分組（依平台）人數少於 5 人不產生。
// 一律只有匯總，沒有查單一使用者的功能。
import { useQuery } from '@tanstack/react-query';
import { adminApi, type MetricRow } from '../../data/admin.ts';
import { formatDate, formatNumber, t, tOr } from '../../i18n/index.ts';
import { evaluateGates, type Gate, type GateItem } from './gates.ts';
import { FEATURE_ROWS, ONBOARDING_ROWS } from './metricsRows.ts';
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

// 菜名怎麼對到一道菜（14〈AI 整理〉）：顯示筆數，不換成比例（試用期筆數少，比例會誤導）
const DISH_MATCH_METRICS = [
  'cooks_dish_exact',
  'cooks_dish_suffix',
  'cooks_dish_ai',
  'cooks_dish_admin',
  'cooks_dish_none',
  'wishes_dish_exact',
  'wishes_dish_suffix',
  'wishes_dish_other',
  'wishes_dish_none',
] as const;

// 漏斗：發紀錄、想做（新手引導要分步驟，列在 metricsRows.ts）
const FUNNELS: ReadonlyArray<{ id: string; events: readonly string[] }> = [
  { id: 'cook', events: ['cook.start', 'cook.photos_picked', 'cook.publish'] },
  { id: 'wish', events: ['wish.add', 'wish.marked_done', 'wish.cooked'] },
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

function GateRow({ item, weekStarts }: { item: GateItem; weekStarts: readonly string[] }) {
  return (
    <tr className="border-t border-divider align-top">
      <th scope="row" className="p-2 pl-0 text-left font-normal">{t(`admin.gates.item.${item.id}`)}</th>
      <td className="p-2 text-right">
        {item.id === 'weekly' ? (
          item.values.map((v, i) => (
            <div key={weekStarts[i]} className="whitespace-nowrap">
              <span className="text-ink-muted">{t('admin.gates.weekFrom', { date: formatDate(weekStarts[i] ?? '', { month: 'numeric', day: 'numeric', timeZone: 'UTC' }) })}</span>{' '}
              {formatNumber(v)}
            </div>
          ))
        ) : item.id === 'activeOrTotal' ? (
          <>
            <div className="whitespace-nowrap">{t('admin.gates.people', { n: formatNumber(item.values[0] ?? 0) })}</div>
            <div className="whitespace-nowrap">{t('admin.gates.cooks', { n: formatNumber(item.values[1] ?? 0) })}</div>
          </>
        ) : (
          formatNumber(item.values[0] ?? 0)
        )}
      </td>
      <td className="p-2 text-right whitespace-nowrap">{item.thresholds.map((n) => formatNumber(n)).join(' / ')}</td>
      <td className={`p-2 pr-0 text-right whitespace-nowrap ${item.met ? 'font-bold' : 'text-ink-muted'}`}>
        {t(item.met ? 'admin.gates.met' : 'admin.gates.notMet')}
      </td>
    </tr>
  );
}

function GateTable({ gate, weekStarts }: { gate: Gate; weekStarts: readonly string[] }) {
  return (
    <div>
      <h3 className="m-0 mb-1 text-body font-bold">{t(`admin.gates.name.${gate.id}`)}</h3>
      <p className="m-0 mb-2 text-small text-ink-muted">
        {t(`admin.gates.rule.${gate.id}`, { met: gate.metCount, total: gate.items.length })}
        {gate.met && ` ${t('admin.gates.ready')}`}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-caption">
          <thead>
            <tr>
              <th scope="col" className="p-2 pl-0 text-left font-bold">{t('admin.gates.col.item')}</th>
              <th scope="col" className="p-2 text-right font-bold">{t('admin.gates.col.now')}</th>
              <th scope="col" className="p-2 text-right font-bold whitespace-nowrap">{t('admin.gates.col.threshold')}</th>
              <th scope="col" className="p-2 pr-0 text-right font-bold whitespace-nowrap">{t('admin.gates.col.met')}</th>
            </tr>
          </thead>
          <tbody>
            {gate.items.map((i) => (
              <GateRow key={i.id} item={i} weekStarts={weekStarts} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GatesCard() {
  const q = useQuery({ queryKey: ['admin', 'gates'], queryFn: () => adminApi.gates(), retry: false });
  return (
    <Card title={t('admin.gates.title')}>
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.gates.hint')}</p>
      {q.isError ? (
        <ErrorText error={q.error} />
      ) : q.isPending ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <div className="flex flex-col gap-5">
          {evaluateGates(q.data).map((g) => (
            <GateTable key={g.id} gate={g} weekStarts={q.data.weekly_cooks.map((w) => w.starts_on)} />
          ))}
        </div>
      )}
    </Card>
  );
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
      <GatesCard />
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
          <Card title={t('admin.metrics.funnel.onboarding')}>
            <Table months={months} rows={ONBOARDING_ROWS.map((r) => ({ ...r, key: r.id, label: t(`admin.metrics.step.${r.id}`) }))} />
          </Card>
          <Card title={t('admin.metrics.feature.title')}>
            <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.metrics.feature.hint')}</p>
            <Table months={months} rows={FEATURE_ROWS.map((r) => ({ ...r, key: r.id, label: t(`admin.metrics.feature.${r.id}`) }))} />
          </Card>
          <Card>
            <details>
              <summary className="cursor-pointer text-card-title font-bold">{t('admin.metrics.dishMatch.title')}</summary>
              <p className="my-3 text-small text-ink-muted">{t('admin.metrics.dishMatch.hint')}</p>
              <Table months={months} rows={DISH_MATCH_METRICS.map((m) => ({ key: m, metric: m, segment: '', label: t(`admin.metrics.name.${m}`) }))} />
            </details>
          </Card>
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
