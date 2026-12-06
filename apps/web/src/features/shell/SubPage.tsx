import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { Icon } from './Icon.tsx';
import { useNavHidden } from './navVisibility.ts';

// 內頁的頂端列：返回（沒有背景色）→ 標題（靠左、單行截斷）→ 右邊的按鈕。
// 有可見標題用 title；沒有就用 srTitle，只給讀屏軟體（17 第四節）。
export function TopBar({
  title,
  srTitle,
  right,
  onBack,
  className = 'mb-3',
}: {
  title?: string;
  srTitle?: string;
  right?: ReactNode;
  onBack?: () => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const hidden = useNavHidden();
  // sticky 貼在畫面頂端，往上拉進外層的上方留白，這樣沒捲動時位置不變、貼住時蓋住狀態列的安全區域。
  // 底色是垂直漸層：狀態列那一段不透明（和狀態列同色，沒有分界），往下漸漸透出底下的內容，底部約 70%；模糊也從上往下漸入（before 用遮罩）
  return (
    <div
      inert={hidden}
      className={`nav-motion sticky top-0 z-20 -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] flex items-center gap-2 bg-[linear-gradient(to_bottom,var(--color-bg)_0,var(--color-bg)_env(safe-area-inset-top),color-mix(in_srgb,var(--color-bg)_70%,transparent)_100%)] px-4 pt-[calc(10px+env(safe-area-inset-top))] pb-2.5 before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:backdrop-blur-md before:[mask-image:linear-gradient(to_bottom,transparent,black_70%)] ${hidden ? '-translate-y-full' : ''} ${className}`}
    >
      <button
        type="button"
        aria-label={t('common.back')}
        onClick={onBack ?? (() => void navigate(-1))}
        className="flex size-11 shrink-0 items-center justify-center rounded-card border-0 bg-transparent text-ink"
      >
        <Icon name="back" />
      </button>
      {title ? (
        <h1 className="m-0 min-w-0 flex-1 truncate text-bar leading-tight font-bold">{title}</h1>
      ) : (
        srTitle && <h1 className="sr-only">{srTitle}</h1>
      )}
      {right && <div className="ml-auto flex min-w-0 items-center gap-1">{right}</div>}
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
