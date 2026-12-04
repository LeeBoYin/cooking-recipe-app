import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from '../features/shell/Icon.tsx';

// 17 第五節〈按鈕〉：意思明確的小按鈕用圖示按鈕。一定要有文字名稱（label → aria-label），可以按的範圍 44×44px。
// small：看起來 36px，可以按的範圍用 before 延伸到 44px（放在輸入框裡）
// plain：只有圖示；filled：品牌色圓底（輸入框裡的送出）；outline：品牌色外框與圖示（獨立的小動作，例：收尾的編輯名字）；沒有 disabled 時是 ink-muted 圖示
export function IconButton({
  icon,
  label,
  filled = false,
  outline = false,
  small = false,
  size = 22,
  className = '',
  type = 'button',
  ...rest
}: { icon: IconName; label: string; filled?: boolean; outline?: boolean; small?: boolean; size?: number } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'>) {
  const look = filled
    ? 'bg-brand text-on-brand disabled:bg-surface-2 disabled:text-ink-muted'
    : outline
      ? 'bg-transparent text-brand-text disabled:opacity-50'
      : 'bg-transparent text-ink-muted disabled:opacity-50';
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`relative inline-grid ${small ? 'size-9 before:absolute before:-inset-1 before:content-[""]' : 'size-11'} shrink-0 place-items-center rounded-full p-0 ${outline ? 'border border-solid border-brand' : 'border-0'} ${look} ${className}`}
      {...rest}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}
