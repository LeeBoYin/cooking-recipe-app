import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import type { StorageZone } from '@zhusha/ingredients';
import { useLastZones, usePantryItems, useStockShoppingItems } from '../../data/hooks.ts';
import type { ShoppingItem } from '../../data/shopping.ts';
import { track } from '../../data/track.ts';
import { ItemIcon } from '../../icons/ItemIcon.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { displayName } from '../pantry/labels.ts';
import { ZoneSelect } from '../pantry/ZoneSelect.tsx';
import { useToast } from '../shell/Toast.tsx';
import { stockBatches, stockZone } from './model.ts';

// 「放進廚房」的確認面板：列出勾起來的，預設全選；每一樣可以改放哪裡（17〈購物清單〉）
export function StockSheet({ kitchenId, items, onClose }: { kitchenId: string; items: ShoppingItem[]; onClose: () => void }) {
  const intl = useIntl();
  const toast = useToast();
  const pantry = usePantryItems(kitchenId);
  const lastZones = useLastZones(kitchenId);
  const stock = useStockShoppingItems(kitchenId);
  const [keep, setKeep] = useState(() => new Set(items.map((i) => i.id)));
  const [chosen, setChosen] = useState<Record<string, StorageZone>>({});
  const [openId, setOpenId] = useState<string>();
  // 要先知道廚房有什麼、上次放哪裡，畫面上看到的才會是實際存的
  const ready = !!pantry.data && !!lastZones.data;
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);

  function toggle(id: string) {
    setKeep((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function confirm(close: () => void) {
    if (!pantry.data || !lastZones.data) return;
    stock.mutate(stockBatches(items, keep, chosen, pantry.data, lastZones.data), {
      onSuccess: () => {
        const stocked = keep.size;
        track('shopping.stock', { stocked: Math.min(stocked, 100), skipped: Math.min(items.length - stocked, 100) });
        toast(intl.formatMessage({ id: 'shopping.stock.done' }, { count: stocked }));
        close();
      },
    });
  }

  // 清單剛被家人改過（那一項不見了）：關掉再開就是新的清單
  const changed = (stock.error as { message?: string } | null)?.message === 'shopping_item_not_found';

  return (
    <Sheet label={t('shopping.stock.title')} onClose={onClose} locked={stock.isPending}>
      {(requestClose) => (
        <>
          <div className="flex flex-col gap-0.5">
            <h2 className="m-0 font-round text-card-title"><FormattedMessage id="shopping.stock.title" /></h2>
            <span className="text-small text-ink-muted"><FormattedMessage id="shopping.stock.hint" /></span>
          </div>
          <ul className="m-0 list-none rounded-card bg-surface p-0 pr-3">
            {items.map((item) => {
              const name = displayName(item);
              const kept = keep.has(item.id);
              const zone = ready ? stockZone(item, chosen[item.id], pantry.data, lastZones.data) : undefined;
              const open = openId === item.id && kept;
              return (
                <li key={item.id} className="border-b border-line-soft last:border-b-0">
                  <div className="flex min-h-14 items-center">
                    <label className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <span className="flex w-11 flex-none justify-center">
                        <input type="checkbox" checked={kept} onChange={() => toggle(item.id)} className="size-5 accent-ink" />
                      </span>
                      <ItemIcon kind="ingredient" id={item.ingredient_id} size={32} />
                      <span className={`min-w-0 break-words text-body ${kept ? '' : 'text-ink-muted'}`}>{name}</span>
                    </label>
                    {kept && zone && (
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-label={t('shopping.stock.zone', { name, zone: t(`pantry.zone.${zone}.short`) })}
                        onClick={() => setOpenId(open ? undefined : item.id)}
                        className="ml-2 min-h-11 flex-none rounded-full border border-line bg-surface px-3 text-caption text-ink"
                      >
                        {t(`pantry.zone.${zone}.short`)} <span aria-hidden="true">▾</span>
                      </button>
                    )}
                  </div>
                  {open && zone && (
                    <div className="pb-3 pl-3">
                      <ZoneSelect
                        value={zone}
                        onChange={(z) => {
                          setChosen((c) => ({ ...c, [item.id]: z as StorageZone }));
                          setOpenId(undefined);
                        }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {(stock.isError || pantry.isError || lastZones.isError) && (
            <p role="alert" className="m-0 text-caption text-error">
              <FormattedMessage id={changed ? 'shopping.stock.changed' : 'shopping.error.write'} />
            </p>
          )}
          <button
            type="button"
            disabled={!ready || stock.isPending}
            onClick={() => confirm(requestClose)}
            className="h-12 flex-none rounded-card border-0 bg-bulb text-body font-bold text-ink disabled:opacity-50"
          >
            {stock.isPending ? (
              <FormattedMessage id="common.saving" />
            ) : (
              <FormattedMessage id="shopping.stock.confirm" values={{ count: keep.size }} />
            )}
          </button>
        </>
      )}
    </Sheet>
  );
}
