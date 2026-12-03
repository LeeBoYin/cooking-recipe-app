import { useRef, type ReactNode } from 'react';
import { useBottomUi } from './bottomUi.ts';

// 內頁固定在底部的動作列：上緣一條 divider。兩顆按鈕時主要動作放右邊、比較寬（17 第四節）。
// 用法：<BottomActionBar secondary={<Button variant="secondary">…</Button>} primary={<Button>…</Button>} />
// 頁面要自己留出底部空間（pb-24 左右）。
export function BottomActionBar({ primary, secondary }: { primary: ReactNode; secondary?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useBottomUi(ref);
  return (
    <div
      ref={ref}
      className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-[560px] border-t border-solid border-divider bg-bg px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)]"
    >
      <div className="flex gap-3">
        {secondary && <div className="flex flex-1 flex-col [&>*]:w-full">{secondary}</div>}
        <div className={`flex flex-col [&>*]:w-full ${secondary ? 'flex-[2]' : 'flex-1'}`}>{primary}</div>
      </div>
    </div>
  );
}
