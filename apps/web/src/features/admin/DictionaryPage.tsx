// 字典審查（02 N、07 第四節）：字典裡沒有的菜名、AI 不同意的、AI 對應的抽查。
// 都以菜名為單位，哪些可以列由資料庫決定；不知道是誰寫的，也不顯示人數、筆數與時間。字典的正式修改走程式碼審查。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { adminApi, listDishOptions, type AiMatchedDish, type DishReviewStatus } from '../../data/admin.ts';
import { t } from '../../i18n/index.ts';
import { searchDishes, suggestionText, unmatchedText } from './dictionary.ts';
import { btn, btnPrimary, Card, ErrorText, field, useCopy } from './ui.tsx';

const FILTERS: ReadonlyArray<DishReviewStatus | 'all'> = ['new', 'seen', 'skip', 'all'];

function Unmatched() {
  const [status, setStatus] = useState<DishReviewStatus | 'all'>('new');
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['admin', 'unmatched', status], queryFn: () => adminApi.unmatchedDishes(status), retry: false });
  const review = useMutation({
    mutationFn: (v: { key: string; status: DishReviewStatus }) => adminApi.reviewDishName(v.key, v.status),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'unmatched'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
    },
  });
  const { copied, copy } = useCopy();
  const rows = list.data ?? [];
  const text = unmatchedText(rows);
  return (
    <Card title={t('admin.dict.unmatched.title')}>
      <p className="m-0 mb-3 text-small text-ink-muted">{t('admin.dict.unmatched.hint')}</p>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('admin.dict.filter')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={status === f} className={`${btn} ${status === f ? 'bg-brand-soft!' : ''}`} onClick={() => setStatus(f)}>
            {t(`admin.dict.status.${f}`)}
          </button>
        ))}
        {text !== '' && (
          <button type="button" className={`${btn} ml-auto`} onClick={() => copy('unmatched', text)}>
            {t(copied === 'unmatched' ? 'admin.copied' : 'admin.dict.unmatched.copy')}
          </button>
        )}
      </div>
      {list.isError ? (
        <ErrorText error={list.error} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t(list.isPending ? 'common.loading' : 'admin.dict.unmatched.empty')}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((r) => (
            <li key={r.name_key} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-divider py-2.5 first:border-t-0">
              <div className="min-w-0 flex-1 break-words">
                <div className="font-bold">{r.name}</div>
                {r.suggestion && <div className="text-small text-ink-muted">{suggestionText(r.suggestion)}</div>}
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

// 從字典選一道菜。先選、再按確定：改了之後這個菜名就不在清單裡，按錯不好找回來
function DishPicker({ row, suggestion, pending, onPick }: { row: AiMatchedDish; suggestion: string; pending: boolean; onPick: (dish: { id: string; name: string }) => void }) {
  const id = useId();
  const [query, setQuery] = useState(suggestion);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const options = useQuery({ queryKey: ['admin', 'dish-options'], queryFn: listDishOptions, staleTime: Infinity, retry: false });
  const found = searchDishes(options.data ?? [], query).filter((d) => d.id !== row.dish_id);
  return (
    <div className="mt-2 flex w-full flex-col gap-2 rounded-card bg-brand-soft p-3">
      <label htmlFor={id} className="text-caption font-bold">{t('admin.dict.correct.search')}</label>
      <input
        id={id}
        autoFocus
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPicked(null);
        }}
        className={`${field} w-full`}
      />
      {options.isError ? (
        <ErrorText error={options.error} />
      ) : options.isPending ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : found.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {found.map((d) => (
            <button key={d.id} type="button" aria-pressed={picked?.id === d.id} className={`${btn} ${picked?.id === d.id ? 'bg-surface!' : ''}`} onClick={() => setPicked(d)}>
              {d.name}
            </button>
          ))}
        </div>
      ) : (
        query.trim() !== '' && <p className="m-0 text-caption text-ink-muted">{t('admin.dict.correct.none')}</p>
      )}
      {picked && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btnPrimary} disabled={pending} onClick={() => onPick(picked)}>
            {t('admin.dict.correct.submit', { name: picked.name })}
          </button>
          <span className="text-small text-ink-muted">{t('admin.dict.correct.hint', { name: row.name })}</span>
        </div>
      )}
    </div>
  );
}

// 「AI 不同意的」與「AI 對應的抽查」共用：一行一個菜名，可以修正
function CorrectableList<T extends AiMatchedDish>({
  title, hint, empty, queryKey, load, line, suggest, canKeep = false,
}: {
  title: string;
  hint: string;
  empty: string;
  queryKey: string;
  load: () => Promise<T[]>;
  line: (row: T) => ReactNode;
  suggest?: (row: T) => string;
  canKeep?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['admin', 'dict', queryKey], queryFn: load, retry: false });
  const correct = useMutation({
    mutationFn: (v: { name: string; dish: { id: string; name: string } }) => adminApi.correctDish(v.name, v.dish.id),
    onSuccess: () => setOpen(null),
    // 同一個菜名可能兩塊都有，一起重讀；操作紀錄也多一筆
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['admin', 'dict'] }), qc.invalidateQueries({ queryKey: ['admin', 'logs'] })]),
  });
  const rows = list.data ?? [];
  return (
    <Card title={title}>
      <p className="m-0 mb-3 text-small text-ink-muted">{hint}</p>
      {correct.isSuccess && (
        <p role="status" className="m-0 mb-3 text-caption">
          {t('admin.dict.corrected', { name: correct.variables.name, dish: correct.variables.dish.name })}
        </p>
      )}
      {list.isError ? (
        <ErrorText error={list.error} />
      ) : rows.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{list.isPending ? t('common.loading') : empty}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {rows.map((r) => {
            const key = `${r.name}-${r.dish_id}`;
            return (
              <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-divider py-2.5 first:border-t-0">
                <div className="min-w-0 flex-1 break-words">{line(r)}</div>
                <div className="flex gap-2">
                  {canKeep && (
                    <button type="button" className={btn} disabled={correct.isPending} onClick={() => correct.mutate({ name: r.name, dish: { id: r.dish_id, name: r.dish_name } })}>
                      {t('admin.dict.disputed.keep')}
                    </button>
                  )}
                  <button type="button" className={btn} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                    {t(open === key ? 'admin.dict.correct.close' : 'admin.dict.correct.open')}
                  </button>
                </div>
                {open === key && (
                  <DishPicker row={r} suggestion={suggest?.(r) ?? ''} pending={correct.isPending} onPick={(dish) => correct.mutate({ name: r.name, dish })} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {correct.isError && <ErrorText error={correct.error} />}
    </Card>
  );
}

export function DictionaryPage() {
  return (
    <div className="flex flex-col gap-4">
      <Unmatched />
      <CorrectableList
        title={t('admin.dict.disputed.title')}
        hint={t('admin.dict.disputed.hint')}
        empty={t('admin.dict.disputed.empty')}
        queryKey="disputed"
        load={adminApi.disputedDishes}
        canKeep
        suggest={(r) => r.ai_names[0] ?? ''}
        line={(r) => (
          <>
            <div className="font-bold">{r.name}</div>
            <div className="flex flex-wrap gap-x-4 text-small text-ink-muted">
              <span>{t('admin.dict.disputed.now', { name: r.dish_name })}</span>
              <span>{t('admin.dict.disputed.ai', { names: r.ai_names.join('、') })}</span>
            </div>
          </>
        )}
      />
      <CorrectableList
        title={t('admin.dict.ai.title')}
        hint={t('admin.dict.ai.hint')}
        empty={t('admin.dict.ai.empty')}
        queryKey="ai-matched"
        load={adminApi.aiMatchedDishes}
        line={(r) => (
          <>
            <span className="font-bold">{r.name}</span> <span className="text-ink-muted">→ {r.dish_name}</span>
          </>
        )}
      />
    </div>
  );
}
