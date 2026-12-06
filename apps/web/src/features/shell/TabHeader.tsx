import type { ReactNode } from 'react';
import { BAR_FADE } from './barFade.ts';
import { Icon, type IconName } from './Icon.tsx';
import { StickyBar } from './StickyBar.tsx';

// 分頁的頂端列：左邊大字頁名，右邊放一顆以上的圖示按鈕（17 第四節）。
// 樣式與收起規則和動態的頂端列相同：貼在畫面頂端，和底部分頁列一起收起與出現。
export function TabHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <StickyBar className={`flex items-center justify-between ${BAR_FADE} px-4 pt-[calc(10px+env(safe-area-inset-top))] pb-2.5`}>
      <h1 className="m-0 min-h-11 truncate text-title font-bold leading-[44px]">{title}</h1>
      <div className="flex items-center">{children}</div>
    </StickyBar>
  );
}

// 頂端列右側的圖示按鈕（44×44）
export function TabHeaderButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: IconName;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-11 place-items-center border-0 bg-transparent text-ink"
    >
      <Icon name={icon} />
    </button>
  );
}
