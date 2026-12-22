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

// 只有圖示的小切換：同一批內容換個排法時用（朋友頁面的「每一次／每道菜」）。
// 左邊寫目前是哪一種，補足只看圖示猜不出意思；每顆點擊範圍 44px
export function IconTabs<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: { id: T; label: string; icon: IconName }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div className="mb-2.5 flex h-11 items-center justify-between">
      <span aria-hidden className="text-caption text-ink-muted">
        {items.find((item) => item.id === value)?.label}
      </span>
      {/* 底色長條高 40px，用 before 畫：按鈕才能維持 44px 的點擊範圍 */}
      <div
        role="tablist"
        aria-label={label}
        className="relative flex px-0.5 before:absolute before:inset-x-0 before:inset-y-0.5 before:rounded-full before:bg-surface before:content-['']"
      >
        {items.map((item) => {
          const on = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={on}
              aria-label={item.label}
              onClick={() => onChange(item.id)}
              className={`relative grid size-11 place-items-center border-0 bg-transparent p-0 ${on ? 'text-ink' : 'text-ink-muted'}`}
            >
              <span className={`grid h-8 w-10 place-items-center rounded-full ${on ? 'bg-line' : ''}`}>
                <Icon name={item.icon} size={18} solid={on} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
