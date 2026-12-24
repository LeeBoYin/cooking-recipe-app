// 「拼一張」與「做成圖卡」的頂端列（17 第七節〈拼一張的畫布〉）：固定在畫布上面，不放底色；返回與右邊的按鈕各自有圓底。
// 頁面的程式還在下載時，骨架也用這個，所以放在很小的獨立檔案。
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { hasInAppBack } from '../shell/backStack.ts';
import { Icon } from '../shell/Icon.tsx';

export const FLOATING = 'border border-solid border-line bg-surface/85 text-ink shadow-[var(--nav-shadow)] backdrop-blur-md';
export const FLOATING_ROUND = `flex size-11 shrink-0 items-center justify-center rounded-full p-0 ${FLOATING}`;

// zoomed：拼圖放大時把頁名淡出，免得和拼圖上的字疊在一起（深色模式是白字疊在白底上）
export function CollageTopBar({ title, right, zoomed = false }: { title: string; right?: ReactNode; zoomed?: boolean }) {
  const navigate = useNavigate();
  return (
    // 整列不擋畫布的手勢，只有按鈕可以按
    <div className="pointer-events-none fixed inset-x-0 top-0 z-20 mx-auto flex max-w-[560px] select-none items-center gap-2 px-4 pt-[calc(10px+env(safe-area-inset-top))]">
      <button
        type="button"
        aria-label={t('common.back')}
        // 沒有上一頁（第 0 筆）時退不回去，改去動態
        onClick={() => void (hasInAppBack(window.history.state) ? navigate(-1) : navigate('/', { replace: true }))}
        className={`pointer-events-auto ${FLOATING_ROUND}`}
      >
        <Icon name="back" />
      </button>
      <h1
        className={`m-0 min-w-0 flex-1 truncate text-bar leading-tight font-bold transition-opacity motion-reduce:transition-none ${zoomed ? 'opacity-0' : ''}`}
      >
        {title}
      </h1>
      {right}
    </div>
  );
}
