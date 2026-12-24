// AI 用量：本月（或前 12 個月任選）的費用與預算進度、和 Claude Console 硬上限的距離、依任務與模型的用量、使用者排行，
// 下面接異常清單與各任務使用的模型。只有統計與暱稱，沒有任何使用者輸入的內容（02 L）。
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { adminApi, blockedRate, usageMonths, type AiUsage, type BudgetState } from '../../data/admin.ts';
import { formatDate, formatNumber, t, tOr } from '../../i18n/index.ts';
import { AiAlertsCard } from './AiAlerts.tsx';
import { Card, ErrorText, field } from './ui.tsx';

const BAR: Record<BudgetState, string> = { ok: 'bg-ink', degraded: 'bg-brand', exhausted: 'bg-error' };

export function useUsd() {
  return (n: number) => formatNumber(n, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function BudgetCard({ usage, current }: { usage: AiUsage; current: boolean }) {
  const usd = useUsd();
  const pct = Math.min(usage.ratio, 1) * 100;
  const c = usage.console;
  return (
    <Card title={t('admin.ai.budget.title')}>
      <p className="m-0 text-body">
        {t('admin.ai.budget.summary', { spent: usd(usage.spent_usd), budget: usd(usage.budget_usd), calls: formatNumber(usage.call_count) })}
      </p>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-label={t('admin.ai.budget.title')}
        className="mt-2 h-3 w-full overflow-hidden rounded-full bg-divider"
      >
        <div className={`h-full rounded-full ${BAR[usage.state]}`} style={{ width: `${pct}%` }} />
      </div>
      <p className={`m-0 mt-2 text-caption ${usage.state === 'ok' ? 'text-ink-muted' : 'font-bold text-error'}`}>
        {t(`admin.ai.budget.state.${usage.state}`, { percent: formatNumber(usage.ratio, { style: 'percent', maximumFractionDigits: 1 }) })}
      </p>
      {!current && <p className="m-0 mt-1 text-small text-ink-muted">{t('admin.ai.budget.pastNote')}</p>}
      <hr className="my-3 border-0 border-t border-divider" />
      <h3 className="m-0 mb-1 text-caption font-bold">{t('admin.ai.console.title')}</h3>
      <p className="m-0 text-caption">
        {t('admin.ai.console.summary', { cap: usd(c.hard_cap_usd), budget: usd(c.budget_usd), margin: usd(Math.abs(c.margin_usd)) })}
      </p>
      {c.margin_usd < 0 && (
        <p role="alert" className="m-0 mt-1 text-caption font-bold text-error">{t('admin.ai.console.over')}</p>
      )}
      {c.spent_vs_cap_ratio !== null && (
        <p className="m-0 mt-1 text-small text-ink-muted">
          {t('admin.ai.console.spentVsCap', { percent: formatNumber(c.spent_vs_cap_ratio, { style: 'percent', maximumFractionDigits: 1 }) })}
        </p>
      )}
      <p className="m-0 mt-1 text-small text-ink-muted">{t('admin.ai.console.hint')}</p>
    </Card>
  );
}

const TH = 'py-1 pr-3 text-right font-normal whitespace-nowrap';
const TD = 'py-1 pr-3 text-right whitespace-nowrap tabular-nums';

function TaskTable({ usage }: { usage: AiUsage }) {
  const usd = useUsd();
  const n = (v: number) => formatNumber(v);
  return (
    <Card title={t('admin.ai.tasks.title')}>
      {usage.by_task.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('admin.ai.tasks.empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-caption">
            <thead>
              <tr className="text-small text-ink-muted">
                <th className="py-1 pr-3 font-normal">{t('admin.settings.ai.models.task')}</th>
                <th className="py-1 pr-3 font-normal">{t('admin.settings.ai.models.model')}</th>
                <th className={TH}>{t('admin.ai.tasks.calls')}</th>
                <th className={TH}>{t('admin.ai.tasks.input')}</th>
                <th className={TH}>{t('admin.ai.tasks.output')}</th>
                <th className={TH}>{t('admin.ai.tasks.cacheRead')}</th>
                <th className={TH}>{t('admin.ai.tasks.cacheWrite')}</th>
                <th className={TH}>{t('admin.ai.tasks.cost')}</th>
                <th className={TH}>{t('admin.ai.tasks.failures')}</th>
                <th className={TH}>{t('admin.ai.tasks.blocked')}</th>
              </tr>
            </thead>
            <tbody>
              {usage.by_task.map((r) => {
                const rate = blockedRate(r);
                return (
                  <tr key={`${r.task}/${r.model}`} className="border-t border-divider">
                    <td className="py-1 pr-3 whitespace-nowrap">{tOr(`admin.settings.ai.task.${r.task}`, r.task)}</td>
                    <td className="py-1 pr-3 break-all">{r.model}</td>
                    <td className={TD}>{n(r.calls)}</td>
                    <td className={TD}>{n(r.input_tokens)}</td>
                    <td className={TD}>{n(r.output_tokens)}</td>
                    <td className={TD}>{n(r.cache_read_tokens)}</td>
                    <td className={TD}>{n(r.cache_write_tokens)}</td>
                    <td className={TD}>{usd(r.cost_usd)}</td>
                    <td className={TD}>{n(r.failures)}</td>
                    <td className={TD}>
                      {rate === null ? '—' : (
                        <span title={t('admin.ai.tasks.blockedDetail', { passed: formatNumber(r.passed), rewritten: formatNumber(r.rewritten), blocked: formatNumber(r.blocked) })}>
                          {formatNumber(rate, { style: 'percent', maximumFractionDigits: 1 })}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="m-0 mt-2 text-small text-ink-muted">{t('admin.ai.tasks.hint')}</p>
    </Card>
  );
}

function TopUsers({ usage }: { usage: AiUsage }) {
  const usd = useUsd();
  return (
    <Card title={t('admin.ai.users.title')}>
      {usage.top_users.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('admin.ai.users.empty')}</p>
      ) : (
        <ol className="m-0 list-none p-0">
          {usage.top_users.map((u, i) => (
            <li key={u.user_id} className="flex items-baseline gap-3 border-t border-divider py-2 text-caption first:border-t-0">
              <span className="w-6 text-ink-muted tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 font-bold break-words">{u.display_name ?? '—'}</span>
              <span className="tabular-nums">{usd(u.cost_usd)}</span>
              <span className="w-24 text-right text-ink-muted tabular-nums">
                {t('admin.ai.users.calls', { count: formatNumber(u.calls) })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

// 各任務使用的模型：唯讀，要換模型改後端的設定檔
function ModelsCard() {
  const models = useQuery({ queryKey: ['admin', 'ai-models'], queryFn: adminApi.aiModels });
  return (
    <Card title={t('admin.settings.ai.models.title')}>
      <p className="m-0 mb-2 text-small text-ink-muted">{t('admin.settings.ai.models.hint')}</p>
      {models.isError ? (
        <ErrorText error={models.error} />
      ) : (
        <table className="w-full border-collapse text-left text-caption">
          <thead>
            <tr className="text-small text-ink-muted">
              <th className="py-1 pr-2 font-normal">{t('admin.settings.ai.models.task')}</th>
              <th className="py-1 pr-2 font-normal">{t('admin.settings.ai.models.model')}</th>
              <th className="py-1 pr-2 font-normal">{t('admin.settings.ai.models.effort')}</th>
              <th className="py-1 font-normal">{t('admin.settings.ai.models.maxTokens')}</th>
            </tr>
          </thead>
          <tbody>
            {(models.data ?? []).map((m) => (
              <tr key={m.task} className="border-t border-divider">
                <td className="py-1 pr-2">{tOr(`admin.settings.ai.task.${m.task}`, m.task)}</td>
                <td className="py-1 pr-2 break-all">{m.model}</td>
                <td className="py-1 pr-2">
                  {m.effort}
                  {m.thinking === 'off' && <> · {t('admin.settings.ai.models.thinkingOff')}</>}
                </td>
                <td className="py-1">{m.max_output_tokens}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function AiUsagePage() {
  const months = useMemo(() => usageMonths(new Date()), []);
  const [month, setMonth] = useState(months[0]!);
  const current = month === months[0];
  const usage = useQuery({
    queryKey: ['admin', 'ai-usage', current ? 'current' : month],
    queryFn: () => adminApi.aiUsage(current ? undefined : month),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-card-title font-bold">{t('admin.ai.title')}</h1>
        <label className="flex items-center gap-2 text-caption">
          <span className="font-bold">{t('admin.ai.month')}</span>
          <select className={field} value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {formatDate(`${m}-01T00:00:00Z`, { year: 'numeric', month: 'long', timeZone: 'UTC' })}
                {m === months[0] ? t('admin.ai.monthCurrent') : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {usage.isError ? (
        <ErrorText error={usage.error} />
      ) : usage.isPending ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <>
          <BudgetCard usage={usage.data} current={current} />
          <TaskTable usage={usage.data} />
          <TopUsers usage={usage.data} />
        </>
      )}
      <AiAlertsCard />
      <ModelsCard />
    </div>
  );
}
