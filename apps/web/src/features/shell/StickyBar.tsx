import { useEffect, useState, type ReactNode } from 'react';
import { NEAR_TOP, useNavHidden } from './navVisibility.ts';
import { StatusBarCover } from './StatusBarCover.tsx';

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
      <StatusBarCover />
    </>
  );
}

// 「我和朋友」頁頭像列要不要用縮小版（17 畫面 8）。
// 縮小只在列收起、看不到的時候換：收起動畫（200ms）做完才換成縮小版，所以往下捲時整條列照原本大小往上收，
// 兩個動畫不會同時跑（iOS 的 WebKit 會把縮放中的頭像留在原處）。回到離頂端 NEAR_TOP 以內時放大。
export function useCompactAfterHide(): boolean {
  const hidden = useNavHidden();
  const [compact, setCompact] = useState(() => window.scrollY > NEAR_TOP);
  useEffect(() => {
    if (!hidden) return;
    const id = window.setTimeout(() => setCompact(true), HIDE_MS);
    return () => window.clearTimeout(id);
  }, [hidden]);
  useEffect(() => {
    const onScroll = () => {
      if (window.scrollY <= NEAR_TOP) setCompact(false);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return compact;
}

// 收起動畫的長度（styles.css 的 .nav-motion）
const HIDE_MS = 200;
