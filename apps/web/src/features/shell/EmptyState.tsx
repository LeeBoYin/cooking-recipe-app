import type { ReactNode } from 'react';

// 空畫面（12 第四節）：插圖（選用）、一句說明，加一個下一步。不顯示任何次數或催促。
// compact：放在頁面中的一個區塊裡時用，上下留白比較少。
export function EmptyState({
  illustration,
  title,
  body,
  action,
  compact = false,
}: {
  illustration?: ReactNode;
  title?: string;
  body?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`flex flex-col items-center gap-3 px-6 text-center ${compact ? 'py-6' : 'py-16'}`}>
      {illustration}
      {title && <p className="m-0 text-card-title font-bold">{title}</p>}
      {body && <p className="m-0 text-caption leading-relaxed text-ink-muted">{body}</p>}
      {action}
    </div>
  );
}
