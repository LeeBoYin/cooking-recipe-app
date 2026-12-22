// 17 第五節〈分頁切換〉。segmented：分段切換；underline：底線式。
import { Icon, type IconName } from '../features/shell/Icon.tsx';
import { backToTop } from './PullToRefresh.tsx';

// icon：選取中的那段換成實心版
type Item<T extends string> = { id: T; label: string; icon?: IconName };

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  variant,
  label,
  size = 'md',
  floating = false,
  backToTopOnReselect = true,
}: {
  items: Item<T>[];
  // null 是三段都不選（沒選過比例的舊紀錄）
  value: T | null;
  onChange: (id: T) => void;
  variant: 'segmented' | 'underline';
  label: string;
  // sm：文字 14px、圖示 16px
  size?: 'md' | 'sm';
  // 分段切換浮在捲動的內容上面時用：和底部分頁列同一套膠囊樣式、同樣高 60px。
  // 再點一次目前那一段：捲回最上面，已經在最上面時重新整理（頁面要包 RefreshPage）；這時不呼叫 onChange
  floating?: boolean;
  // floating 時不要「再點一次回到最上面」就關掉（不能捲的全螢幕畫面，例如編輯照片）
  backToTopOnReselect?: boolean;
}) {
  const segmented = variant === 'segmented';
  const small = size === 'sm';
  return (
    <div
      role="tablist"
      aria-label={label}
      className={
        segmented
          ? `flex rounded-full ${floating ? 'h-[60px] border border-solid border-line bg-surface/85 p-1.5 shadow-[var(--nav-shadow)] backdrop-blur-md' : 'bg-surface p-1'}`
          : 'flex border-b border-divider'
      }
    >
      {items.map((item) => {
        const on = item.id === value;
        const cls = segmented
          ? `${on ? 'bg-line font-bold text-ink' : 'bg-transparent text-ink-muted'} min-h-10 flex-1 rounded-full border-0`
          : `${on ? 'border-b-2 border-ink font-bold text-ink' : 'border-b-2 border-transparent text-ink-muted'} min-h-11 flex-1 bg-transparent`;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => (floating && backToTopOnReselect && on ? backToTop({ refresh: true }) : onChange(item.id))}
            className={`${cls} border-x-0 border-t-0 font-[inherit] ${small ? 'text-caption' : 'text-list'}`}
          >
            {item.icon ? (
              <span className="inline-flex items-center justify-center gap-1.5">
                <Icon name={item.icon} size={small ? 16 : 18} solid={on} />
                {item.label}
              </span>
            ) : (
              item.label
            )}
          </button>
        );
      })}
    </div>
  );
}
