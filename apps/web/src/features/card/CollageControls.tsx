// 拼一張左下角的「版型」「選照片」與右下角的尺寸切換。左右兩組分開定位，不放在橫跨整個畫面的容器裡
// （貼底的固定元素太寬時，Safari 會把網址列塗成色塊）。
import { useRef } from 'react';
import { t } from '../../i18n/index.ts';
import { useBackLayer } from '../../ui/useBackLayer.ts';
import { useBottomUi } from '../shell/bottomUi.ts';
import { Icon, type IconName } from '../shell/Icon.tsx';
import { FLOATING, FLOATING_ROUND } from './CollageTopBar.tsx';
import type { Layout } from './collage.ts';
import type { CardSize } from './model.ts';

const LAYOUT_ICONS: Record<Layout, IconName> = { mosaic: 'layoutMosaic', full: 'layoutFull', days: 'layoutDays', grid: 'layoutGrid' };
const SIZE_ICONS: [CardSize, IconName][] = [
  ['post', 'ratioTall'],
  ['story', 'ratioStory'],
];
// 寬螢幕時兩組跟著內容欄（560px），不貼在視窗邊
const BOTTOM = 'fixed bottom-0 z-20 flex pb-[calc(16px+env(safe-area-inset-bottom))]';

export function CollageControls({
  layouts,
  layout,
  size,
  choosing,
  onChoosing,
  onLayout,
  onPhotos,
  onSize,
}: {
  layouts: Layout[];
  layout: Layout;
  size: CardSize;
  // 版型選項是不是展開
  choosing: boolean;
  onChoosing: (open: boolean) => void;
  onLayout: (layout: Layout) => void;
  onPhotos: () => void;
  onSize: (size: CardSize) => void;
}) {
  const left = useRef<HTMLDivElement>(null);
  // 提示（例：圖已經下載）放在按鈕上面
  useBottomUi(left);
  useBackLayer('overlay', () => onChoosing(false), choosing);
  return (
    <>
      <div ref={left} className={`${BOTTOM} left-[max(16px,calc(50%-264px))] ${choosing ? 'max-w-[90%] gap-1' : 'gap-2'}`}>
        <button
          type="button"
          aria-label={choosing ? t('card.collage.closeLayouts') : t('card.layout.label')}
          aria-expanded={choosing}
          onClick={() => onChoosing(!choosing)}
          className={FLOATING_ROUND}
        >
          <Icon name={choosing ? 'close' : 'collage'} />
        </button>
        {choosing ? (
          <div role="group" aria-label={t('card.layout.label')} className="collage-options flex gap-1">
            {layouts.map((id) => (
              <button
                key={id}
                type="button"
                aria-label={t(`card.layout.${id}`)}
                aria-pressed={id === layout}
                onClick={() => onLayout(id)}
                className={id === layout ? 'flex size-11 shrink-0 items-center justify-center rounded-full border border-solid border-ink bg-ink p-0 text-bg' : FLOATING_ROUND}
              >
                <Icon name={LAYOUT_ICONS[id]} />
              </button>
            ))}
          </div>
        ) : (
          <button type="button" aria-label={t('card.photos')} onClick={onPhotos} className={FLOATING_ROUND}>
            <Icon name="photoPick" />
          </button>
        )}
      </div>
      {!choosing && (
        <div className={`${BOTTOM} right-[max(16px,calc(50%-264px))]`}>
          <div role="group" aria-label={t('card.size.label')} className={`flex h-11 rounded-full ${FLOATING}`}>
            {SIZE_ICONS.map(([id, icon]) => (
              <button
                key={id}
                type="button"
                aria-label={t(`card.size.${id}`)}
                aria-pressed={id === size}
                onClick={() => onSize(id)}
                className={`flex h-full w-11 items-center justify-center rounded-full border-0 p-0 ${id === size ? 'bg-line text-ink' : 'bg-transparent text-ink-muted'}`}
              >
                <Icon name={icon} />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
