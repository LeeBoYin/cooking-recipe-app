// 操作紀錄：誰、什麼時間、做了什麼。只能看，不能修改或刪除（資料庫只能新增）。
import { useInfiniteQuery } from '@tanstack/react-query';
import { adminApi, type AuditLog } from '../../data/admin.ts';
import { formatDate, t, tOr } from '../../i18n/index.ts';
import { Card, ErrorText } from './ui.tsx';
import { LoadMore } from '../../ui/LoadMore.tsx';

function shortId(id: string | null): string {
  return id ? id.slice(-6) : '';
}

// 設定的修改要看得到前後的值；其他操作的細節只有代號與數字
function Detail({ log }: { log: AuditLog }) {
  const d = log.detail;
  if (log.action === 'config.update') {
    const before = (d.before ?? {}) as Record<string, number | boolean>;
    const after = (d.after ?? {}) as Record<string, number | boolean>;
    const keys = Object.keys(after).filter((k) => before[k] !== after[k]);
    return (
      <>
        {keys.map((k) => (
          <span key={k}>
            {tOr(`admin.logs.config.${k}`, k)}：{String(before[k])} → {String(after[k])}
          </span>
        ))}
      </>
    );
  }
  if (log.action === 'user.plan') {
    return (
      <>
        {tOr(`admin.user.plan.${String(d.before)}`, String(d.before))} →{' '}
        {tOr(`admin.user.plan.${String(d.after)}`, String(d.after))}
      </>
    );
  }
  if (log.action === 'seasonal_card.update') {
    return t('admin.logs.seasonal', { month: String(d.month), status: tOr(`admin.seasonal.status.${String(d.status)}`, '') });
  }
  if (log.action === 'seasonal_link.hide' || log.action === 'seasonal_link.restore') {
    return t('admin.logs.seasonalLink', { month: String(d.month), item: String(d.item), title: String(d.title) });
  }
  if (log.action === 'invite.send') {
    const befriend = t(d.befriend_inviter === true ? 'admin.logs.befriend.yes' : 'admin.logs.befriend.no');
    // 只有舊紀錄會是進階方案；免費是預設值，不寫出來
    return d.plan === 'plus' ? t('admin.logs.inviteSendPlus', { befriend }) : befriend;
  }
  if (log.action === 'errors.seen') {
    return (d.problems as string[]).map((code) => tOr(`admin.health.${code}`, code)).join('、');
  }
  if (log.action === 'dish_name.review') return tOr(`admin.dict.status.${String(d.status)}`, '');
  if (log.action === 'dish.correct') {
    // 一個菜名原本可能對到不只一道；維持現在的時前後是同一道。null 是還沒對到
    const from = (d.from ?? []) as ReadonlyArray<{ name: string } | null>;
    return (
      <>
        {from.map((x) => x?.name ?? t('admin.logs.dish.unmatched')).join('、')} → {(d.to as { name: string }).name}
      </>
    );
  }
  if (log.action === 'invite.extend') return t('admin.logs.extend', { days: Number(d.days) });
  return null;
}

export function LogsPage() {
  const logs = useInfiniteQuery({
    queryKey: ['admin', 'logs'],
    queryFn: ({ pageParam }) => adminApi.auditLogs(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.length >= 50 ? last[last.length - 1]!.created_at : undefined),
  });
  const rows = logs.data?.pages.flat() ?? [];

  return (
    <Card title={t('admin.logs.title')}>
      <p className="m-0 mb-2 text-small text-ink-muted">{t('admin.logs.hint')}</p>
      {logs.isError ? (
        <ErrorText error={logs.error} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t(logs.isPending ? 'common.loading' : 'admin.logs.empty')}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((l) => (
            <li key={l.id} className="flex flex-col gap-0.5 border-t border-divider py-2.5 first:border-t-0">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-bold">{tOr(`admin.action.${l.action}`, l.action)}</span>
                {l.target_id && <span className="font-mono text-small text-ink-muted">{l.target_type}:{shortId(l.target_id)}</span>}
              </div>
              <div className="flex flex-wrap gap-x-3 text-small text-ink-muted">
                <span>{formatDate(l.created_at, { dateStyle: 'medium', timeStyle: 'medium' })}</span>
                <span>{l.admin_name ?? '—'}</span>
                <Detail log={l} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <LoadMore query={logs} />
    </Card>
  );
}
