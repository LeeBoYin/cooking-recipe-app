import { useRef, useState, type ReactNode } from 'react';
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
import { Checkbox } from '../../ui/Checkbox.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { InputDialog } from '../../ui/InputDialog.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { useWishList, wishAddedText } from '../record/WishPick.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { checklistRows, collectionCovers, isWishDone, wishesInCollection } from './model.ts';

// 想做的清單（02 C〈清單〉、17 畫面 10、10b～10e）。清單、每個清單放了哪些想做各一份快取；
// 數量與封面用想做頁同一份想做清單算，做過了的定義和篩選相同。

export const useWishCollections = () => useQuery({ queryKey: ['wish-collections'], queryFn: listWishCollections });
export const useCollectionItems = () => useQuery({ queryKey: ['wish-collection-items'], queryFn: listCollectionItems });

export function refreshCollections(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['wish-collections'] });
  void queryClient.invalidateQueries({ queryKey: ['wish-collection-items'] });
}

// 「6 則想做」；空的清單寫「還沒有想做」
export function collectionCountText(wishes: WishWithAncestor[]): string {
  return wishes.length === 0 ? t('wishCollection.emptyCount') : t('wishCollection.count', { count: wishes.length });
}

// 縮圖：網址的縮圖 → 朋友紀錄的代表照；都沒有是 undefined
function useWishThumbSrc(wish: WishWithAncestor): string | undefined {
  const friendPath = wish.source?.thumb_path ?? null;
  const urls = usePhotoUrls(friendPath ? [friendPath] : []);
  return wish.ancestors?.thumbnail_url ?? (friendPath ? urls.data?.[friendPath] : undefined);
}

function CoverTile({ wish, big }: { wish: WishWithAncestor; big: boolean }) {
  const src = useWishThumbSrc(wish);
  return (
    <span className={`grid min-h-0 min-w-0 place-items-center overflow-hidden bg-bg text-ink-muted ${big ? 'rounded-thumb' : 'rounded-[4px]'}`}>
      {src ? (
        <SeenImg src={src} alt="" referrerPolicy="no-referrer" className="size-full min-h-0 min-w-0 object-cover" />
      ) : (
        <Icon name="bulb" size={big ? 20 : 12} />
      )}
    </span>
  );
}

// 外圓角＝格子圓角＋內距，轉角那一圈才和四邊一樣寬。
// 封面像手機的資料夾：永遠是 2×2，放傳進來的那幾則（最多 4）；沒有縮圖的格子放想做的圖示，不到 4 則的空位留白
// size 不給就是撐滿欄寬的正方形
export function CollectionCover({ wishes, size }: { wishes: WishWithAncestor[]; size?: number }) {
  const big = size === undefined || size >= 80;
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 grid-cols-2 grid-rows-2 bg-surface-2 ${size === undefined ? 'aspect-square min-h-0 w-full' : ''} ${big ? 'gap-2.5 rounded-[18px] p-2.5' : 'gap-1 rounded-thumb p-1'}`}
      style={size === undefined ? undefined : { width: size, height: size }}
    >
      {wishes.map((w) => (
        <CoverTile key={w.id} wish={w} big={big} />
      ))}
    </span>
  );
}

// 清單的封面：兩欄往下排（想做頁的清單區塊與清單的列表共用，17 畫面 10、10f）
export function CollectionGrid({ collections }: { collections: WishCollection[] }) {
  const wishes = useWishList();
  const items = useCollectionItems();
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-4 p-0">
      {collections.map((c) => {
        const inside = wishes.data && items.data ? wishesInCollection(wishes.data, items.data, c.id) : [];
        const ready = Boolean(wishes.data && items.data);
        return (
          <li key={c.id} className="min-w-0">
            <Link
              to={`/wishes/collections/${c.id}`}
              aria-label={t('wishCollection.open', { name: c.name })}
              className="flex flex-col gap-1.5 text-ink no-underline"
            >
              <CollectionCover wishes={collectionCovers(inside, items.data ?? [], c.id)} />
              <span className="flex min-w-0 flex-col">
                <b className="truncate text-caption">{c.name}</b>
                <span className="text-tab text-ink-muted">{ready ? collectionCountText(inside) : '\u00a0'}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// 想做頁最多露幾個清單，其他的進清單的列表看
const SHELF_MAX = 4;

// 想做頁的清單區塊（17 畫面 10）：有清單才出現；右上「看全部」進清單的列表
export function CollectionShelf({ collections }: { collections: WishCollection[] }) {
  return (
    <section aria-labelledby="wish-collections-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 id="wish-collections-heading" className="m-0 text-caption font-bold text-ink">{t('wishCollection.section')}</h2>
        <Link
          to="/wishes/collections"
          className="relative inline-flex items-center gap-0.5 text-caption font-bold text-brand-text no-underline before:absolute before:-inset-y-3 before:-inset-x-2"
        >
          {t('wishCollection.seeAll')}
          <Icon name="forward" size={16} />
        </Link>
      </div>
      <CollectionGrid collections={collections.slice(0, SHELF_MAX)} />
    </section>
  );
}

// 新清單與改名（17 畫面 10c）。建好回傳清單的 ID
export function CollectionNameDialog({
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
  const [taken, setTaken] = useState(false);
  const [saving, setSaving] = useState(false);
  const title = t(rename ? 'wishCollection.rename' : 'wishCollection.new');

  const save = async (name: string, close: () => void) => {
    const trimmed = name.trim();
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
    <InputDialog
      title={title}
      label={t('wishCollection.name.label')}
      initialValue={rename?.name ?? ''}
      maxLength={max}
      error={taken ? t('wishCollection.nameTaken') : undefined}
      submitLabel={saving ? t('common.loading') : t(rename ? 'common.save' : 'wishCollection.create')}
      busy={saving}
      onChange={() => setTaken(false)}
      onSubmit={(name, close) => void save(name, close)}
      onClose={onClose}
    />
  );
}

// 新增想做的面板裡的「加入清單」（17 畫面 3）：有清單時才出現，可以多選。一個清單一列勾選框，先露幾個，其他的展開看
export function CollectionChecklist({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const collections = useWishCollections();
  const [creating, setCreating] = useState(false);
  const [preselected] = useState(selected);
  const [created, setCreated] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  if (!collections.data || collections.data.length === 0) return null;
  const { rows, hasMore } = checklistRows(collections.data, { preselected, created, expanded });
  const action = 'flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 font-[inherit] text-caption';
  return (
    <div role="group" aria-labelledby="wish-collection-field" className="flex flex-col">
      <span id="wish-collection-field" className="text-caption text-ink-muted">{t('wishCollection.field')}</span>
      {rows.map((c) => (
        <Checkbox
          key={c.id}
          label={<span className="block truncate">{c.name}</span>}
          checked={selected.includes(c.id)}
          onChange={(on) => onChange(on ? [...selected, c.id] : selected.filter((x) => x !== c.id))}
        />
      ))}
      <div className="flex items-center justify-between">
        {hasMore && (
          <button type="button" onClick={() => setExpanded(true)} className={`${action} font-bold text-brand-text`}>
            {t('wishCollection.expand')}
            <Icon name="down" size={16} />
          </button>
        )}
        <button type="button" onClick={() => setCreating(true)} className={`${action} text-ink-muted`}>
          {t('wishCollection.newChip')}
        </button>
      </div>
      {creating && (
        <CollectionNameDialog
          entry="wish_panel"
          onSaved={(id) => {
            setCreated((prev) => [id, ...prev]);
            onChange([...selected, id]);
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}

// 卡片「⋯ 加入清單…」（17 畫面 10d）：先勾選，按「完成」一次存好；沒按就關掉等於取消
export function AddToCollectionsSheet({ wish, onClose }: { wish: WishWithAncestor; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const collections = useWishCollections();
  const items = useCollectionItems();
  const wishes = useWishList();
  const [creating, setCreating] = useState(false);
  // 只記使用者動過的勾選框，其他照雲端的樣子
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const savedIn = (collectionId: string) =>
    (items.data ?? []).some((i) => i.collectionId === collectionId && i.wishId === wish.id);
  const isIn = (collectionId: string) => draft[collectionId] ?? savedIn(collectionId);
  const setIn = (collectionId: string, on: boolean) => setDraft((d) => ({ ...d, [collectionId]: on }));

  const save = async (close: () => void) => {
    const changes = Object.entries(draft).filter(([id, on]) => on !== savedIn(id));
    if (changes.length === 0) {
      close();
      return;
    }
    setSaving(true);
    try {
      // 一個清單一次；中途失敗時面板留著，再按一次就好（重複加、重複拿掉都算成功）
      for (const [collectionId, on] of changes) {
        const res = await updateCollectionItems(collectionId, on ? { add: [wish.id] } : { remove: [wish.id] });
        track('wish_collection.items_changed', { entry: 'add_to_sheet', added: res.added, removed: res.removed });
      }
      refreshCollections(queryClient);
      close();
    } catch {
      refreshCollections(queryClient);
      toast(t('wish.error.generic'));
      setSaving(false);
    }
  };

  const listOf = (collectionId: string) => (wishes.data && items.data ? wishesInCollection(wishes.data, items.data, collectionId) : []);

  return (
    <Sheet
      label={t('wishCollection.addToTitle')}
      onClose={onClose}
      locked={saving}
      footer={(close) => (
        <Button className="w-full" disabled={saving || !collections.data || !items.data} onClick={() => void save(close)}>
          {saving ? t('common.loading') : t('wishCollection.pickDone')}
        </Button>
      )}
    >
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
                  leading={<CollectionCover wishes={collectionCovers(listOf(c.id), items.data ?? [], c.id)} size={40} />}
                  label={c.name}
                  checked={isIn(c.id)}
                  onChange={(on) => setIn(c.id, on)}
                />
              </li>
            ))}
          </ul>
        )}
        {creating && (
          <CollectionNameDialog
            entry="add_to_sheet"
            onSaved={(id) => setIn(id, true)}
            onClose={() => setCreating(false)}
          />
        )}
      </div>
    </Sheet>
  );
}

// 清單頁的「從想做挑…」（17 畫面 10e）：勾的狀態就是在不在這個清單，按「完成」一次存好
export function PickWishesSheet({ collectionId, name, items, onClose }: { collectionId: string; name: string; items: CollectionItem[]; onClose: () => void }) {
  const title = t('wishCollection.pick', { name });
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
      label={title}
      onClose={onClose}
      size="tall"
      locked={saving}
      footer={(close) => (
        <Button className="w-full" disabled={saving} onClick={() => void save(close)}>
          {saving ? t('common.loading') : t('wishCollection.pickDone')}
        </Button>
      )}
    >
      <div className="flex flex-col gap-3">
        <h2 className="m-0 text-card-title font-bold">{title}</h2>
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
      </div>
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
