import type { ButtonHTMLAttributes } from 'react';

// 17 第五節〈按鈕〉。一個畫面最多一顆 primary。
// primary：brand 底；secondary：surface-2 底；outline：外框小按鈕（動態卡片的「想做」32px；想做卡片的「我做了」36px，用 size="md"；整列寬的動作用 size="lg"，48px）；
// muted：灰色外框小按鈕，放在 outline 旁邊當次要的選擇（歡迎卡片的「不認識」），大小同 outline；text：ink-muted 的文字連結。
type Variant = 'primary' | 'secondary' | 'outline' | 'muted' | 'text';

const BASE = 'inline-flex items-center justify-center gap-2 font-[inherit] disabled:opacity-50';
const STYLE: Record<Variant, string> = {
  primary: 'h-12 rounded-full border-0 bg-brand px-4 text-body font-bold text-on-brand',
  secondary: 'h-12 rounded-full border-0 bg-surface-2 px-4 text-body font-bold text-ink',
  // 看起來 32px 高，可以按的範圍用 before 延伸到 44px
  outline: 'relative h-8 rounded-full border border-solid border-brand bg-transparent px-3.5 text-caption font-bold text-brand-text before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-[""]',
  muted: 'relative h-8 rounded-full border border-solid border-line bg-transparent px-3.5 text-caption font-bold text-ink-muted before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-[""]',
  text: 'min-h-11 border-0 bg-transparent px-1 text-caption text-ink-muted',
};

export function Button({
  variant = 'primary',
  size = 'sm',
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  // outline 預設 32px；size="md" 是 36px（可以按的範圍都延伸到 44px）
  const outlineMd = variant === 'outline' && size === 'md' ? 'h-9 before:-inset-y-1' : '';
  // outline 的 size="lg"：和主要、次要按鈕一樣 48px 高（整列寬的動作，例：產生邀請連結），不用延伸點擊範圍
  const style =
    variant === 'outline' && size === 'lg'
      ? 'h-12 rounded-full border border-solid border-brand bg-transparent px-4 text-body font-bold text-brand-text'
      : STYLE[variant];
  return <button type={type} className={`${BASE} ${style} ${outlineMd} ${className}`} {...rest} />;
}
