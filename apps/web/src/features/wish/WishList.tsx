import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { inlineText } from '@zhusha/core';
import { useNavigate } from 'react-router';
import { track } from '../../data/track.ts';
import { useTextLimit, usePhotoUrls } from '../../data/hooks.ts';
import { deleteWish, markWishDone, restoreWish, unmarkWishDone, updateWishNote, type WishCookRef, type WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { WishIllustration } from '../shell/illustrations/index.tsx';
import { useToast } from '../shell/Toast.tsx';
import { DONE_PREVIEW, splitWishes, wishDateParts, wishesInCollection } from './model.ts';
import { wishesQueryOptions } from './queries.ts';
import { AddToCollectionsSheet, refreshCollections, useCollectionItems } from './collections.tsx';
import { updateCollectionItems } from '../../data/wishCollections.ts';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { SourceCookCard } from './SourceCookCard.tsx';
import { WishCompanionLines } from './WishCompanions.tsx';
import { WishSheet } from './WishSheet.tsx';
import { WishShareSheet } from './WishShareSheet.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { SeeAllLink } from '../../ui/SeeAllLink.tsx';

// 「想做」分頁的清單：分成「還沒做」（新收進來的在前）與「做過了」（最近做的在前）兩段；
// 不顯示放了多久、不提醒（02 C）。
// collectionId：清單的頁面只列這個清單裡的，兩段都全部列出（空的清單由清單的頁面自己顯示）。
// headed：還沒有做過的也要有「還沒做」小標題（想做頁上面接著清單區塊時）。
// doneOnly：「做過了」頁，只列做過了的，全部。
export function WishList({ collectionId, headed = false, doneOnly = false }: { collectionId?: string; headed?: boolean; doneOnly?: boolean }) {
  const wishes = useQuery(wishesQueryOptions);
  const items = useCollectionItems();
  const [adding, setAdding] = useState(false);
  // 清單與「做過了」的頁面是別的畫面代碼，對不上就不會算進想做
  useScreenReady('wishes', !!wishes.data && !collectionId && !doneOnly, wishes.dataUpdatedAt);
  // 重讀失敗時上次的內容留著，什麼都沒有才顯示錯誤
  if ((wishes.isError && !wishes.data) || (collectionId && items.isError && !items.data)) return <p role="alert" className="m-0 text-caption text-error">{t('wish.loadError')}</p>;
  if (!wishes.data || (collectionId && !items.data)) return <RowsSkeleton />;
  const base = collectionId ? wishesInCollection(wishes.data, items.data ?? [], collectionId) : wishes.data;
  if (collectionId && base.length === 0) return null;
  if (base.length === 0 && !doneOnly) {
    // 「新增想做」和「＋」面板裡的是同一個面板
    return (
      <>
        <EmptyState
          illustration={<WishIllustration />}
          body={t('wish.empty')}
          action={<Button variant="secondary" onClick={() => setAdding(true)}>{t('add.wish')}</Button>}
        />
        {adding && <WishSheet adding onClose={() => setAdding(false)} />}
      </>
    );
  }
  const { todo, done } = splitWishes(base);
  if (doneOnly) {
    return done.length === 0 ? (
      <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('wish.done.empty')}</p>
    ) : (
      <WishCards wishes={done} />
    );
  }
  // 沒有做過的：只有一段，沒有小標題（上面接著清單區塊時才加「還沒做」）
  if (done.length === 0) {
    return (
      <>
        {headed && <h2 className="m-0 text-caption font-bold text-ink">{t('wish.section.todo')}</h2>}
        <WishCards wishes={todo} collectionId={collectionId} />
      </>
    );
  }
  // 想做頁只露最近幾筆，更多的進「做過了」頁；清單的頁面已經是內頁，全部列出
  const shownDone = collectionId ? done : done.slice(0, DONE_PREVIEW);
  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 className="m-0 text-caption font-bold text-ink">{t('wish.section.todo')}</h2>
        {todo.length === 0 ? <p className="m-0 text-caption text-ink-muted">{t('wish.section.todoNone')}</p> : <WishCards wishes={todo} collectionId={collectionId} />}
      </section>
      <section className="mt-3 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="m-0 text-caption font-bold text-ink">{t('wish.section.done')}</h2>
          {!collectionId && done.length > DONE_PREVIEW && <SeeAllLink to="/wishes/done" text={t('wish.section.seeAll')} label={t('wish.section.seeAllDone')} />}
        </div>
        <WishCards wishes={shownDone} collectionId={collectionId} />
      </section>
    </>
  );
}

function WishCards({ wishes, collectionId }: { wishes: WishWithAncestor[]; collectionId?: string }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {wishes.map((w) => (
        <li key={w.id}>
          <WishCard wish={w} collectionId={collectionId} />
        </li>
      ))}
    </ul>
  );
}

// 'YYYY-MM-DD'（紀錄的日期）或時間戳記 → 「12/1」；往年「2025/12/1」。不經過相對時間
export function dateText(d: Date): string {
  const p = wishDateParts(d);
  return p.year ? t('wish.dateYmd', { year: p.year, month: p.month, day: p.day }) : t('wish.dateMd', { month: p.month, day: p.day });
}
export function ymdText(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return dateText(new Date(y ?? 0, (m ?? 1) - 1, d ?? 1));
}

function CookThumb({ path, size }: { path: string | null; size: number }) {
  const urls = usePhotoUrls(path ? [path] : []);
  const url = path ? urls.data?.[path] : undefined;
  return url ? <SeenImg src={url} alt="" className="size-full object-cover" style={{ width: size, height: size }} /> : null;
}

export function WishCard({ wish, collectionId }: { wish: WishWithAncestor; collectionId?: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  // 做過了、刪除會改到清單的數量與封面
  const refresh = () => {
    refreshCollections(queryClient);
    return queryClient.invalidateQueries({ queryKey: ['wishes'] });
  };
  const [menu, setMenu] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [cooking, setCooking] = useState(false);

  // 寫出紀錄了（cooked）、或只標記還沒寫（markedOnly）
  const done = wish.cooked !== null;
  const markedOnly = !done && Boolean(wish.done_at);
  const anc = wish.ancestors;
  const fromFriend: WishCookRef | null = wish.source;

  // 先進 5a-0，菜名與來源帶進發紀錄，發佈時把這筆想做標成做出來了；
  // 從朋友的紀錄收進來、還沒做過的，發紀錄時接著那一筆做（看不到了會自動拿掉）；再做一次不重複帶
  const cook = () => {
    void navigate('/record', {
      state: {
        from: {
          title: wish.title,
          ancestor: wish.ancestors,
          wishId: wish.id,
          continueCookId: done ? undefined : (wish.source_cook_id ?? undefined),
        },
      },
    });
  };

  const markDone = async () => {
    try {
      await markWishDone(wish.id);
      track('wish.marked_done');
      void refresh();
      toast(t('wish.markedDone'), {
        action: {
          label: t('wish.undo'),
          onClick: () => {
            void unmarkWishDone(wish.id).then(refresh).catch(() => toast(t('wish.error.generic')));
          },
        },
      });
    } catch {
      toast(t('wish.error.generic'));
    }
  };

  // 從這個清單拿掉（清單的頁面才有）：馬上拿掉，提示可以復原
  const removeFromCollection = async () => {
    if (!collectionId) return;
    try {
      const res = await updateCollectionItems(collectionId, { remove: [wish.id] });
      track('wish_collection.items_changed', { entry: 'remove', added: 0, removed: res.removed });
      refreshCollections(queryClient);
      toast(t('wishCollection.removed'), {
        action: {
          label: t('wish.undo'),
          onClick: () => {
            void updateCollectionItems(collectionId, { add: [wish.id] })
              .then(() => refreshCollections(queryClient))
              .catch(() => toast(t('wish.error.generic')));
          },
        },
      });
    } catch {
      toast(t('wish.error.generic'));
    }
  };

  const remove = async () => {
    try {
      await deleteWish(wish.id);
      track('wish.deleted');
      void refresh();
      toast(t('wish.deleted'), {
        action: {
          label: t('wish.undo'),
          onClick: () => {
            void restoreWish(wish.id).then(refresh).catch(() => toast(t('wish.error.generic')));
          },
        },
      });
    } catch {
      toast(t('wish.error.generic'));
    }
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-card bg-surface p-3">
      <div className="flex gap-3">
        <b className="min-w-0 flex-1 break-words text-list">{wish.title}</b>
        <button
          type="button"
          aria-label={t('wish.more')}
          onClick={() => setMenu(true)}
          className="-mt-1 -mr-2 grid size-10 shrink-0 place-items-center border-0 bg-transparent text-ink"
        >
          <Icon name="more" size={20} />
        </button>
      </div>
      {anc ? (
        <AncestorCard ancestor={anc} />
      ) : fromFriend ? (
        <SourceCookCard cookRef={fromFriend} />
      ) : null}
      {wish.note && (
        <div className="flex gap-1.5">
          <span className="mt-0.5 shrink-0 text-ink-muted" role="img" aria-label={t('wish.notePrivate')}>
            <Icon name="lock" size={16} />
          </span>
          <CookBody body={wish.note} className="line-clamp-2 min-w-0 flex-1 text-caption text-ink" />
        </div>
      )}
      {wish.shared_to_feed && (
        <div className="flex gap-1.5 text-ink-muted">
          <span aria-hidden="true" className="mt-0.5 shrink-0">
            <Icon name="comment" size={16} />
          </span>
          {wish.share_text ? (
            // 只是預覽（最多兩行）：換行與列點符號收成一行純文字，前面接「分享到動態：」
            <p className="m-0 line-clamp-2 min-w-0 flex-1 break-words text-caption">
              {t('wish.sharedPrefix')}
              {inlineText(wish.share_text).replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '').replace(/\s*\n\s*/g, ' ')}
            </p>
          ) : (
            <span className="text-caption">{t('wish.shared')}</span>
          )}
        </div>
      )}
      <WishCompanionLines wishId={wish.id} summary={wish.companions} />
      {wish.cooked && (
        <button
          type="button"
          onClick={() => void navigate(`/cook/${wish.cooked?.id}`)}
          className="flex items-center gap-2 rounded-thumb border-0 bg-surface-2 p-1.5 text-left font-[inherit] text-caption text-ink"
        >
          <span className="size-9 shrink-0 overflow-hidden rounded-thumb bg-surface">
            <CookThumb path={wish.cooked.thumb_path} size={36} />
          </span>
          <b className="flex-1">{t('wish.cookedRow')}</b>
          <span className="pr-1 text-ink-muted">{ymdText(wish.cooked.cooked_on)}</span>
          <Icon name="right" size={16} className="text-ink-muted" />
        </button>
      )}
      {markedOnly && wish.done_at && (
        <div className="flex items-center gap-2 rounded-thumb bg-surface-2 px-3 py-2 text-caption text-ink">
          <b className="flex-1">{t('wish.markedRow')}</b>
          <span className="text-ink-muted">{dateText(new Date(wish.done_at))}</span>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-small text-ink-muted">{t('wish.addedOn', { date: dateText(new Date(wish.created_at)) })}</span>
        <Button variant="outline" size="md" onClick={markedOnly || done ? cook : () => setCooking(true)}>
          {t(done ? 'wish.cookAgain' : markedOnly ? 'wish.write' : 'wish.cook')}
        </Button>
      </div>
      {cooking && (
        <Sheet label={t('wish.cookSheet.title')} onClose={() => setCooking(false)}>
          {(close) => (
            <ListGroup>
              <ListRow icon="edit" label={t('wish.cookSheet.write')} onClick={() => { close(); cook(); }} />
              <ListRow icon="check" label={t('wish.cookSheet.markDone')} onClick={() => { close(); void markDone(); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {menu && (
        <Sheet label={t('wish.more')} onClose={() => setMenu(false)}>
          {(close) => (
            <ListGroup>
              <ListRow icon="edit" label={t(wish.note ? 'wish.editNote' : 'wish.addNote')} onClick={() => { close(); setEditing(true); }} />
              {!wish.shared_to_feed && (
                <ListRow icon="share" label={t('wish.shareAction')} onClick={() => { close(); setSharing(true); }} />
              )}
              <ListRow icon="listAdd" label={t('wishCollection.addTo')} onClick={() => { close(); setCollecting(true); }} />
              {collectionId && (
                <ListRow icon="close" label={t('wishCollection.removeFrom')} onClick={() => { close(); void removeFromCollection(); }} />
              )}
              <ListRow danger icon="trash" label={t('wish.delete')} onClick={() => { close(); void remove(); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {collecting && <AddToCollectionsSheet wish={wish} onClose={() => setCollecting(false)} />}
      {sharing && <WishShareSheet wish={wish} onClose={() => setSharing(false)} />}
      {editing && <NoteSheet wish={wish} onClose={() => setEditing(false)} onSaved={() => { toast(t('wish.noteSaved')); void refresh(); }} />}
    </div>
  );
}

function NoteSheet({ wish, onClose, onSaved }: { wish: WishWithAncestor; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const max = useTextLimit('wish_note');
  const [note, setNote] = useState(wish.note ?? '');
  useUnsavedEdits(note !== (wish.note ?? ''));
  const [saving, setSaving] = useState(false);
  const save = async (close: () => void) => {
    setSaving(true);
    try {
      await updateWishNote(wish.id, note.trim() || null);
      onSaved();
      close();
    } catch {
      toast(t('wish.error.generic'));
      setSaving(false);
    }
  };
  return (
    <Sheet label={t('wish.editNote.title')} onClose={onClose} size="tall" locked={saving}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('wish.editNote.title')}</h2>
          <MultilineInput ariaLabel={t('wish.note.label')} value={note} maxLength={max} placeholder={t('wish.note.placeholder')} onChange={setNote} />
          <Button disabled={saving} onClick={() => void save(close)}>{saving ? t('common.loading') : t('common.save')}</Button>
        </div>
      )}
    </Sheet>
  );
}
