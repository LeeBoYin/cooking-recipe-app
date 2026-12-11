// 17 第五節〈分頁切換〉。segmented：分段切換；underline：底線式。
import { Icon, type IconName } from '../features/shell/Icon.tsx';

type Item<T extends string> = { id: T; label: string; icon?: IconName };

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  variant,
  label,
  size = 'md',
  translucent = false,
}: {
  items: Item<T>[];
  value: T;
  onChange: (id: T) => void;
  variant: 'segmented' | 'underline';
  label: string;
  // sm：文字 14px、圖示 16px
  size?: 'md' | 'sm';
  // 分段切換浮在捲動的內容上面時用：長條的底約 85% 不透明、背後模糊
  translucent?: boolean;
}) {
  const segmented = variant === 'segmented';
  const small = size === 'sm';
  return (
    <div
      role="tablist"
      aria-label={label}
      className={
        segmented
          ? `flex rounded-full p-1 ${translucent ? 'bg-surface/85 backdrop-blur-xl' : 'bg-surface'}`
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
            onClick={() => onChange(item.id)}
            className={`${cls} border-x-0 border-t-0 font-[inherit] ${small ? 'text-caption' : 'text-list'}`}
          >
            {item.icon ? (
              <span className="inline-flex items-center justify-center gap-1.5">
                <Icon name={item.icon} size={small ? 16 : 18} />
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
