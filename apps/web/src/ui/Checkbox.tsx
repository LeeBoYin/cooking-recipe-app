import { useId, type ReactNode } from 'react';
import { Icon } from '../features/shell/Icon.tsx';

// 17 第五節〈勾選框〉：22px，選中 brand 底；整列（文字加說明）都能點，至少 44px 高。
export function Checkbox({
  checked,
  onChange,
  label,
  hint,
  boxEnd = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  // 勾選框放在右邊（人名清單：左邊頭像與名字）
  boxEnd?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={`flex min-h-11 gap-3 py-2 text-list text-ink ${boxEnd ? 'items-center' : 'items-start'}`}>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={`${boxEnd ? 'order-last' : 'mt-0.5'} grid size-[22px] shrink-0 place-items-center rounded-tag border ${checked ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface text-transparent'} peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink`}
      >
        <Icon name="check" size={16} />
      </span>
      <span className={`flex min-w-0 flex-col ${boxEnd ? 'flex-1' : ''}`}>
        <span>{label}</span>
        {hint && <span className="text-small text-ink-muted">{hint}</span>}
      </span>
    </label>
  );
}
