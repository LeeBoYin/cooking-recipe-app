import { FormattedMessage, useIntl } from 'react-intl';
import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { Chef } from '../../chef/Chef.tsx';
import { useChef } from '../../chef/useChef.ts';
import { useCurrentKitchen, usePantryItems } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { ActionBar } from '../kitchen/ActionBar.tsx';
import { ItemCard } from '../kitchen/ItemCard.tsx';
import { StockCard } from '../kitchen/StockCard.tsx';
import { flashFrom } from '../shell/backState.ts';
import { Icon, type IconName } from '../shell/Icon.tsx';
import { ZONES, ZONE_ICON, displayName } from './labels.ts';
import { allFlagged, type BulkFlag } from './bulk.ts';
import { BulkBar } from './BulkBar.tsx';
import { useBulkActions } from './useBulkActions.ts';
import { todayIn } from './dates.ts';
import { FilterMenu } from './FilterMenu.tsx';
import { PANTRY_FILTERS, filterItems, parseFilter, sortItems, statusesOf, type PantryFilter } from './status.ts';
import { ItemIcon } from '../../icons/ItemIcon.tsx';
import { OrganizeSheet } from './voice/OrganizeSheet.tsx';

const FLASH_MS = 600;

// 廚房頁的「食材」：依放哪裡分組，小卡片網格。可以一次選好幾樣做批次動作（02 食材）
export function PantryTab() {
  const chef = useChef();
  const intl = useIntl();
  const { kitchen } = useCurrentKitchen();
  const pantry = usePantryItems(kitchen?.id);
  // 選取模式：null 是沒在選。記食材的 ID，切換篩選時保留
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const bulk = useBulkActions(kitchen?.id, () => setPicked(null));
  const today = todayIn(kitchen?.timezone ?? 'Asia/Taipei');

  // 改到的卡片閃一下：編輯頁存檔回來（router state），或用說的整理面板套用後收起
  const [organizing, setOrganizing] = useState(false);
  const returned = flashFrom(useLocation().state);
  const [changed, setChanged] = useState<ReadonlySet<string>>(() => new Set(returned ? [returned] : []));
  const flashing = !organizing && changed.size > 0;
  useEffect(() => {
    if (!flashing) return;
    const timer = window.setTimeout(() => setChanged(new Set()), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashing]);

  const items = pantry.data ?? [];
  // 一樣都不剩就結束選取模式
  if (picked && pantry.data?.length === 0) setPicked(null);
  // 選的篩選放在網址（?filter=expiring），從編輯頁返回時還在。沒有東西符合時當成沒選
  const [params, setParams] = useSearchParams();
  const available = PANTRY_FILTERS.filter((f) => filterItems(items, f, today).length > 0);
  const wanted = parseFilter(params.get('filter'));
  const filter = wanted && available.includes(wanted) ? wanted : null;
  const shown = filter ? filterItems(items, filter, today) : items;

  // 只算還在的：剛被家人移除的不算
  const selected = picked ? items.filter((i) => picked.has(i.id)) : [];
  const shownIds = new Set(shown.map((i) => i.id));
  const allShown = shown.length > 0 && shown.every((i) => picked?.has(i.id));

  function toggle(ids: string[], on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const flagAction = (flag: BulkFlag, key: 'useSoon' | 'runningLow', icon: IconName) => ({
    key,
    icon,
    label: intl.formatMessage({ id: `pantry.bulk.${key}.${allFlagged(selected, flag) ? 'off' : 'on'}` }),
    onClick: () => bulk.flag(selected, flag),
  });

  function onFilter(next: PantryFilter | null) {
    if (next) track('pantry.filter', { filter: next });
    setParams(next ? { filter: next } : {}, { replace: true });
  }

  return (
    <div className={`flex flex-col gap-3 ${selected.length > 0 ? 'pb-28' : 'pb-16'}`}>
      <ActionBar
        left={<FilterMenu filters={available} active={filter} onChange={onFilter} />}
        addTo="/kitchen/pantry/add"
        addId="pantry.add"
        addFocuses
        select={{
          active: !!picked,
          canSelect: items.length > 0,
          allShown,
          onToggle: () => setPicked((prev) => (prev ? null : new Set())),
          onToggleAll: () => toggle([...shownIds], !allShown),
        }}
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
          const inZone = sortItems(shown.filter((i) => i.zone === zone), today);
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
                    flash={flashing && changed.has(item.id)}
                    selection={picked ? { selected: picked.has(item.id), onToggle: () => toggle([item.id], !picked.has(item.id)) } : undefined}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}

      {selected.length > 0 && (
        <BulkBar
          count={selected.length}
          hidden={selected.filter((i) => !shownIds.has(i.id)).length}
          disabled={bulk.pending}
          actions={[
            { key: 'shopping', icon: 'cart', label: intl.formatMessage({ id: 'pantry.bulk.shopping' }), onClick: () => bulk.addToShopping(selected) },
            flagAction('want_to_use_soon', 'useSoon', 'bulb'),
            flagAction('running_low', 'runningLow', 'batteryLow'),
            { key: 'remove', icon: 'trash', label: intl.formatMessage({ id: 'pantry.remove' }), danger: true, onClick: () => bulk.remove(selected) },
          ]}
        />
      )}

      {kitchen && pantry.data && !picked && (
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
