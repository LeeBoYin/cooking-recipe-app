import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';
import { useNavigate } from 'react-router';
import { Icon } from './Icon.tsx';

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
  const intl = useIntl();
  const navigate = useNavigate();
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <button
        type="button"
        aria-label={intl.formatMessage({ id: 'common.back' })}
        onClick={onBack ?? (() => void navigate(-1))}
        className="flex size-11 shrink-0 items-center justify-center rounded-card border-0 bg-transparent text-ink"
      >
        <Icon name="back" />
      </button>
      {title ? (
        <h1 className="m-0 min-w-0 flex-1 truncate font-round text-heading leading-tight font-bold">{title}</h1>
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
