import { FormattedMessage, useIntl } from 'react-intl';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Chef } from '../../chef/Chef.tsx';
import { useChef } from '../../chef/useChef.ts';
import { useCurrentKitchen, usePantryItems, useRemovePantryItem, useRestorePantryItem } from '../../data/hooks.ts';
import type { PantryItem } from '../../data/pantry.ts';
import { track } from '../../data/track.ts';
import { ActionBar } from '../kitchen/ActionBar.tsx';
import { ItemCard } from '../kitchen/ItemCard.tsx';
import { StockCard } from '../kitchen/StockCard.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { ZONES, ZONE_ICON, displayName } from './labels.ts';
import { todayIn } from './dates.ts';
import { FilterMenu } from './FilterMenu.tsx';
import { PANTRY_FILTERS, filterItems, parseFilter, statusesOf, type PantryFilter } from './status.ts';
import { ItemIcon } from '../../icons/ItemIcon.tsx';
import { OrganizeSheet } from './voice/OrganizeSheet.tsx';

const FLASH_MS = 600;

// 廚房頁的「食材」：依放哪裡分組，小卡片網格。移除一鍵完成、可以復原（02 食材）
export function PantryTab() {
  const chef = useChef();
  const intl = useIntl();
  const { kitchen } = useCurrentKitchen();
  const pantry = usePantryItems(kitchen?.id);
  const remove = useRemovePantryItem(kitchen?.id);
  const restore = useRestorePantryItem(kitchen?.id);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const today = todayIn(kitchen?.timezone ?? 'Asia/Taipei');

  function onRemove(item: PantryItem) {
    remove.mutate(item.id, {
      onSuccess: () =>
        toast(intl.formatMessage({ id: 'pantry.removed.toast' }, { name: displayName(item) }), {
          action: { label: intl.formatMessage({ id: 'pantry.restore' }), onClick: () => restore.mutate(item.id) },
          durationMs: 6000,
        }),
    });
  }

  // 用說的整理面板；套用後面板收起，改到的卡片閃一下
  const [organizing, setOrganizing] = useState(false);
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set());
  const flashing = !organizing && changed.size > 0;
  useEffect(() => {
    if (!flashing) return;
    const timer = window.setTimeout(() => setChanged(new Set()), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashing]);

  const items = pantry.data ?? [];
  // 移除到一樣都不剩就結束編輯模式：這時沒有「完成」可以按
  if (editing && pantry.data?.length === 0) setEditing(false);
  // 選的篩選放在網址（?filter=expiring），從編輯頁返回時還在。沒有東西符合時當成沒選
  const [params, setParams] = useSearchParams();
  const available = PANTRY_FILTERS.filter((f) => filterItems(items, f, today).length > 0);
  const wanted = parseFilter(params.get('filter'));
  const filter = wanted && available.includes(wanted) ? wanted : null;
  const shown = filter ? filterItems(items, filter, today) : items;

  function onFilter(next: PantryFilter | null) {
    if (next) track('pantry.filter', { filter: next });
    setParams(next ? { filter: next } : {}, { replace: true });
  }

  return (
    <div className="flex flex-col gap-3 pb-16">
      <ActionBar
        left={<FilterMenu filters={available} active={filter} onChange={onFilter} />}
        addTo="/kitchen/pantry/add"
        addId="pantry.add"
        addFocuses
        editing={editing}
        canEdit={items.length > 0}
        onToggleEdit={() => setEditing((v) => !v)}
      />

      {pantry.isPending ? (
        <p className="m-0 text-caption text-ink-muted"><FormattedMessage id="common.loading" /></p>
      ) : pantry.error ? (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.loadError" /></p>
      ) : items.length === 0 ? (
        <>
          <StockCard kind="pantry" />
          <div className="flex flex-col items-center py-10 text-center">
            <Chef size={96} mood="quiet" />
            <p className="mt-4 mb-0 font-round text-body">{chef.line('emptyPantry')}</p>
            <Link to="/kitchen/pantry/add" className="mt-3 flex h-11 items-center rounded-card border-2 border-ink bg-bulb px-4 text-body font-bold text-ink no-underline">
              <FormattedMessage id="pantry.add" />
            </Link>
          </div>
        </>
      ) : (
        ZONES.map((zone) => {
          const inZone = shown.filter((i) => i.zone === zone);
          if (inZone.length === 0) return null;
          return (
            <section key={zone} aria-labelledby={`zone-${zone}`}>
              <h2 id={`zone-${zone}`} className="mx-0 mt-2 mb-2 flex items-center gap-1.5 text-card-title font-bold">
                <Icon name={ZONE_ICON[zone]} size={20} />
                <FormattedMessage id={`pantry.zone.${zone}`} />
              </h2>
              <ul className="m-0 grid list-none grid-cols-4 gap-x-2 gap-y-3 p-0 pt-2">
                {inZone.map((item) => (
                  <ItemCard
                    key={item.id}
                    to={`/kitchen/pantry/${item.id}`}
                    name={displayName(item)}
                    visual={<ItemIcon kind="ingredient" id={item.ingredient_id} size={54} />}
                    badges={statusesOf(item, today)}
                    editing={editing}
                    flash={flashing && changed.has(item.id)}
                    onRemove={() => onRemove(item)}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}

      {remove.isError && (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.error.write" /></p>
      )}

      {kitchen && pantry.data && !editing && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={intl.formatMessage({ id: 'pantry.voice.open' })}
          onClick={() => {
            track('pantry.voice');
            setChanged(new Set());
            setOrganizing(true);
          }}
          className="fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-10 flex size-14 items-center justify-center rounded-full border-2 border-ink bg-bulb text-ink shadow-[0_2px_12px_rgba(43,38,34,0.18)]"
        >
          <Icon name="mic" size={26} />
        </button>
      )}
      {organizing && kitchen && (
        <OrganizeSheet
          kitchenId={kitchen.id}
          items={items}
          today={today}
          onApplied={(ids) => setChanged(new Set(ids))}
          onClose={() => setOrganizing(false)}
        />
      )}
    </div>
  );
}
