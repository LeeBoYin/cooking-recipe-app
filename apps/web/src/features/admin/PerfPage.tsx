// 效能（02 N、14 第四節）：最上面 5 格 p75，下面依版本、依畫面。只有匯總，不回單筆，不看人數、只寫筆數。
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { TRACK_PLATFORMS, type PerfMetric, type TrackPlatform } from '@zhusha/core';
import { adminApi, type AdminPerf, type PerfCell, type PerfFilter, type PerfRating } from '../../data/admin.ts';
import { formatDate, formatNumber, t } from '../../i18n/index.ts';
import { HEADLINE, MIN_COUNT, perfText, SCREENS, versionRows, WORSE_RATIO } from './perf.ts';
import { Card, ErrorText, field } from './ui.tsx';

const COMMIT_URL = 'https://github.com/LeeBoYin/cooking-recipe-app/commit/';

const TAG: Record<PerfRating, string> = {
  good: 'border-line text-ink',
  fair: 'border-brand bg-brand-soft text-ink',
  poor: 'border-error text-error',
};

// 筆數太少時連評等一起變灰
function Rating({ cell: { rating, count } }: { cell: PerfCell }) {
  return (
    <span className={`rounded-tag border border-solid px-1.5 py-0.5 text-small font-bold whitespace-nowrap ${count < MIN_COUNT ? 'border-line text-ink-muted' : TAG[rating]}`}>
      {t(`admin.perf.rating.${rating}`)}
    </span>
  );
}

function Headline({ metric, cell }: { metric: (typeof HEADLINE)[number]; cell: PerfCell | undefined }) {
  const few = !cell || cell.count < MIN_COUNT;
  return (
    <li className={`flex flex-col gap-1 rounded-card border border-solid border-line p-3 ${few ? 'text-ink-muted' : ''}`}>
      <span className="text-small text-ink-muted">{t(`admin.perf.metric.${metric}`)}</span>
      <span className="text-card-title font-bold">{cell ? perfText(metric, cell.p75) : '—'}</span>
      <span className="mt-auto flex flex-wrap items-center gap-2">
        {cell && <Rating cell={cell} />}
        <span className="text-small text-ink-muted">{t('admin.perf.count', { n: formatNumber(cell?.count ?? 0) })}</span>
      </span>
    </li>
  );
}

const TH_FIRST = 'p-2 pl-0 text-left font-bold whitespace-nowrap';
const TH = 'p-2 text-right font-bold whitespace-nowrap';
const TD = 'p-2 text-right whitespace-nowrap';

function Value({ metric, cell, value = cell?.p75 }: { metric: PerfMetric; cell: PerfCell | undefined; value?: number }) {
  if (!cell || value === undefined) return <span className="text-ink-muted">—</span>;
  return <span className={cell.count < MIN_COUNT ? 'text-ink-muted' : ''}>{perfText(metric, value)}</span>;
}

function Versions({ versions }: { versions: AdminPerf['versions'] }) {
  return (
    <Card title={t('admin.perf.versions.title')}>
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.perf.versions.hint', { percent: WORSE_RATIO * 100 })}</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-caption">
          <thead>
            <tr>
              <th scope="col" className={TH_FIRST}>{t('admin.perf.versions.col.version')}</th>
              <th scope="col" className={TH}>{t('admin.perf.versions.col.first')}</th>
              <th scope="col" className={TH}>{t('admin.perf.versions.col.count')}</th>
              {HEADLINE.map((m) => <th key={m} scope="col" className={TH}>{t(`admin.perf.metric.${m}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {versionRows(versions).map((v) => (
              <tr key={v.build_id} className="border-0 border-t border-solid border-divider align-top">
                <th scope="row" className="p-2 pl-0 text-left font-normal whitespace-nowrap">
                  {v.build_id ? (
                    <a href={`${COMMIT_URL}${v.build_id}`} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-4">{v.build_id}</a>
                  ) : (
                    t('admin.perf.versions.local')
                  )}
                </th>
                <td className={TD}>{formatDate(v.first_at, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</td>
                <td className={TD}>{formatNumber(v.count)}</td>
                {v.cells.map(({ metric, cell, worse }) => (
                  <td key={metric} className={TD}>
                    <Value metric={metric} cell={cell} />
                    {worse !== null && (
                      <div className="text-small font-bold text-error">
                        {metric === 'cls' ? t('admin.perf.versions.worse.cls') : t('admin.perf.versions.worse', { percent: worse })}
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const SCREEN_COLS = ['screen', 'nav', 'wait', 'paint', 'cached', 'inp', 'cls'] as const;

function Screens({ screens }: { screens: AdminPerf['screens'] }) {
  return (
    <Card title={t('admin.perf.screens.title')}>
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.perf.screens.hint')}</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-caption">
          <thead>
            <tr>
              {SCREEN_COLS.map((c, i) => <th key={c} scope="col" className={i === 0 ? TH_FIRST : TH}>{t(`admin.perf.screens.col.${c}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {SCREENS.map((id) => {
              const m = screens.find((s) => s.screen === id)?.metrics ?? {};
              return (
                <tr key={id} className="border-0 border-t border-solid border-divider">
                  <th scope="row" className="p-2 pl-0 text-left font-normal whitespace-nowrap">{t(`admin.perf.screen.${id}`)}</th>
                  <td className={TD}>
                    <span className="inline-flex items-center gap-2">
                      {m.nav && <Rating cell={m.nav} />}
                      <Value metric="nav" cell={m.nav} />
                    </span>
                  </td>
                  <td className={TD}><Value metric="nav" cell={m.nav} value={m.nav?.wait_p75} /></td>
                  <td className={TD}><Value metric="nav" cell={m.nav} value={m.nav?.paint_p75} /></td>
                  <td className={`${TD} ${(m.nav?.count ?? 0) < MIN_COUNT ? 'text-ink-muted' : ''}`}>
                    {m.nav ? t('admin.perf.screens.cached', { cached: formatNumber(m.nav.cached_count ?? 0), total: formatNumber(m.nav.count) }) : '—'}
                  </td>
                  <td className={TD}><Value metric="screen_inp" cell={m.screen_inp} /></td>
                  <td className={TD}><Value metric="screen_cls" cell={m.screen_cls} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Filters({ filter, onChange }: { filter: PerfFilter; onChange: (f: PerfFilter) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <select aria-label={t('admin.perf.days.label')} className={field} value={filter.days} onChange={(e) => onChange({ ...filter, days: e.target.value === '30' ? 30 : 7 })}>
        {[7, 30].map((n) => <option key={n} value={n}>{t('admin.perf.days', { n })}</option>)}
      </select>
      <select
        aria-label={t('admin.perf.platform.label')}
        className={field}
        value={filter.platform ?? ''}
        onChange={(e) => onChange({ ...filter, platform: (e.target.value || null) as TrackPlatform | null })}
      >
        <option value="">{t('admin.perf.platform.all')}</option>
        {TRACK_PLATFORMS.map((p) => <option key={p} value={p}>{t(`admin.metrics.platform:${p}`)}</option>)}
      </select>
      <select
        aria-label={t('admin.perf.installed.label')}
        className={field}
        value={filter.installed === null ? '' : String(filter.installed)}
        onChange={(e) => onChange({ ...filter, installed: e.target.value === '' ? null : e.target.value === 'true' })}
      >
        <option value="">{t('admin.perf.installed.all')}</option>
        <option value="true">{t('admin.perf.installed.yes')}</option>
        <option value="false">{t('admin.perf.installed.no')}</option>
      </select>
    </div>
  );
}

export function PerfPage() {
  const [filter, setFilter] = useState<PerfFilter>({ days: 7, platform: null, installed: null });
  const q = useQuery({ queryKey: ['admin', 'perf', filter], queryFn: () => adminApi.perf(filter), retry: false });
  return (
    <div className="flex flex-col gap-4">
      <Filters filter={filter} onChange={setFilter} />
      <Card title={t('admin.perf.title', { days: filter.days })}>
        <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.perf.hint', { min: MIN_COUNT })}</p>
        {q.isError ? (
          <ErrorText error={q.error} />
        ) : q.isPending ? (
          <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
        ) : q.data.versions.length === 0 ? (
          <p className="m-0 text-caption text-ink-muted">{t('admin.perf.empty')}</p>
        ) : (
          <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 md:grid-cols-5">
            {HEADLINE.map((m) => <Headline key={m} metric={m} cell={q.data.summary[m]} />)}
          </ul>
        )}
      </Card>
      {q.data && q.data.versions.length > 0 && (
        <>
          <Versions versions={q.data.versions} />
          <Screens screens={q.data.screens} />
        </>
      )}
    </div>
  );
}
