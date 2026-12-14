import type { ReactNode } from 'react';
import { Icon } from '../features/shell/Icon.tsx';

// 面板裡的一列：左邊縮圖、中間名稱（與一行小字），右邊勾選框（17 畫面 10d、10e）；整列都能點。
// boxStart 把勾選框放到縮圖左邊（畫面 9b 的「選菜」）
export function CheckRow({
  leading,
  label,
  hint,
  checked,
  onChange,
  boxStart = false,
}: {
  leading: ReactNode;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  boxStart?: boolean;
}) {
  return (
    <label className="flex min-h-14 items-center gap-3 py-1 text-list text-ink">
      {leading}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{label}</span>
        {hint && <span className="text-small text-ink-muted">{hint}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={`${boxStart ? '-order-1' : ''} grid size-[22px] shrink-0 place-items-center rounded-tag border ${checked ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-transparent'} peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink`}
      >
        <Icon name="check" size={16} />
      </span>
    </label>
  );
}
