import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router';
import { Chef } from '../../chef/Chef.tsx';
import { useChef } from '../../chef/useChef.ts';
import { useCurrentKitchen, useEquipmentPhotos, useKitchenEquipment, usePhotoUrls } from '../../data/hooks.ts';
import { ActionBar } from '../kitchen/ActionBar.tsx';
import { ItemCard } from '../kitchen/ItemCard.tsx';
import { StockCard } from '../kitchen/StockCard.tsx';
import { Icon } from '../shell/Icon.tsx';
import { groupEquipment } from './logic.ts';
import { ItemIcon } from '../../icons/ItemIcon.tsx';

// 廚房頁的「廚具」：依分類分組，小卡片網格。刪除在編輯頁。不放大廚的點子、不計次數（02 廚具）
export function EquipmentTab() {
  const chef = useChef();
  const { kitchen } = useCurrentKitchen();
  const equipment = useKitchenEquipment(kitchen?.id);
  const groups = groupEquipment(equipment.data ?? []);
  const photos = useEquipmentPhotos(kitchen?.id).data;
  const thumbPaths = [...(photos?.values() ?? [])].map((p) => p.thumb_path);
  const thumbUrls = usePhotoUrls(thumbPaths).data;
  return (
    <div className="flex flex-col gap-3">
      <ActionBar addTo="/kitchen/equipment/add" addId="equipment.add" />
      {equipment.isPending ? (
        <p className="m-0 text-caption text-ink-muted"><FormattedMessage id="common.loading" /></p>
      ) : equipment.error ? (
        <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="equipment.loadError" /></p>
      ) : groups.length === 0 ? (
        <>
          <StockCard kind="equipment" />
          <div className="flex flex-col items-center py-10 text-center">
            <Chef size={96} mood="quiet" />
            <p className="mt-4 mb-0 font-round text-body">{chef.line('emptyEquipment')}</p>
            <Link to="/kitchen/equipment/inventory" className="mt-4 flex h-11 items-center gap-1 rounded-card bg-bulb-soft px-4 text-caption font-bold text-ink no-underline">
              <Icon name="zonePantry" size={18} />
              <FormattedMessage id="equipment.inventory" />
            </Link>
          </div>
        </>
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-labelledby={`eq-${g.key}`}>
            <h2 id={`eq-${g.key}`} className="mx-0 mt-2 mb-2 font-round text-body font-bold text-ink-muted">
              <FormattedMessage id={`equipment.category.${g.key}`} />
            </h2>
            <ul className="m-0 grid list-none grid-cols-4 gap-x-2 gap-y-3 p-0 pt-2">
              {g.items.map((i) => {
                const thumbUrl = thumbUrls?.[photos?.get(i.id)?.thumb_path ?? ''];
                return (
                  <ItemCard
                    key={i.id}
                    to={`/kitchen/equipment/${i.id}`}
                    name={i.raw_name}
                    visual={
                      thumbUrl ? (
                        <span aria-hidden="true" className="size-[54px] shrink-0 overflow-hidden rounded-full bg-line-soft">
                          <img src={thumbUrl} alt="" className="size-full object-cover" />
                        </span>
                      ) : (
                        <ItemIcon kind="equipment" id={i.equipment_type_id} size={54} />
                      )
                    }
                  />
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
