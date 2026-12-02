import type { ReactNode } from 'react';

// 空畫面（12 第四節）：一句說明，加一個下一步。不顯示任何次數或催促。
export function EmptyState({ title, body, action }: { title?: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      {title && <p className="m-0 text-card-title font-bold">{title}</p>}
      {body && <p className="m-0 text-caption leading-relaxed text-ink-muted">{body}</p>}
      {action}
    </div>
  );
}
