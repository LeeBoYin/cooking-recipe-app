import { useEffect, useRef, useState, type ReactNode } from 'react';
import { newId } from '@zhusha/core';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CookError } from '../../data/cooks.ts';
import { usePhotoUrls, useTextLimit } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import {
  createWishCollection,
  listCollectionItems,
  listWishCollections,
  renameWishCollection,
  updateCollectionItems,
  type CollectionItem,
  type WishCollection,
} from '../../data/wishCollections.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Sheet, SHEET_ANIM_MS } from '../../ui/Sheet.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { useWishList, wishAddedText } from '../record/WishPick.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { collectionCountParts, collectionCounts, collectionCovers, isWishDone, wishesInCollection } from './model.ts';

// 想做的清單（02 C〈清單〉、17 畫面 10、10b～10e）。清單、每個清單放了哪些想做各一份快取；
// 數量與封面用想做頁同一份想做清單算，做過了的定義和篩選相同。

export const useWishCollections = () => useQuery({ queryKey: ['wish-collections'], queryFn: listWishCollections });
export const useCollectionItems = () => useQuery({ queryKey: ['wish-collection-items'], queryFn: listCollectionItems });

export function refreshCollections(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['wish-collections'] });
  void queryClient.invalidateQueries({ queryKey: ['wish-collection-items'] });
}

// 「還沒做 5・做過 3」；是 0 的那一項不寫，空的清單寫「還沒有想做」
export function collectionCountText(wishes: WishWithAncestor[]): string {
  const counts = collectionCounts(wishes);
  const parts = collectionCountParts(counts);
  if (parts.length === 0) return t('wishCollection.emptyCount');
  return parts
    .map((p) => t(p === 'open' ? 'wishCollection.countOpen' : 'wishCollection.countDone', { count: counts[p] }))
    .join(t('wishCollection.countSep'));
}

// 縮圖：網址的縮圖 → 朋友紀錄的代表照；都沒有是 undefined
function useWishThumbSrc(wish: WishWithAncestor): string | undefined {
  const friendPath = wish.source?.thumb_path ?? null;
  const urls = usePhotoUrls(friendPath ? [friendPath] : []);
  return wish.ancestors?.thumbnail_url ?? (friendPath ? urls.data?.[friendPath] : undefined);
}

function CoverTile({ wish, iconSize }: { wish: WishWithAncestor; iconSize: number }) {
  const src = useWishThumbSrc(wish);
  return src ? (
    <SeenImg src={src} alt="" referrerPolicy="no-referrer" className="size-full min-h-0 min-w-0 object-cover" />
  ) : (
    <span className="grid size-full min-h-0 min-w-0 place-items-center bg-surface-2 text-ink-muted">
      <Icon name="bulb" size={iconSize} />
    </span>
  );
}

// 封面：前 4 則拼成 2×2；不到 4 則時第一則填滿；沒有縮圖的格子與空的清單放想做的圖示
export function CollectionCover({ wishes, size }: { wishes: WishWithAncestor[]; size: number }) {
  const tiles = collectionCovers(wishes);
  const big = size >= 80;
  return (
    <span
      aria-hidden="true"
      className={`block shrink-0 overflow-hidden bg-surface-2 ${big ? 'rounded-card' : 'rounded-tag'}`}
      style={{ width: size, height: size }}
    >
      {tiles.length === 0 ? (
        <span className="grid size-full place-items-center text-ink-muted">
          <Icon name="bulb" size={big ? 32 : 20} />
        </span>
      ) : tiles.length === 4 ? (
        <span className="grid size-full grid-cols-2 grid-rows-2 gap-0.5">
          {tiles.map((w) => (
            <CoverTile key={w.id} wish={w} iconSize={big ? 20 : 12} />
          ))}
        </span>
      ) : (
        <CoverTile wish={tiles[0] as WishWithAncestor} iconSize={big ? 32 : 20} />
      )}
    </span>
  );
}

// 想做頁的清單區塊（17 畫面 10）：有清單才出現，一排可以橫向捲動的封面，照建立的順序
export function CollectionShelf({ collections }: { collections: WishCollection[] }) {
  const wishes = useWishList();
  const items = useCollectionItems();
  return (
    <section aria-labelledby="wish-collections-heading" className="flex flex-col gap-2">
      <h2 id="wish-collections-heading" className="m-0 text-caption font-bold text-ink">{t('wishCollection.section')}</h2>
      <ul className="-mx-4 m-0 flex list-none gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {collections.map((c) => {
          const inside = wishes.data && items.data ? wishesInCollection(wishes.data, items.data, c.id) : [];
          const ready = Boolean(wishes.data && items.data);
          return (
            <li key={c.id} className="w-28 shrink-0">
              <Link
                to={`/wishes/collections/${c.id}`}
                aria-label={t('wishCollection.open', { name: c.name })}
                className="flex flex-col gap-1.5 text-ink no-underline"
              >
                <CollectionCover wishes={inside} size={112} />
                <span className="flex min-w-0 flex-col">
                  <b className="truncate text-caption">{c.name}</b>
                  <span className="text-tab text-ink-muted">{ready ? collectionCountText(inside) : ' '}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// 新清單與改名（17 畫面 10c）。建好回傳清單的 ID
export function CollectionNameSheet({
  rename,
  entry,
  onSaved,
  onClose,
}: {
  rename?: { id: string; name: string };
  entry?: 'header' | 'wish_panel' | 'add_to_sheet';
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const max = useTextLimit('wish_collection_name');
  const id = useRef(rename?.id ?? newId());
  const [name, setName] = useState(rename?.name ?? '');
  const [taken, setTaken] = useState(false);
  const [saving, setSaving] = useState(false);
  const title = t(rename ? 'wishCollection.rename' : 'wishCollection.new');
  const trimmed = name.trim();
  // 抽屜滑上來之後才聚焦：滑動中輸入框還在畫面外，iOS 會為了追它把整頁往上平移
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => input.current?.focus({ preventScroll: true }), SHEET_ANIM_MS + 30);
    return () => window.clearTimeout(timer);
  }, []);

  const save = async (close: () => void) => {
    if (trimmed === '' || saving) return;
    setSaving(true);
    try {
      if (rename) await renameWishCollection(rename.id, trimmed);
      else {
        await createWishCollection(id.current, trimmed);
        if (entry) track('wish_collection.created', { entry });
      }
      refreshCollections(queryClient);
      onSaved(id.current);
      close();
    } catch (e) {
      if (e instanceof CookError && e.code === 'collection_name_taken') setTaken(true);
      else toast(t('wish.error.generic'));
      setSaving(false);
    }
  };

  return (
    <Sheet label={title} onClose={onClose} locked={saving} size="tall">
      {(close) => (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(close);
          }}
        >
          <h2 className="m-0 text-card-title font-bold">{title}</h2>
          <div className="flex flex-col gap-1">
            <TextField
              label={t('wishCollection.name.label')}
              hideLabel
              value={name}
              maxLength={max}
              name="wish-collection-title"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              inputRef={input}
              onChange={(e) => {
                setName(e.target.value);
                setTaken(false);
              }}
            />
            {taken && <p role="alert" className="m-0 text-small text-error">{t('wishCollection.nameTaken')}</p>}
          </div>
          <Button type="submit" disabled={trimmed === '' || saving}>
            {saving ? t('common.loading') : t(rename ? 'common.save' : 'wishCollection.create')}
          </Button>
        </form>
      )}
    </Sheet>
  );
}

// 新增想做的面板裡的「清單」（17 畫面 3）：有清單時才出現，可以多選，最後一個「＋ 新清單」
export function CollectionChips({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const collections = useWishCollections();
  const [creating, setCreating] = useState(false);
  if (!collections.data || collections.data.length === 0) return null;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const chip = 'flex min-h-9 items-center gap-1 rounded-full border border-line px-3 font-[inherit] text-caption';
  return (
    <div role="group" aria-labelledby="wish-collection-chips" className="flex flex-col gap-1">
      <span id="wish-collection-chips" className="text-caption text-ink-muted">{t('wishCollection.field')}</span>
      <div className="flex flex-wrap gap-2">
        {collections.data.map((c) => {
          const on = selected.includes(c.id);
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(c.id)}
              className={`${chip} relative before:absolute before:-inset-y-1 before:inset-x-0 ${on ? 'bg-line font-bold text-ink' : 'bg-transparent text-ink'}`}
            >
              {on && <Icon name="check" size={16} />}
              {c.name}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setCreating(true)}
          className={`${chip} relative bg-transparent text-ink-muted before:absolute before:-inset-y-1 before:inset-x-0`}
        >
          {t('wishCollection.newChip')}
        </button>
      </div>
      {creating && (
        <CollectionNameSheet
          entry="wish_panel"
          onSaved={(id) => onChange([...selected, id])}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}

// 卡片「⋯ 加入清單…」（17 畫面 10d）：勾了、取消都馬上存
export function AddToCollectionsSheet({ wish, onClose }: { wish: WishWithAncestor; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const collections = useWishCollections();
  const items = useCollectionItems();
  const wishes = useWishList();
  const [creating, setCreating] = useState(false);
  // 送出中的改動先顯示成勾好的樣子；失敗退回
  const [pending, setPending] = useState<Record<string, boolean>>({});

  const isIn = (collectionId: string) =>
    pending[collectionId] ?? (items.data ?? []).some((i) => i.collectionId === collectionId && i.wishId === wish.id);

  const setIn = async (collectionId: string, on: boolean) => {
    setPending((p) => ({ ...p, [collectionId]: on }));
    try {
      const res = await updateCollectionItems(collectionId, on ? { add: [wish.id] } : { remove: [wish.id] });
      track('wish_collection.items_changed', { entry: 'add_to_sheet', added: res.added, removed: res.removed });
      await queryClient.invalidateQueries({ queryKey: ['wish-collection-items'] });
      void queryClient.invalidateQueries({ queryKey: ['wish-collections'] });
    } catch {
      toast(t('wish.error.generic'));
    } finally {
      setPending((p) => {
        const next = { ...p };
        delete next[collectionId];
        return next;
      });
    }
  };

  const listOf = (collectionId: string) => (wishes.data && items.data ? wishesInCollection(wishes.data, items.data, collectionId) : []);

  return (
    <Sheet label={t('wishCollection.addToTitle')} onClose={onClose}>
      <div className="flex flex-col gap-2">
        <h2 className="m-0 text-card-title font-bold">{t('wishCollection.addToTitle')}</h2>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="flex min-h-12 items-center gap-3 border-0 bg-transparent p-0 text-left font-[inherit] text-list text-ink"
        >
          <span className="grid size-10 place-items-center rounded-tag bg-surface-2 text-ink-muted">
            <Icon name="plus" size={20} />
          </span>
          {t('wishCollection.new')}
        </button>
        {collections.isError || items.isError ? (
          <p role="alert" className="m-0 text-caption text-error">{t('wishCollection.loadError')}</p>
        ) : !collections.data || !items.data ? (
          <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {collections.data.map((c) => (
              <li key={c.id}>
                <CheckRow
                  leading={<CollectionCover wishes={listOf(c.id)} size={40} />}
                  label={c.name}
                  checked={isIn(c.id)}
                  onChange={(on) => void setIn(c.id, on)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {creating && (
        <CollectionNameSheet
          entry="add_to_sheet"
          onSaved={(id) => void setIn(id, true)}
          onClose={() => setCreating(false)}
        />
      )}
    </Sheet>
  );
}

// 清單頁的「從想做挑…」（17 畫面 10e）：勾的狀態就是在不在這個清單，按「完成」一次存好
export function PickWishesSheet({ collectionId, items, onClose }: { collectionId: string; items: CollectionItem[]; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const wishes = useWishList();
  const initial = new Set(items.filter((i) => i.collectionId === collectionId).map((i) => i.wishId));
  const [checked, setChecked] = useState<Set<string>>(initial);
  const [saving, setSaving] = useState(false);

  const save = async (close: () => void) => {
    const add = [...checked].filter((id) => !initial.has(id));
    const remove = [...initial].filter((id) => !checked.has(id));
    if (add.length === 0 && remove.length === 0) {
      close();
      return;
    }
    setSaving(true);
    try {
      // 一次最多 200 則，多的分批
      let added = 0;
      let removed = 0;
      for (let i = 0; i < Math.max(add.length, remove.length); i += 200) {
        const res = await updateCollectionItems(collectionId, { add: add.slice(i, i + 200), remove: remove.slice(i, i + 200) });
        added += res.added;
        removed += res.removed;
      }
      track('wish_collection.items_changed', { entry: 'picker', added: Math.min(added, 200), removed: Math.min(removed, 200) });
      refreshCollections(queryClient);
      close();
    } catch {
      toast(t('wish.error.generic'));
      setSaving(false);
    }
  };

  return (
    <Sheet
      label={t('wishCollection.pickTitle')}
      onClose={onClose}
      size="tall"
      locked={saving}
    >
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('wishCollection.pickTitle')}</h2>
          {wishes.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('wish.error.generic')}</p>
          ) : !wishes.data ? (
            <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
          ) : wishes.data.length === 0 ? (
            <p className="m-0 text-caption text-ink-muted">{t('wishCollection.noWishes')}</p>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {wishes.data.map((w) => (
                <li key={w.id}>
                  <CheckRow
                      leading={<PickThumb wish={w} />}
                      label={w.title}
                      hint={`${wishAddedText(w.created_at)}${isWishDone(w) ? `・${t('record.wish.done')}` : ''}`}
                      checked={checked.has(w.id)}
                      onChange={(on) =>
                        setChecked((prev) => {
                          const next = new Set(prev);
                          if (on) next.add(w.id);
                          else next.delete(w.id);
                          return next;
                        })
                      }
                    />
                </li>
              ))}
            </ul>
          )}
          <div className="sticky bottom-0 bg-surface pt-2 pb-1">
            <Button className="w-full" disabled={saving} onClick={() => void save(close)}>
              {saving ? t('common.loading') : t('wishCollection.pickDone')}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function PickThumb({ wish }: { wish: WishWithAncestor }) {
  const src = useWishThumbSrc(wish);
  return (
    <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-tag bg-surface-2 text-ink-muted">
      {src ? <SeenImg src={src} alt="" referrerPolicy="no-referrer" className="size-full object-cover" /> : <Icon name="bulb" size={20} />}
    </span>
  );
}

// 面板裡的一列：左邊縮圖、中間名稱（與一行小字），右邊勾選框（17 畫面 10d、10e）；整列都能點
function CheckRow({
  leading,
  label,
  hint,
  checked,
  onChange,
}: {
  leading: ReactNode;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex min-h-14 items-center gap-3 py-1 text-list text-ink">
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{label}</span>
        {hint && <span className="text-small text-ink-muted">{hint}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={`grid size-[22px] shrink-0 place-items-center rounded-tag border ${checked ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-transparent'} peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink`}
      >
        <Icon name="check" size={16} />
      </span>
    </label>
  );
}
