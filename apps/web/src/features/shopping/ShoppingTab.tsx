import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Link } from 'react-router';
import { useCheckShoppingItem, useCurrentKitchen, useShoppingItems } from '../../data/hooks.ts';
import type { ShoppingItem } from '../../data/shopping.ts';
import { track } from '../../data/track.ts';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { displayName } from '../pantry/labels.ts';
import { ItemSheet } from './ItemSheet.tsx';
import { listText } from './model.ts';
import { StockSheet } from './StockSheet.tsx';
import { primeKeyboard } from '../../ui/primeKeyboard.ts';

// 廚房頁的「購物清單」：一項一列，勾起買到的，再一次放進廚房（02 C〈購物清單〉、17）
export function ShoppingTab() {
  const intl = useIntl();
  const { kitchen } = useCurrentKitchen();
  const shopping = useShoppingItems(kitchen?.id);
  const check = useCheckShoppingItem(kitchen?.id);
  const toast = useToast();
  const [editing, setEditing] = useState<ShoppingItem>();
  const [stocking, setStocking] = useState<ShoppingItem[]>();
  const items = shopping.data ?? [];
  const checked = items.filter((i) => i.checked);

  async function copy() {
    try {
      await navigator.clipboard.writeText(listText(items));
      track('shopping.copied');
      toast(intl.formatMessage({ id: 'shopping.copied' }));
    } catch {
      toast(intl.formatMessage({ id: 'shopping.copyFailed' }));
    }
  }

  return (
    <div className={`flex flex-col gap-3 ${checked.length > 0 ? 'pb-16' : ''}`}>
      <div className="flex items-center justify-between">
        {items.length > 0 && (
          <button type="button" onClick={() => void copy()} className="flex h-11 items-center gap-1 rounded-card border-0 bg-transparent px-2 text-caption font-bold text-ink-muted">
            <Icon name="copy" size={18} />
            <FormattedMessage id="shopping.copy" />
          </button>
        )}
        <Link to="/kitchen/shopping/add" onClick={primeKeyboard} className="ml-auto flex h-11 items-center gap-1 rounded-card bg-bulb-soft px-3 text-caption font-bold text-ink no-underline">
          <Icon name="plus" size={18} />
          <FormattedMessage id="shopping.add" />
        </Link>
      </div>

      {shopping.isPending ? (
        <p className="m-0 text-caption text-ink-muted"><FormattedMessage id="common.loading" /></p>
      ) : shopping.error && items.length === 0 ? (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="shopping.loadError" /></p>
      ) : items.length === 0 ? (
        <p className="m-0 py-10 text-center font-round text-body"><FormattedMessage id="shopping.empty" /></p>
      ) : (
        <ul className="m-0 list-none rounded-card bg-surface p-0 pr-3">
          {items.map((item) => {
            const name = displayName(item);
            const tag = [
              item.source === 'running_low' && intl.formatMessage({ id: 'shopping.runningLow' }),
              item.note,
            ].filter(Boolean).join(intl.formatMessage({ id: 'pantry.summary.separator' }));
            return (
              <li key={item.id} className="flex items-stretch border-b border-line-soft last:border-b-0">
                <label className="flex min-h-12 w-11 flex-none cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    aria-label={intl.formatMessage({ id: 'shopping.check' }, { name })}
                    checked={item.checked}
                    onChange={(e) => check.mutate({ id: item.id, checked: e.target.checked })}
                    className="size-5 accent-ink"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setEditing(item)}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 py-2 text-left text-body text-ink"
                >
                  <span className={`min-w-0 flex-1 break-words ${item.checked ? 'text-ink-muted line-through' : ''}`}>{name}</span>
                  {tag && <span className="max-w-[55%] truncate text-small text-ink-muted">{tag}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {check.isError && (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="shopping.error.write" /></p>
      )}

      {checked.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(88px+env(safe-area-inset-bottom))] z-10 mx-auto max-w-[560px] px-4">
          <button
            type="button"
            onClick={() => setStocking(checked)}
            className="h-12 w-full rounded-card border-0 bg-bulb text-body font-bold text-ink shadow-[0_2px_12px_rgba(43,38,34,0.18)]"
          >
            <FormattedMessage id="shopping.stock.button" values={{ count: checked.length }} />
          </button>
        </div>
      )}

      {editing && <ItemSheet kitchenId={kitchen?.id} item={editing} onClose={() => setEditing(undefined)} />}
      {stocking && kitchen && <StockSheet kitchenId={kitchen.id} items={stocking} onClose={() => setStocking(undefined)} />}
    </div>
  );
}
