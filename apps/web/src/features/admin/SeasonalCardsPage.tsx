// 時節卡（02 N）：草稿與已發佈的列表；看卡片與內頁的樣子、改標題與短文。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { adminApi, type AdminSeasonalCard } from '../../data/admin.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { Tag } from '../../ui/Tag.tsx';
import { calendarQuery } from '../seasonal/queries.ts';
import { SeasonalCardFace } from '../seasonal/SeasonalCard.tsx';
import { SeasonalContent } from '../seasonal/SeasonalContent.tsx';
import { btn, btnPrimary, Card, ErrorText, field } from './ui.tsx';

// 和資料表的上限一樣
const TITLE_MAX = 20;
const BODY_MAX = 150;

function Preview({ card, title, body }: { card: AdminSeasonalCard; title: string; body: string }) {
  const [view, setView] = useState<'card' | 'page'>('card');
  const dictionary = useQuery(calendarQuery);
  return (
    <div className="flex w-full max-w-[390px] flex-col gap-2">
      <div className="flex gap-2" role="group" aria-label={t('admin.seasonal.preview')}>
        {(['card', 'page'] as const).map((v) => (
          <button key={v} type="button" aria-pressed={view === v} className={`${btn} aria-pressed:bg-brand-soft`} onClick={() => setView(v)}>
            {t(`admin.seasonal.preview.${v}`)}
          </button>
        ))}
      </div>
      <div className="max-h-[70dvh] overflow-y-auto rounded-card border border-line bg-bg p-4">
        {view === 'card' ? (
          <div className="flex flex-col gap-2">
            <SeasonalCardFace month={card.month} title={title} body={body} />
          </div>
        ) : dictionary.data ? (
          <SeasonalContent
            year={card.year}
            month={card.month}
            data={{ title, body, holidays: card.holidays, longWeekends: card.long_weekends }}
            dictionary={dictionary.data}
          />
        ) : (
          <p className="m-0 text-caption text-ink-muted">{t(dictionary.isError ? 'seasonal.loadError' : 'common.loading')}</p>
        )}
      </div>
    </div>
  );
}

function Editor({ card, onClose }: { card: AdminSeasonalCard; onClose: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(card.title);
  const [body, setBody] = useState(card.body);
  const save = useMutation({
    mutationFn: () => adminApi.updateSeasonalCard(card.id, title, body),
    onSuccess: async () => {
      void qc.invalidateQueries({ queryKey: ['seasonal'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] });
      await qc.invalidateQueries({ queryKey: ['admin', 'seasonal'] });
    },
  });
  const changed = title.trim() !== card.title || body.trim() !== card.body;
  const count = (value: string, max: number) => (
    <span className="text-small text-ink-muted">{t('admin.seasonal.count', { count: [...value].length, max })}</span>
  );
  return (
    <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-start">
      <form
        className="flex min-w-0 flex-1 flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-caption font-bold">{t('admin.seasonal.field.title')}</span>
          <input
            value={title}
            maxLength={TITLE_MAX}
            onChange={(e) => {
              setTitle(e.target.value);
              save.reset();
            }}
            className={field}
          />
          {count(title, TITLE_MAX)}
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-caption font-bold">{t('admin.seasonal.field.body')}</span>
          <textarea
            rows={6}
            value={body}
            maxLength={BODY_MAX}
            onChange={(e) => {
              setBody(e.target.value);
              save.reset();
            }}
            className="rounded-card border border-line bg-surface p-3 text-body text-ink"
          />
          {count(body, BODY_MAX)}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={btnPrimary} disabled={!changed || !title.trim() || !body.trim() || save.isPending}>
            {t('admin.seasonal.save')}
          </button>
          <button type="button" className={btn} disabled={save.isPending} onClick={onClose}>
            {t('common.close')}
          </button>
          {save.isSuccess && <span role="status" className="text-small text-ink-muted">{t('admin.seasonal.saved')}</span>}
        </div>
        {save.isError && <ErrorText error={save.error} />}
      </form>
      <Preview card={card} title={title} body={body} />
    </div>
  );
}

function Item({ card, open, onToggle }: { card: AdminSeasonalCard; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <li className="flex flex-col gap-2 border-t border-divider py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">{t('admin.seasonal.month', { year: card.year, month: card.month })}</span>
        <Tag kind="relation">{t(`admin.seasonal.status.${card.status}`)}</Tag>
        <Tag kind="relation">{t(`admin.seasonal.source.${card.source}`)}</Tag>
        {card.edited_at && <Tag kind="relation">{t('admin.seasonal.edited')}</Tag>}
        <span className="text-small text-ink-muted">
          {card.published_at
            ? t('admin.seasonal.publishedAt', { date: formatDate(card.published_at, { dateStyle: 'medium' }) })
            : t('admin.seasonal.publishAt', { month: card.month })}
        </span>
      </div>
      {open ? (
        <Editor card={card} onClose={() => onToggle(false)} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 min-w-0 break-words">{card.title}</p>
          <button type="button" className={btn} onClick={() => onToggle(true)}>
            {t('admin.seasonal.open')}
          </button>
        </div>
      )}
    </li>
  );
}

export function SeasonalCardsPage() {
  // 一次只打開一張
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['admin', 'seasonal'], queryFn: adminApi.seasonalCards, retry: false });
  return (
    <Card title={t('admin.seasonal.title')}>
      <p className="m-0 mb-3 text-caption text-ink-muted">{t('admin.seasonal.hint')}</p>
      {list.isError && !list.data ? (
        <ErrorText error={list.error} />
      ) : !list.data ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : list.data.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('admin.seasonal.empty')}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {list.data.map((c) => (
            <Item key={c.id} card={c} open={openId === c.id} onToggle={(open) => setOpenId(open ? c.id : null)} />
          ))}
        </ul>
      )}
    </Card>
  );
}
