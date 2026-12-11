import type { ReactNode } from 'react';
import { Icon, type IconName } from '../features/shell/Icon.tsx';

// 17 第五節〈標籤〉
type Kind = 'relation' | 'photo' | 'cover' | 'type' | 'method';

const STYLE: Record<Kind, string> = {
  relation: 'rounded-full border border-line px-2.5 py-0.5 text-small text-ink-muted',
  photo: 'rounded-tag bg-bg/75 px-1.5 py-0.5 text-tab text-ink',
  cover: 'rounded-tag bg-brand px-1.5 py-0.5 text-tab font-bold text-on-brand',
  type: 'rounded-tag bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-muted',
  method: 'rounded-tag bg-surface-2 px-2 py-1 text-small text-ink',
};

// icon：文字左邊的小圖示（例「只有自己」的鎖頭）
export function Tag({ kind, icon, children, className = '' }: { kind: Kind; icon?: IconName; children: ReactNode; className?: string }) {
  return (
    <span className={`${icon ? 'inline-flex items-center gap-[3px] whitespace-nowrap' : 'inline-block'} ${STYLE[kind]} ${className}`}>
      {icon && <Icon name={icon} size={12} className="shrink-0" />}
      {children}
    </span>
  );
}
