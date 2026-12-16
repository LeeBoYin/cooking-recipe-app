// 總覽（02 N）：註冊人數、活躍人數、待接受的邀請、本月 AI 費用、儲存空間用量、近期錯誤數。只有統計。
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '../../data/admin.ts';
import { formatNumber, t, tOr } from '../../i18n/index.ts';
import { Card, ErrorText } from './ui.tsx';

function mb(bytes: number): string {
  return `${formatNumber(Math.round((bytes / 1024 / 1024) * 10) / 10)} MB`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-card border border-line p-3">
      <div className="text-small text-ink-muted">{label}</div>
      <div className="text-card-title font-bold">{value}</div>
      {hint && <div className="text-small text-ink-muted">{hint}</div>}
    </div>
  );
}

export function OverviewPage() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => adminApi.overview(), retry: false });
  const o = q.data;
  return (
    <Card title={t('admin.overview.title')}>
      {q.isError ? (
        <ErrorText error={q.error} />
      ) : !o ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <>
        {(o.health_problems ?? []).length > 0 && (
          <div role="alert" className="mb-3 rounded-card border-2 border-error px-4 py-3">
            <div className="font-bold">{t('admin.health.title')}</div>
            <ul className="m-0 my-1 pl-5">
              {(o.health_problems ?? []).map((code) => (
                <li key={code}>{tOr(`admin.health.${code}`, code)}</li>
              ))}
            </ul>
            <div className="text-small text-ink-muted">{t('admin.health.hint')}</div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Stat label={t('admin.overview.registered')} value={formatNumber(o.registered_users)} />
          <Stat label={t('admin.overview.active')} value={formatNumber(o.active_users_30d)} hint={t('admin.overview.activeHint')} />
          <Stat label={t('admin.overview.feedback')} value={formatNumber(o.new_feedback)} />
          <Stat label={t('admin.overview.pending')} value={formatNumber(o.pending_invites)} />
          <Stat
            label={t('admin.overview.ai')}
            value={`US$${formatNumber(o.ai_spent_usd, { maximumFractionDigits: 2 })}`}
            hint={t('admin.overview.aiHint', { budget: formatNumber(o.ai_budget_usd, { maximumFractionDigits: 2 }) })}
          />
          <Stat label={t('admin.overview.storage')} value={mb(o.storage_bytes)} hint={t('admin.overview.storageHint', { db: mb(o.database_bytes) })} />
          <Stat
            label={t('admin.overview.errors')}
            value={formatNumber(o.errors_7d)}
            hint={t('admin.overview.errorsHint', { critical: formatNumber(o.critical_errors_7d) })}
          />
        </div>
        </>
      )}
    </Card>
  );
}
