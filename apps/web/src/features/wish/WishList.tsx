import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { track } from '../../data/track.ts';
import { useTextLimit, usePhotoUrls } from '../../data/hooks.ts';
import { deleteWish, listWishes, markWishDone, restoreWish, unmarkWishDone, updateWishNote, type WishCookRef, type WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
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
import { filterWishes, wishDateParts, type WishFilter } from './model.ts';
import { WishSheet } from './WishSheet.tsx';
import { WishShareSheet } from './WishShareSheet.tsx';

// 「想做」分頁的清單：新收進來的在前面（篩選不改順序）；不顯示放了多久、不提醒（02 C）。
export function WishList({ filter = 'all' }: { filter?: WishFilter }) {
  const wishes = useQuery({ queryKey: ['wishes'], queryFn: () => listWishes() });
  const [adding, setAdding] = useState(false);
  if (wishes.isError) return <p role="alert" className="m-0 text-caption text-error">{t('wish.loadError')}</p>;
  if (!wishes.data) return <RowsSkeleton />;
  if (wishes.data.length === 0) {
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
  const shown = filterWishes(wishes.data, filter);
  if (shown.length === 0) return <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('wish.filter.none')}</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {shown.map((w) => (
        <li key={w.id}>
          <WishCard wish={w} />
        </li>
      ))}
    </ul>
  );
}

// 'YYYY-MM-DD'（紀錄的日期）或時間戳記 → 「12/1」；往年「2025/12/1」。不經過相對時間
function dateText(d: Date): string {
  const p = wishDateParts(d);
  return p.year ? t('wish.dateYmd', { year: p.year, month: p.month, day: p.day }) : t('wish.dateMd', { month: p.month, day: p.day });
}
function ymdText(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return dateText(new Date(y ?? 0, (m ?? 1) - 1, d ?? 1));
}

function CookThumb({ path, size }: { path: string | null; size: number }) {
  const urls = usePhotoUrls(path ? [path] : []);
  const url = path ? urls.data?.[path] : undefined;
  return url ? <img src={url} alt="" loading="lazy" className="size-full object-cover" style={{ width: size, height: size }} /> : null;
}

function WishCard({ wish }: { wish: WishWithAncestor }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['wishes'] });
  const [menu, setMenu] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [cooking, setCooking] = useState(false);

  // 寫出紀錄了（cooked）、或只標記還沒寫（markedOnly）
  const done = wish.cooked !== null;
  const markedOnly = !done && Boolean(wish.done_at);
  const anc = wish.ancestors;
  const fromFriend: WishCookRef | null = wish.source;
  // 縮圖：網址的縮圖 → 朋友紀錄的代表照 → 灰底圖示
  const friendThumb = fromFriend?.thumb_path ?? null;
  const ancThumb = anc?.thumbnail_url ?? null;
  const [ancBroken, setAncBroken] = useState(false);
  const showAncThumb = Boolean(ancThumb) && !ancBroken;

  const sourceName = anc
    ? (anc.site_name ?? anc.domain)
    : fromFriend
      ? fromFriend.authorName ? t('wish.sourceFriend', { name: fromFriend.authorName }) : t('wish.sourceFriendNoName')
      : null;
  const sourceLine = [sourceName, wish.shared_to_feed ? t('wish.shared') : null].filter(Boolean).join(t('wish.sourceSep'));
  // 點縮圖或來源：開網址，或進朋友的紀錄
  const openSource = () => {
    if (anc) window.open(anc.url, '_blank', 'noopener,noreferrer');
    else if (fromFriend) void navigate(`/cook/${fromFriend.id}`);
  };
  const canOpen = Boolean(anc || fromFriend);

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
        <button
          type="button"
          disabled={!canOpen}
          onClick={openSource}
          aria-label={canOpen ? sourceName ?? wish.title : undefined}
          className="relative size-16 shrink-0 overflow-hidden rounded-thumb border-0 bg-surface-2 p-0 text-ink-muted"
        >
          {showAncThumb ? (
            <img src={ancThumb ?? ''} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setAncBroken(true)} className="size-full object-cover" />
          ) : friendThumb ? (
            <CookThumb path={friendThumb} size={64} />
          ) : (
            <span className="flex size-full items-center justify-center">
              <Icon name={anc ? (anc.kind === 'video' ? 'play' : 'link') : 'pot'} size={24} />
            </span>
          )}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="break-words text-list">{wish.title}</b>
          {wish.note && <CookBody body={wish.note} className="line-clamp-2 text-caption text-ink-muted" />}
          {sourceLine && (
            <button
              type="button"
              disabled={!canOpen}
              onClick={openSource}
              className="self-start truncate border-0 bg-transparent p-0 text-left font-[inherit] text-small text-ink-muted"
            >
              {sourceLine}
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label={t('wish.more')}
          onClick={() => setMenu(true)}
          className="-mt-1 -mr-2 grid size-10 shrink-0 place-items-center border-0 bg-transparent text-ink"
        >
          <Icon name="more" size={20} />
        </button>
      </div>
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
              <ListRow icon="edit" label={t('wish.editNote')} onClick={() => { close(); setEditing(true); }} />
              {!wish.shared_to_feed && (
                <ListRow icon="share" label={t('wish.shareAction')} onClick={() => { close(); setSharing(true); }} />
              )}
              <ListRow danger icon="trash" label={t('wish.delete')} onClick={() => { close(); void remove(); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {sharing && <WishShareSheet wish={wish} onClose={() => setSharing(false)} />}
      {editing && <NoteSheet wish={wish} onClose={() => setEditing(false)} onSaved={() => { toast(t('wish.noteSaved')); void refresh(); }} />}
    </div>
  );
}

function NoteSheet({ wish, onClose, onSaved }: { wish: WishWithAncestor; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const max = useTextLimit('wish_note');
  const [note, setNote] = useState(wish.note ?? '');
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
          <MultilineInput label={t('wish.note.label')} value={note} maxLength={max} placeholder={t('wish.note.placeholder')} onChange={setNote} />
          <Button disabled={saving} onClick={() => void save(close)}>{saving ? t('common.loading') : t('common.save')}</Button>
        </div>
      )}
    </Sheet>
  );
}
