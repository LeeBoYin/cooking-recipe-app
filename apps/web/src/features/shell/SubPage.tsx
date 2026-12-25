import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { BAR_FADE } from './barFade.ts';
import { hasInAppBack } from './backStack.ts';
import { Icon } from './Icon.tsx';
import { useNavHidden } from './navVisibility.ts';

// 內頁的頂端列：返回（沒有背景色）→ 標題（靠左、單行截斷）→ 右邊的按鈕。
// 有可見標題用 title；沒有就用 srTitle，只給讀屏軟體（17 第四節）。
// pinned：捲動時不收起，給動作放在右邊、要隨時按得到的頁面（編輯紀錄）。
// below：接在列下面、跟著貼頂的一塊，蓋在內容上，出現時不會把內容往下推（儲存的進度）。
// titleShown：標題要淡入淡出時才給（朋友的頁面）；看不到時讀屏軟體照樣念得到。
export function TopBar({
  title,
  titleShown,
  srTitle,
  right,
  onBack,
  pinned = false,
  below,
  className = 'mb-3',
}: {
  title?: string;
  titleShown?: boolean;
  srTitle?: string;
  right?: ReactNode;
  onBack?: () => void;
  pinned?: boolean;
  below?: ReactNode;
  className?: string;
}) {
  const navigate = useNavigate();
  const navHidden = useNavHidden();
  const hidden = navHidden && !pinned;
  // sticky 貼在畫面頂端，往上拉進外層的上方留白，這樣沒捲動時位置不變、貼住時蓋住狀態列的安全區域。
  // 底色是垂直漸層（BAR_FADE）
  return (
    <div
      inert={hidden}
      className={`nav-motion ptr-pin select-none sticky top-0 z-20 -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] flex items-center gap-2 ${BAR_FADE} px-4 pt-[calc(10px+env(safe-area-inset-top))] pb-2.5 ${hidden ? '-translate-y-full' : ''} ${className}`}
    >
      <button
        type="button"
        aria-label={t('common.back')}
        // 沒有上一頁（第 0 筆）時退不回去，改去動態
        onClick={onBack ?? (() => void (hasInAppBack(window.history.state) ? navigate(-1) : navigate('/', { replace: true })))}
        className="flex size-11 shrink-0 items-center justify-center rounded-card border-0 bg-transparent text-ink"
      >
        <Icon name="back" />
      </button>
      {title ? (
        <h1
          className={`m-0 min-w-0 flex-1 truncate text-bar leading-tight font-bold ${titleShown === undefined ? '' : `transition-opacity duration-200 motion-reduce:transition-none ${titleShown ? 'opacity-100' : 'opacity-0'}`}`}
        >
          {title}
        </h1>
      ) : (
        srTitle && <h1 className="sr-only">{srTitle}</h1>
      )}
      {right && <div className="ml-auto flex min-w-0 items-center gap-1">{right}</div>}
      {below && <div className="absolute inset-x-0 top-full border-0 border-b border-solid border-divider bg-bg px-4 pt-2">{below}</div>}
    </div>
  );
}

export function SubPage({
  children,
  right,
  title,
  srTitle,
}: {
  children: ReactNode;
  right?: ReactNode;
  title?: string;
  srTitle?: string;
}) {
  return (
    <section>
      <TopBar title={title} srTitle={srTitle ?? title} right={right} />
      {children}
    </section>
  );
}
