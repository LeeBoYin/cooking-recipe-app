import { useState } from 'react';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Icon, type IconName } from './Icon.tsx';

// 一道菜的縮圖：照片（路徑要簽名）或祖先的縮圖網址；都沒有（或載入失敗）是 surface-2 底加圖示。
// 「我們之間」的卡片與「我和朋友」頁的朋友卡片共用。
export function DishThumb({
  item,
  urls,
  icon,
  className,
  iconSize = 20,
}: {
  item: { thumbPath: string | null; thumbUrl: string | null };
  urls: Record<string, string> | undefined;
  icon: IconName;
  className: string;
  iconSize?: number;
}) {
  const [broken, setBroken] = useState(false);
  const src = item.thumbPath ? urls?.[item.thumbPath] : (item.thumbUrl ?? undefined);
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden bg-surface-2 text-ink-muted ${className}`}>
      {src && !broken ? (
        <SeenImg src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="col-start-1 row-start-1 size-full min-h-0 object-cover" />
      ) : item.thumbPath && !broken ? null : ( // 照片還在簽網址：先空著，不閃一下圖示
        <Icon name={icon} size={iconSize} />
      )}
    </span>
  );
}
