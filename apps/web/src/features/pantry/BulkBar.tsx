// 選好食材後固定在分頁列上方的動作列（17〈廚房清單〉）
import { useEffect } from 'react';
import { FormattedMessage } from 'react-intl';
import { Icon, type IconName } from '../shell/Icon.tsx';

export type BulkAction = { key: string; icon: IconName; label: string; danger?: boolean; onClick: () => void };

export function BulkBar({ count, hidden, actions, disabled }: {
  count: number; // 選了幾樣
  hidden: number; // 其中幾樣不在目前的畫面
  actions: BulkAction[];
  disabled: boolean;
}) {
  // 提示（例如沒存成功）移到動作列上面
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--toast-lift', '84px');
    return () => {
      root.removeProperty('--toast-lift');
    };
  }, []);

  return (
    <div className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-10 mx-auto max-w-[560px] px-4">
      <div className="rounded-card border border-line bg-surface px-1 pt-2 pb-1 shadow-[0_2px_12px_rgba(43,38,34,0.18)]">
        <p aria-live="polite" className="m-0 px-2 text-center text-caption text-ink-muted">
          <FormattedMessage id="pantry.select.count" values={{ count, hidden }} />
        </p>
        <div className="grid grid-cols-4">
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              disabled={disabled}
              onClick={a.onClick}
              className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-card border-0 bg-transparent px-0.5 py-1 font-[inherit] text-small leading-tight font-bold disabled:opacity-50 ${a.danger ? 'text-error' : 'text-ink'}`}
            >
              <Icon name={a.icon} size={22} />
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
