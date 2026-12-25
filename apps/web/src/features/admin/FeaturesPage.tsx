// 數據的「功能」（02 N、14 第四節）：每月匯總，選一個月看。只有全站的次數；依平台少於 5 人不產生。
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { adminApi } from '../../data/admin.ts';
import { formatDate, formatNumber, t, tOr } from '../../i18n/index.ts';
import { Meter, MeterList, NumberTable, percent, TrendChart } from './charts.tsx';
import { DISH_MATCH, FEATURE_GROUPS, FEATURE_ROWS, FUNNELS, ONBOARDING_ROWS, SITE_METRICS } from './metricsRows.ts';
import { Card, ErrorText, field } from './ui.tsx';

function fmt(metric: string, value: number): string {
  if (metric === 'cook_authors_ratio') return percent(value);
  if (metric === 'ai_cost_usd') return `US$${formatNumber(value, { maximumFractionDigits: 2 })}`;
  return formatNumber(value);
}

type Row = { key: string; label: string; metric: string; segment: string };
const site = (metric: string, label: string): Row => ({ key: metric, metric, segment: '', label });
const siteRows = () => SITE_METRICS.map((m) => site(m, t(`admin.metrics.name.${m}`)));
const eventRow = (e: string) => site(`event:${e}`, tOr(`admin.metrics.event.${e}`, e));
const onboardingRows = (): Row[] => ONBOARDING_ROWS.map((r) => ({ ...r, key: r.id, label: t(`admin.metrics.step.${r.id}`) }));
const featureRows = (): Row[] => FEATURE_ROWS.map((r) => ({ ...r, key: r.id, label: t(`admin.metrics.feature.${r.id}`) }));

const monthName = (m: string) => formatDate(`${m}-01`, { year: 'numeric', month: 'long', timeZone: 'UTC' });

export function FeaturesPage() {
  const q = useQuery({ queryKey: ['admin', 'metrics'], queryFn: () => adminApi.productMetrics(), retry: false });
  const [picked, setPicked] = useState<string | null>(null);
  const data = q.data ?? [];
  const months = [...new Set(data.map((r) => r.month))].sort();
  if (!q.data || months.length === 0) {
    return (
      <Card title={t('admin.metrics.title')}>
        {q.isError ? <ErrorText error={q.error} /> : <p className="m-0 text-caption text-ink-muted">{t(q.isPending ? 'common.loading' : 'admin.metrics.empty')}</p>}
      </Card>
    );
  }
  const month = picked ?? months.at(-1)!;
  const values = new Map(data.map((r) => [`${r.month}|${r.metric}|${r.segment}`, r.value]));
  const read = (r: Row, m = month) => values.get(`${m}|${r.metric}|${r.segment}`) ?? null;

  // 一組裡和最多的那一項比；total 是和全部加起來比（分成幾種的）
  const meters = (rows: readonly Row[], total = false) => {
    const all = rows.map((r) => read(r) ?? 0);
    const base = total ? all.reduce((a, b) => a + b, 0) : Math.max(...all);
    return rows.map((r, i) => {
      const value = read(r);
      return <Meter key={r.key} label={r.label} value={value === null ? '—' : fmt(r.metric, value)} share={base > 0 ? all[i]! / base : 0} />;
    });
  };

  const platformRows: Row[] = [...new Set(data.filter((r) => r.segment.startsWith('platform:')).map((r) => r.segment))]
    .sort()
    .map((s) => ({ key: s, metric: 'event:app.open', segment: s, label: tOr(`admin.metrics.${s}`, s) }));
  const dishRows = (id: 'cooks' | 'wishes') => DISH_MATCH[id].map((m) => site(m, t(`admin.metrics.name.${m}`)));
  const tableRows = [...siteRows(), ...FUNNELS.flatMap((f) => f.events.map(eventRow)), ...onboardingRows(), ...featureRows(), ...dishRows('cooks'), ...dishRows('wishes')];
  const newest = months.toReversed();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <select aria-label={t('admin.metrics.month')} className={field} value={month} onChange={(e) => setPicked(e.target.value)}>
          {newest.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        <span className="text-small text-ink-muted">{t('admin.metrics.hint')}</span>
      </div>
      <Card title={t('admin.metrics.title')}>
        <div className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-3 md:gap-x-8">
          {siteRows().map((r) => (
            <TrendChart
              key={r.key}
              title={r.label}
              points={months.map((m) => ({ label: m, value: read(r, m) }))}
              selected={months.indexOf(month)}
              format={(n) => fmt(r.metric, n)}
            />
          ))}
        </div>
      </Card>
      <Card title={t('admin.metrics.funnel.title')}>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 md:gap-x-8">
          {FUNNELS.map((f) => (
            <MeterList key={f.id} title={t(`admin.metrics.funnel.${f.id}`)}>{meters(f.events.map(eventRow))}</MeterList>
          ))}
          <MeterList title={t('admin.metrics.funnel.onboarding')}>{meters(onboardingRows())}</MeterList>
        </div>
      </Card>
      <Card title={t('admin.metrics.feature.title')}>
        <p className="m-0 mb-4 text-small text-ink-muted">{t('admin.metrics.feature.hint')}</p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 md:gap-x-8">
          {FEATURE_GROUPS.map((g) => (
            <MeterList key={g.id} title={t(`admin.metrics.group.${g.id}`)}>
              {meters(featureRows().filter((r) => (g.rows as readonly string[]).includes(r.key)).map((r) => ({ ...r, label: r.label.split('：').at(-1)! })))}
            </MeterList>
          ))}
          <MeterList title={t('admin.metrics.platformTitle')}>
            {platformRows.length === 0 ? <li className="text-caption text-ink-muted">{t('admin.metrics.platformEmpty')}</li> : meters(platformRows, true)}
          </MeterList>
        </div>
      </Card>
      <Card>
        <details>
          <summary className="cursor-pointer text-card-title font-bold">{t('admin.metrics.dishMatch.title')}</summary>
          <p className="my-3 text-small text-ink-muted">{t('admin.metrics.dishMatch.hint')}</p>
          <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
            <MeterList>{meters(dishRows('cooks'), true)}</MeterList>
            <MeterList>{meters(dishRows('wishes'), true)}</MeterList>
          </div>
        </details>
      </Card>
      <NumberTable
        title={t('admin.metrics.table')}
        head={[t('admin.metrics.table.item'), ...newest]}
        rows={tableRows.map((r) => [r.label, ...newest.map((m) => { const v = read(r, m); return v === null ? '—' : fmt(r.metric, v); })])}
      />
    </div>
  );
}
