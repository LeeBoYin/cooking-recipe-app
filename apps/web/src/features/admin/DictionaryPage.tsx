// 字典審查（02 N、07 第四節）：認不出來的菜名（兩個人以上寫過），和 AI 對到哪一道菜的抽查。
// 只有菜名與人數；不知道是誰寫的，也看不到紀錄內文。字典的正式修改走程式碼審查，這裡只標記。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { adminApi, type DishReviewStatus } from '../../data/admin.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { btn, Card, ErrorText } from './ui.tsx';

const FILTERS: ReadonlyArray<DishReviewStatus | 'all'> = ['new', 'seen', 'skip', 'all'];

function Unmatched() {
  const [status, setStatus] = useState<DishReviewStatus | 'all'>('new');
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['admin', 'unmatched', status], queryFn: () => adminApi.unmatchedDishes(status), retry: false });
  const review = useMutation({
    mutationFn: (v: { key: string; status: DishReviewStatus }) => adminApi.reviewDishName(v.key, v.status),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['admin', 'unmatched'] }),
  });
  const rows = list.data ?? [];
  return (
    <Card title={t('admin.dict.unmatched.title')}>
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.dict.unmatched.hint')}</p>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('admin.dict.filter')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={status === f} className={`${btn} ${status === f ? 'bg-brand-soft' : ''}`} onClick={() => setStatus(f)}>
            {t(`admin.dict.status.${f}`)}
          </button>
        ))}
      </div>
      {list.isError ? (
        <ErrorText error={list.error} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t(list.isPending ? 'common.loading' : 'admin.dict.unmatched.empty')}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((r) => (
            <li key={r.name_key} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-divider py-2.5 first:border-t-0">
              <div className="min-w-0 flex-1">
                <div className="font-bold break-words">{r.name}</div>
                <div className="text-small text-ink-muted">
                  {t('admin.dict.counts', { users: r.user_count, cooks: r.cook_count })}　{formatDate(r.last_seen_at, { dateStyle: 'medium' })}
                </div>
              </div>
              <div className="flex gap-2">
                {(['seen', 'skip', 'new'] as const)
                  .filter((s) => s !== r.review_status)
                  .map((s) => (
                    <button key={s} type="button" className={btn} disabled={review.isPending} onClick={() => review.mutate({ key: r.name_key, status: s })}>
                      {t(`admin.dict.action.${s}`)}
                    </button>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {review.isError && <ErrorText error={review.error} />}
    </Card>
  );
}

function AiMatched() {
  const list = useQuery({ queryKey: ['admin', 'ai-matched'], queryFn: () => adminApi.aiMatchedDishes(), retry: false });
  const rows = list.data ?? [];
  return (
    <Card title={t('admin.dict.ai.title')}>
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.dict.ai.hint')}</p>
      {list.isError ? (
        <ErrorText error={list.error} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t(list.isPending ? 'common.loading' : 'admin.dict.ai.empty')}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((r) => (
            <li key={`${r.name}-${r.dish_id}`} className="flex flex-wrap items-baseline gap-x-3 border-t border-divider py-2.5 first:border-t-0">
              <span className="font-bold">{r.name}</span>
              <span className="text-ink-muted">→ {r.dish_name}</span>
              <span className="text-small text-ink-muted">{t('admin.dict.counts', { users: r.user_count, cooks: r.cook_count })}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function DictionaryPage() {
  return (
    <div className="flex flex-col gap-4">
      <Unmatched />
      <AiMatched />
    </div>
  );
}
