// 「拼一張」與「做成圖卡」左下角的「版型」與其他圖示按鈕，右下角的切換。左右兩組分開定位，不放在橫跨整個畫面的容器裡
// （貼底的固定元素太寬時，Safari 會把網址列塗成色塊）。
import { useRef, type ReactNode } from 'react';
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

// 「版型」右邊的按鈕：選照片
export interface Tool {
  icon: IconName;
  label: string;
  onClick: () => void;
}

/** 一條膠囊幾格、選中的 line 底：尺寸、有圖有文｜只有圖 */
export function Segmented<V extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: readonly { id: V; label: string; icon: IconName }[];
  value: V;
  onSelect: (id: V) => void;
}) {
  return (
    <div role="group" aria-label={label} className={`flex h-11 shrink-0 rounded-full ${FLOATING}`}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-label={option.label}
          aria-pressed={option.id === value}
          onClick={() => onSelect(option.id)}
          className={`flex h-full w-11 items-center justify-center rounded-full border-0 p-0 ${option.id === value ? 'bg-line text-ink' : 'bg-transparent text-ink-muted'}`}
        >
          <Icon name={option.icon} />
        </button>
      ))}
    </div>
  );
}
const SIZE_ICONS: [CardSize, IconName][] = [
  ['post', 'ratioTall'],
  ['story', 'ratioStory'],
];
// 寬螢幕時兩組跟著內容欄（560px），不貼在視窗邊
const BOTTOM = 'fixed bottom-0 z-20 flex pb-[calc(16px+env(safe-area-inset-bottom))]';
// 版型選項：圖示下面直接寫名稱，不用點了才知道是哪一種。和圓鈕一樣寬，五個加上 ✕ 在 320px 的螢幕也放得下
const OPTION = 'flex h-14 w-11 shrink-0 flex-col items-center justify-center gap-1 rounded-[14px] p-0';
const OPTION_ON = 'border border-solid border-ink bg-ink text-bg';

export interface Layouts<L extends string> {
  options: LayoutOption<L>[];
  selected: L;
  onSelect: (layout: L) => void;
}

export function CollageControls<L extends string>({
  layouts,
  size,
  choosing,
  onChoosing,
  tools,
  toggle,
  onSize,
}: {
  // 沒有版型可以選的畫面（紀錄圖卡）不帶
  layouts?: Layouts<L>;
  size: CardSize;
  // 版型選項是不是展開
  choosing: boolean;
  onChoosing: (open: boolean) => void;
  tools: Tool[];
  // 尺寸切換左邊的切換
  toggle?: ReactNode;
  onSize: (size: CardSize) => void;
}) {
  const left = useRef<HTMLDivElement>(null);
  // 更新提示放在按鈕上面
  useBottomUi(left);
  useBackLayer('overlay', () => onChoosing(false), choosing);
  return (
    <>
      <div ref={left} className={`${BOTTOM} left-[max(16px,calc(50%-264px))] items-end ${choosing ? 'max-w-[90%] gap-1' : 'gap-2'}`}>
        {layouts && (
          <button
            type="button"
            aria-label={choosing ? t('card.collage.closeLayouts') : t('card.layout.label')}
            aria-expanded={choosing}
            onClick={() => onChoosing(!choosing)}
            className={FLOATING_ROUND}
          >
            <Icon name={choosing ? 'close' : 'collage'} />
          </button>
        )}
        {layouts && choosing ? (
          <div role="group" aria-label={t('card.layout.label')} className="collage-options flex gap-1">
            {layouts.options.map(({ id, label, icon }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={id === layouts.selected}
                onClick={() => layouts.onSelect(id)}
                className={`${OPTION} ${id === layouts.selected ? OPTION_ON : FLOATING}`}
              >
                <Icon name={icon} size={20} />
                <span className="text-tab leading-none">{label}</span>
              </button>
            ))}
          </div>
        ) : (
          tools.map(({ icon, label, onClick }) => (
            <button key={label} type="button" aria-label={label} onClick={onClick} className={FLOATING_ROUND}>
              <Icon name={icon} />
            </button>
          ))
        )}
      </div>
      {!choosing && (
        <div className={`${BOTTOM} right-[max(16px,calc(50%-264px))] gap-2`}>
          {toggle}
          <Segmented
            label={t('card.size.label')}
            options={SIZE_ICONS.map(([id, icon]) => ({ id, icon, label: t(`card.size.${id}`) }))}
            value={size}
            onSelect={onSize}
          />
        </div>
      )}
    </>
  );
}
