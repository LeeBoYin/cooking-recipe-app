import type { ReactNode } from 'react';

// 17 第五節〈標籤〉
type Kind = 'relation' | 'photo' | 'cover' | 'type' | 'method';

const STYLE: Record<Kind, string> = {
  relation: 'rounded-full border border-line px-2.5 py-0.5 text-small text-ink-muted',
  photo: 'rounded-tag bg-bg/75 px-1.5 py-0.5 text-tab text-ink',
  cover: 'rounded-tag bg-brand px-1.5 py-0.5 text-tab font-bold text-on-brand',
  type: 'rounded-tag bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-muted',
  method: 'rounded-tag bg-surface-2 px-2 py-1 text-small text-ink',
};

export function Tag({ kind, children, className = '' }: { kind: Kind; children: ReactNode; className?: string }) {
  return <span className={`inline-block ${STYLE[kind]} ${className}`}>{children}</span>;
}
