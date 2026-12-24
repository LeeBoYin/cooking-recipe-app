// 「拼一張」與「做成圖卡」左下角的「版型」與其他圖示按鈕、右下角的尺寸切換。左右兩組分開定位，不放在橫跨整個畫面的容器裡
// （貼底的固定元素太寬時，Safari 會把網址列塗成色塊）。
import { useRef } from 'react';
import { t } from '../../i18n/index.ts';
import { useBackLayer } from '../../ui/useBackLayer.ts';
import { useBottomUi } from '../shell/bottomUi.ts';
import { Icon, type IconName } from '../shell/Icon.tsx';
import { FLOATING, FLOATING_ROUND } from './CollageTopBar.tsx';
import type { CardSize } from './model.ts';

export interface LayoutOption<L extends string> {
  id: L;
  label: string;
  icon: IconName;
}

// 「版型」右邊的按鈕：選照片、放心得
export interface Tool {
  icon: IconName;
  label: string;
  // 有給值的是開關
  pressed?: boolean;
  onClick: () => void;
}
const SIZE_ICONS: [CardSize, IconName][] = [
  ['post', 'ratioTall'],
  ['story', 'ratioStory'],
];
// 寬螢幕時兩組跟著內容欄（560px），不貼在視窗邊
const BOTTOM = 'fixed bottom-0 z-20 flex pb-[calc(16px+env(safe-area-inset-bottom))]';
const ON = 'flex size-11 shrink-0 items-center justify-center rounded-full border border-solid border-ink bg-ink p-0 text-bg';

export function CollageControls<L extends string>({
  layouts,
  layout,
  size,
  choosing,
  onChoosing,
  onLayout,
  tools,
  onSize,
}: {
  layouts: LayoutOption<L>[];
  layout: L;
  size: CardSize;
  // 版型選項是不是展開
  choosing: boolean;
  onChoosing: (open: boolean) => void;
  onLayout: (layout: L) => void;
  tools: Tool[];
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
            {layouts.map(({ id, label, icon }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={id === layout}
                onClick={() => onLayout(id)}
                className={id === layout ? ON : FLOATING_ROUND}
              >
                <Icon name={icon} />
              </button>
            ))}
          </div>
        ) : (
          tools.map(({ icon, label, pressed, onClick }) => (
            <button key={label} type="button" aria-label={label} aria-pressed={pressed} onClick={onClick} className={pressed ? ON : FLOATING_ROUND}>
              <Icon name={icon} />
            </button>
          ))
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
