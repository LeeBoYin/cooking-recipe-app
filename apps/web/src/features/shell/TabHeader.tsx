import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';
import { useNavHidden } from './navVisibility.ts';

// 分頁的頂端列：左邊大字頁名，右邊放一顆以上的圖示按鈕（17 第四節）。
// 樣式與收起規則和動態的頂端列相同：貼在畫面頂端，和底部分頁列一起收起與出現。
export function TabHeader({ title, children }: { title: string; children?: ReactNode }) {
  const hidden = useNavHidden();
  return (
    <>
      <div
        inert={hidden}
        className={`nav-motion ptr-pin sticky top-0 z-20 -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] flex items-center justify-between bg-bg px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-1 ${hidden ? '-translate-y-full' : ''}`}
      >
        <h1 className="m-0 min-h-11 truncate text-title font-bold leading-[44px]">{title}</h1>
        <div className="flex items-center">{children}</div>
      </div>
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-20 h-[env(safe-area-inset-top)] bg-bg" />
    </>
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
