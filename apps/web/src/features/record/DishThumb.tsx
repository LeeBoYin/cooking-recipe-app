import { t } from '../../i18n/index.ts';
import { lastDoneParts } from './model.ts';
import { Icon } from '../shell/Icon.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';

// 一道菜代表照的小縮圖（方形、圓角）；沒有照片時是灰底圖示
export function DishThumb({ url, size }: { url: string | undefined; size: 28 | 36 }) {
  const box = size === 28 ? 'size-7' : 'size-9';
  return url ? (
    <SeenImg lazy={false} src={url} alt="" className={`${box} shrink-0 rounded-thumb bg-surface-2 object-cover`} />
  ) : (
    <span aria-hidden className={`${box} grid shrink-0 place-items-center rounded-thumb bg-surface-2 text-ink-muted`}>
      <Icon name="recipes" size={size === 28 ? 16 : 20} />
    </span>
  );
}

// 「上次 11/20」（往年寫成「2025/11/20」）；不顯示做過幾次
export function lastDoneLabel(ymd: string): string {
  const { year, month, day } = lastDoneParts(ymd);
  return t('record.dish.last', { date: `${year ? `${year}/` : ''}${month}/${day}` });
}
