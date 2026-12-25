import type { ReactNode } from 'react';
import { Icon, type IconName } from '../features/shell/Icon.tsx';

// 17 第五節〈分組的列表〉：一張 surface 卡片，每列至少 48px，列之間 divider。
// 右邊的箭頭要明講 chevron 才出現：頁面上通往下一頁、或點了改目前值的列才用；面板裡的動作選單不用。
export function ListGroup({ children }: { children: ReactNode }) {
  return <div className="shrink-0 overflow-hidden rounded-card bg-surface [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">{children}</div>;
}

export function ListRow({
  label,
  icon,
  iconClassName,
  value,
  danger,
  chevron,
  onClick,
  children,
}: {
  label: string;
  icon?: IconName;
  iconClassName?: string;
  value?: string;
  danger?: boolean;
  chevron?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const cls = `flex min-h-12 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-list ${danger ? 'text-error' : 'text-ink'}`;
  const body = (
    <>
      {icon && <Icon name={icon} size={22} className={iconClassName} />}
      <span className="flex-1">{label}</span>
      {value && <span className="text-caption text-ink-muted">{value}</span>}
      {children}
      {chevron && <Icon name="right" size={18} className="text-ink-muted" />}
    </>
  );
  return onClick ? (
    <button type="button" data-press="fill" onClick={onClick} className={cls}>{body}</button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
