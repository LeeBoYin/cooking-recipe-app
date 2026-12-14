// 回饋收件匣（02 N〈回報問題／給建議〉）。只有使用者主動送出的內容；這是後台「不讀私人內容」的例外。
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { adminApi, type AdminFeedback, type FeedbackStatus } from '../../data/admin.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { feedbackText } from './feedbackText.ts';
import { btn, btnPrimary, Card, ErrorText, useCopy } from './ui.tsx';

const PAGE = 30;
const REPLY_MAX = 300;
const STORAGE = `${import.meta.env.VITE_SUPABASE_URL}/storage/v1`;

type Cursor = { before: string; beforeId: string } | undefined;

const nextCursor = (last: AdminFeedback[], size: number): Cursor => {
  const tail = last[last.length - 1];
  return tail && last.length === size ? { before: tail.created_at, beforeId: tail.id } : undefined;
};

async function allNew(): Promise<AdminFeedback[]> {
  const out: AdminFeedback[] = [];
  let cursor: Cursor;
  do {
    const page = await adminApi.feedback('new', 100, cursor);
    out.push(...page);
    cursor = nextCursor(page, 100);
  } while (cursor);
  return out;
}

function CopyNew() {
  const { copied, copy } = useCopy();
  // 瀏覽器不讓程式寫剪貼簿時（例如等資料太久），把文字放出來讓人自己複製
  const [fallback, setFallback] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: allNew,
    onSuccess: async (items) => {
      if (items.length === 0) return;
      const text = feedbackText(items);
      try {
        await navigator.clipboard.writeText(text);
        setFallback(null);
        copy('new', text);
      } catch {
        setFallback(text);
      }
    },
  });
  return (
    <div className="flex flex-col items-end gap-2">
      <button type="button" className={btn} disabled={run.isPending} onClick={() => run.mutate()}>
        {t(copied ? 'admin.copied' : 'admin.feedback.copy')}
      </button>
      {run.isSuccess && run.data.length === 0 && <p role="status" className="m-0 text-small text-ink-muted">{t('admin.feedback.copyNone')}</p>}
      {run.isError && <ErrorText error={run.error} />}
      {fallback !== null && (
        <textarea
          readOnly
          rows={8}
          aria-label={t('admin.feedback.copy')}
          value={fallback}
          onFocus={(e) => e.currentTarget.select()}
          className="w-full min-w-[280px] rounded-card border border-line bg-surface p-3 text-caption text-ink"
        />
      )}
    </div>
  );
}

function Resolve({ item }: { item: AdminFeedback }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState('');
  const resolve = useMutation({
    mutationFn: () => adminApi.resolveFeedback(item.id, reply.trim() || null),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'feedback'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
    },
  });
  if (!open) {
    return (
      <button type="button" className={btn} onClick={() => setOpen(true)}>
        {t('admin.feedback.done')}
      </button>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-caption font-bold">{t('admin.feedback.reply')}</span>
        <textarea
          autoFocus
          rows={3}
          maxLength={REPLY_MAX}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          className="rounded-card border border-line bg-surface p-3 text-body text-ink"
        />
        <span className="text-small text-ink-muted">{t('admin.feedback.replyHint')}</span>
      </label>
      <div className="flex gap-2">
        <button type="button" className={btnPrimary} disabled={resolve.isPending} onClick={() => resolve.mutate()}>
          {t(reply.trim() ? 'admin.feedback.doneWithReply' : 'admin.feedback.doneSilent')}
        </button>
        <button type="button" className={btn} disabled={resolve.isPending} onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </button>
      </div>
      {resolve.isError && <ErrorText error={resolve.error} />}
    </div>
  );
}

function Item({ item }: { item: AdminFeedback }) {
  const name = item.display_name ?? t('admin.feedback.unknownUser');
  return (
    <li className="flex flex-col gap-2 border-t border-divider py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        {item.avatar_url ? (
          <img src={`${STORAGE}${item.avatar_url}`} alt="" className="size-8 rounded-full object-cover" />
        ) : (
          <span aria-hidden="true" className="size-8 rounded-full bg-surface-2" />
        )}
        <span className="font-bold">{name}</span>
        <Tag kind="relation">{t(`feedback.kind.${item.kind}`)}</Tag>
        <span className="text-small text-ink-muted">{formatDate(item.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</span>
      </div>
      <p className="m-0 break-words whitespace-pre-wrap">{item.message}</p>
      {item.screenshots_deleted_at ? (
        <p className="m-0 text-small text-ink-muted">{t('admin.feedback.shotsDeleted')}</p>
      ) : (
        item.screenshot_urls.length > 0 && (
          <div className="flex gap-2">
            {item.screenshot_urls.map((u, i) => (
              <a key={u} href={`${STORAGE}${u}`} target="_blank" rel="noreferrer">
                <img
                  src={`${STORAGE}${u}`}
                  alt={t('feedback.shots.item', { n: i + 1 })}
                  className="size-24 rounded-card border border-line object-cover"
                />
              </a>
            ))}
          </div>
        )
      )}
      <p className="m-0 text-small text-ink-muted">
        {t('admin.feedback.device', {
          version: item.app_version,
          platform: t(`admin.feedback.platform.${item.platform}`),
          installed: t(item.installed ? 'admin.feedback.installed' : 'admin.feedback.notInstalled'),
        })}
      </p>
      {item.status === 'new' ? (
        <div className="flex">
          <Resolve item={item} />
        </div>
      ) : (
        <p className="m-0 text-small break-words whitespace-pre-wrap text-ink-muted">
          {item.handled_at && `${formatDate(item.handled_at, { dateStyle: 'medium' })}　`}
          {item.reply ? t('admin.feedback.replied', { reply: item.reply }) : t('admin.feedback.noReply')}
        </p>
      )}
    </li>
  );
}

export function FeedbackPage() {
  const [status, setStatus] = useState<FeedbackStatus>('new');
  const list = useInfiniteQuery({
    queryKey: ['admin', 'feedback', status],
    queryFn: ({ pageParam }) => adminApi.feedback(status, PAGE, pageParam),
    initialPageParam: undefined as Cursor,
    getNextPageParam: (last) => nextCursor(last, PAGE),
    retry: false,
  });
  const items = list.data?.pages.flat() ?? [];
  return (
    <Card title={t('admin.feedback.title')}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="flex gap-2" role="group" aria-label={t('admin.feedback.filter')}>
          {(['new', 'done'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={status === s} className={`${btn} ${status === s ? 'bg-brand-soft' : ''}`} onClick={() => setStatus(s)}>
              {t(`admin.feedback.status.${s}`)}
            </button>
          ))}
        </div>
        <CopyNew />
      </div>
      {list.isError && !list.data ? (
        <ErrorText error={list.error} />
      ) : !list.data ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('admin.feedback.empty')}</p>
      ) : (
        <>
          <ul className="m-0 list-none p-0">
            {items.map((f) => (
              <Item key={f.id} item={f} />
            ))}
          </ul>
          <LoadMore query={list} />
        </>
      )}
    </Card>
  );
}
