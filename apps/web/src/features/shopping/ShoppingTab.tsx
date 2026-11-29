import { useEffect, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { parseIngredientNames, sameItem, type ExistingItem } from '@zhusha/ingredients';
import { useCurrentKitchen, useShoppingItems, useShoppingWrite } from '../../data/hooks.ts';
import { addShoppingItems, deleteShoppingItems, updateShoppingItem, type ShoppingItem, type ShoppingPatch } from '../../data/shopping.ts';
import { track } from '../../data/track.ts';
import { InlineAddRow } from '../../ui/InlineAddRow.tsx';
import { shareText } from '../../ui/share.ts';
import { SortableList } from '../../ui/SortableList.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { displayName } from '../pantry/labels.ts';
import { applySort, chunks, draftRows, listText, newShoppingItems, putBack, renameItem, reorderPatches, restoreItems } from './model.ts';
import { ShoppingRow } from './ShoppingRow.tsx';
import { StockSheet } from './StockSheet.tsx';

// 「復原」要留久一點
const UNDO_MS = 6000;

// 廚房頁的「購物清單」：在清單上直接新增、改、刪、排順序；勾起買到的，再一次放進廚房（02 C〈購物清單〉、17）
export function ShoppingTab() {
  const intl = useIntl();
  const { kitchen } = useCurrentKitchen();
  const shopping = useShoppingItems(kitchen?.id);
  const toast = useToast();
  const write = useShoppingWrite(kitchen?.id, (error) => {
    // 剛好被家人加了同一種：唯一索引擋下來
    const taken = (error as { code?: string }).code === '23505';
    toast(intl.formatMessage({ id: taken ? 'shopping.error.taken' : 'shopping.error.write' }));
  });
  const [query, setQuery] = useState('');
  const [stocking, setStocking] = useState<ShoppingItem[]>();
  const items = shopping.data ?? [];
  const checked = items.filter((i) => i.checked);
  const onList = (item: ExistingItem) => items.some((i) => sameItem(i, item));
  const single = parseIngredientNames(query, items).length === 1;

  // 下面有兩顆固定按鈕時，提示移到按鈕上面
  const hasChecked = checked.length > 0;
  useEffect(() => {
    if (!hasChecked) return;
    const root = document.documentElement.style;
    root.setProperty('--toast-lift', '52px');
    return () => {
      root.removeProperty('--toast-lift');
    };
  }, [hasChecked]);

  function add(wanted: ExistingItem[]) {
    const fresh = newShoppingItems(wanted, items);
    if (!kitchen || fresh.length === 0) return;
    const typed = query;
    const ids = new Set(fresh.map((i) => i.id));
    setQuery('');
    write.mutate({
      apply: (list) => [...list, ...draftRows(fresh, list, kitchen.id)],
      revert: (list) => list.filter((i) => !ids.has(i.id)),
      run: async () => {
        try {
          await addShoppingItems(kitchen.id, fresh);
        } catch (error) {
          setQuery((q) => q || typed); // 沒加成功：打的字放回來
          throw error;
        }
        track('shopping.add', { method: 'typed', count: fresh.length });
      },
    });
  }

  function patch(item: ShoppingItem, change: ShoppingPatch, done?: () => void) {
    // 只改回這次動到的欄位
    const before = Object.fromEntries(Object.keys(change).map((k) => [k, item[k as keyof ShoppingPatch]]));
    const set = (values: ShoppingPatch) => (list: ShoppingItem[]) => list.map((i) => (i.id === item.id ? { ...i, ...values } : i));
    write.mutate({
      apply: set(change),
      revert: set(before),
      run: async () => {
        await updateShoppingItem(item.id, change);
        done?.();
      },
    });
  }

  function rename(item: ShoppingItem, input: string) {
    const result = renameItem(item, input, items);
    if (result.kind === 'taken') toast(intl.formatMessage({ id: 'shopping.name.taken' }, { name: input.trim() }));
    if (result.kind === 'save') patch(item, result.patch, () => track('shopping.edit', { field: 'name' }));
  }

  // 刪掉不問，toast 可以復原
  function remove(rows: ShoppingItem[], method: 'row' | 'checked', message: string) {
    if (!kitchen) return;
    const ids = new Set(rows.map((r) => r.id));
    const without = (list: ShoppingItem[]) => list.filter((i) => !ids.has(i.id));
    write.mutate({
      apply: without,
      revert: (list) => putBack(list, rows),
      run: async () => {
        for (const batch of chunks([...ids])) await deleteShoppingItems(batch);
        track('shopping.remove', { method, count: rows.length });
      },
    });
    const restore = () =>
      write.mutate({
        apply: (list) => putBack(list, rows),
        revert: without,
        run: async () => {
          for (const batch of chunks(restoreItems(rows))) await addShoppingItems(kitchen.id, batch);
          track('shopping.restore', { count: rows.length });
        },
      });
    toast(message, { action: { label: intl.formatMessage({ id: 'shopping.undo' }), onClick: restore }, durationMs: UNDO_MS });
  }

  function reorder(activeId: string, overId: string) {
    const patches = reorderPatches(items, activeId, overId);
    if (patches.length === 0) return;
    const before = items.filter((i) => patches.some((p) => p.id === i.id));
    write.mutate({
      apply: (list) => applySort(list, patches),
      revert: (list) => applySort(list, before),
      run: async () => {
        for (const p of patches) await updateShoppingItem(p.id, { sort_key: p.sort_key });
        track('shopping.reorder');
      },
    });
  }

  async function share() {
    const result = await shareText({ title: intl.formatMessage({ id: 'kitchen.tab.shopping' }), text: listText(items) });
    if (result === 'shared' || result === 'copied') track('shopping.share', { method: result === 'shared' ? 'share' : 'copy' });
    if (result === 'copied') toast(intl.formatMessage({ id: 'shopping.share.copied' }));
    if (result === 'failed') toast(intl.formatMessage({ id: 'shopping.share.failed' }));
  }

  return (
    <div className={`flex flex-col gap-3 ${checked.length > 0 ? 'pb-16' : ''}`}>
      {items.length > 0 && (
        <button type="button" onClick={() => void share()} className="flex h-11 items-center gap-1 self-end rounded-card border-0 bg-transparent px-2 text-caption font-bold text-ink-muted">
          <Icon name="share" size={18} />
          <FormattedMessage id="shopping.share" />
        </button>
      )}

      {shopping.isPending ? (
        <p className="m-0 text-caption text-ink-muted"><FormattedMessage id="common.loading" /></p>
      ) : shopping.error && items.length === 0 ? (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="shopping.loadError" /></p>
      ) : items.length === 0 ? (
        <p className="m-0 py-10 text-center font-round text-body"><FormattedMessage id="shopping.empty" /></p>
      ) : (
        <SortableList ids={items.map((i) => i.id)} onReorder={reorder}>
          <ul className="m-0 list-none rounded-card bg-surface p-0">
            {items.map((item) => (
              <li key={item.id} className="border-b border-line-soft last:border-b-0">
                <ShoppingRow
                  item={item}
                  onCheck={(value) => patch(item, { checked: value })}
                  onRename={(value) => rename(item, value)}
                  onNote={(note) => patch(item, { note }, () => track('shopping.edit', { field: 'note' }))}
                  onDelete={() => remove([item], 'row', intl.formatMessage({ id: 'shopping.deleted' }, { name: displayName(item) }))}
                />
              </li>
            ))}
          </ul>
        </SortableList>
      )}

      {/* 清單的最後一列：位置固定，加完游標留在這裡 */}
      <InlineAddRow
        value={query}
        onChange={setQuery}
        items={shopping.data}
        haveLabel="shopping.tag.onList"
        isHave={onList}
        // 打好幾樣時，清單上有的要留在預覽裡標「已有」；打一樣時不能再點
        isCarded={single ? onList : () => false}
        onAdd={add}
        revealKey={items.length}
        bottomInset={checked.length > 0 ? 152 : 96}
      />

      {checked.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(88px+env(safe-area-inset-bottom))] z-10 mx-auto flex max-w-[560px] gap-2 px-4">
          <button
            type="button"
            onClick={() => remove(checked, 'checked', intl.formatMessage({ id: 'shopping.removed' }, { count: checked.length }))}
            className="h-12 flex-1 rounded-card border border-line bg-surface text-body font-bold text-ink shadow-[0_2px_12px_rgba(43,38,34,0.18)]"
          >
            <FormattedMessage id="shopping.removeChecked" />
          </button>
          <button
            type="button"
            onClick={() => setStocking(checked)}
            className="h-12 flex-1 rounded-card border-0 bg-bulb text-body font-bold text-ink shadow-[0_2px_12px_rgba(43,38,34,0.18)]"
          >
            <FormattedMessage id="shopping.stock.button" values={{ count: checked.length }} />
          </button>
        </div>
      )}

      {stocking && kitchen && <StockSheet kitchenId={kitchen.id} items={stocking} onClose={() => setStocking(undefined)} />}
    </div>
  );
}
