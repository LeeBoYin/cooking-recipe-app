import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useBottomUi } from './bottomUi.ts';

// 手機鍵盤開著：版面高度不變、只有可見範圍變矮
function subscribeViewport(onChange: () => void) {
  window.visualViewport?.addEventListener('resize', onChange);
  return () => window.visualViewport?.removeEventListener('resize', onChange);
}
function keyboardOpen() {
  const v = window.visualViewport;
  return !!v && v.height < window.innerHeight - 120;
}

// 內頁固定在底部的動作列：上緣一條 divider。兩顆按鈕時主要動作放右邊、比較寬（17 第四節）。
// 用法：<BottomActionBar secondary={<Button variant="secondary">…</Button>} primary={<Button>…</Button>} />
// 頁面要自己留出底部空間（pb-24 左右）。
// 鍵盤開著時整條收起來：它會貼在鍵盤上方，蓋住正在打的那幾行。
// above：按鈕上方的一塊（發佈與儲存的進度）
export function BottomActionBar({ primary, secondary, above }: { primary: ReactNode; secondary?: ReactNode; above?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useBottomUi(ref);
  const typing = useSyncExternalStore(subscribeViewport, keyboardOpen, () => false);
  return (
    <div
      ref={ref}
      className={`fixed inset-x-0 bottom-0 z-10 mx-auto max-w-[560px] border-t border-solid border-divider bg-bg px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)] ${typing ? 'hidden' : ''}`}
    >
      {above}
      <div className="flex gap-3">
        {secondary && <div className="flex flex-1 flex-col [&>*]:w-full">{secondary}</div>}
        <div className={`flex flex-col [&>*]:w-full ${secondary ? 'flex-[2]' : 'flex-1'}`}>{primary}</div>
      </div>
    </div>
  );
}
