import type { MyDish } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { DishThumb, lastDoneLabel } from './DishThumb.tsx';
import type { DishLink } from './model.ts';

// 菜名下面的「同一道菜」卡片（02 A〈是不是以前做過的那道菜〉、17 5b）：接上時說明放在一起，點了換版本；很接近時問一句；新的菜不顯示
export function DishCard({
  link,
  versionName,
  onOpen,
  onYes,
  onNo,
}: {
  link: DishLink;
  // 接上的版本名稱（那道菜有兩個以上的版本時才寫在菜名後面）
  versionName: string | null;
  onOpen: () => void;
  onYes: (dish: MyDish) => void;
  onNo: (dish: MyDish) => void;
}) {
  const dish = link.kind === 'new' ? null : link.dish;
  const urls = usePhotoUrls(dish?.cover_thumb_path ? [dish.cover_thumb_path] : []);
  if (!dish) return null;
  const base = dish.dish_name ?? dish.last_title;
  const name = versionName ? t('record.dish.withVersion', { name: base, version: versionName }) : base;
  const thumb = <DishThumb url={dish.cover_thumb_path ? urls.data?.[dish.cover_thumb_path] : undefined} size={36} />;
  const box = 'rounded-card border border-solid border-line bg-surface';

  if (link.kind === 'ask') {
    return (
      <div className={`${box} flex items-start gap-3 p-3`}>
        {thumb}
        <div className="min-w-0 flex-1">
          <p className="m-0 text-list text-ink">{t('record.dish.ask', { name: base })}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => onYes(dish)} className="h-9 rounded-full border border-solid border-line bg-transparent px-4 font-[inherit] text-caption text-ink">
              {t('record.dish.yes')}
            </button>
            <button type="button" onClick={() => onNo(dish)} className="h-9 rounded-full border border-solid border-line bg-transparent px-4 font-[inherit] text-caption text-ink">
              {t('record.dish.no')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <button type="button" data-press="fill" aria-label={t('record.dish.open')} onClick={onOpen} className={`${box} flex w-full items-center gap-3 p-3 text-left font-[inherit]`}>
      {thumb}
      <span className="min-w-0 flex-1">
        <span className="block text-list text-ink">{t('record.dish.joined', { name })}</span>
        <span className="block text-small text-ink-muted">{lastDoneLabel(dish.last_cooked_on)}</span>
      </span>
      <Icon name="right" size={18} className="text-ink-muted" />
    </button>
  );
}
