import { useEffect, useState, type ReactNode } from 'react';
import { NEAR_TOP, useNavHidden } from './navVisibility.ts';

// 貼在畫面頂端、和底部分頁列一起收起與出現的頂端列外框（17 第四節）。
// 共用的部分：sticky、往上收起、收起後不能點、下拉重新整理時不跟著動（ptr-pin）、蓋住狀態列的安全區域。
// 內容和底色由呼叫端決定（className 放底色、版型）。
export function StickyBar({ className = '', children }: { className?: string; children: ReactNode }) {
  const hidden = useNavHidden();
  return (
    <>
      <div
        inert={hidden}
        className={`nav-motion ptr-pin select-none sticky top-0 z-20 -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] ${className} ${hidden ? '-translate-y-full' : ''}`}
      >
        {children}
      </div>
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-20 h-[env(safe-area-inset-top)] bg-bg" />
    </>
  );
}

// 頁面已經捲離頂端（超過 NEAR_TOP，和導覽「一定顯示」的範圍同一個值）
export function useScrolledAway(): boolean {
  const [away, setAway] = useState(() => window.scrollY > NEAR_TOP);
  useEffect(() => {
    const onScroll = () => setAway(window.scrollY > NEAR_TOP);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return away;
}
