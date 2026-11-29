import { useEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Icon, type IconName } from '../shell/Icon.tsx';
import type { PantryFilter } from './status.ts';

const OPTION: Record<PantryFilter, { label: string; icon: IconName }> = {
  expiring: { label: 'kitchen.badge.soon', icon: 'clock' },
  use_soon: { label: 'pantry.useSoon', icon: 'bulb' },
  running_low: { label: 'pantry.runningLow', icon: 'batteryLow' },
};
const ORDER: PantryFilter[] = ['expiring', 'use_soon', 'running_low'];

// 動作列左邊的篩選（17〈食材的篩選〉）：沒篩選時是「漏斗 篩選」按鈕，點了下方跳出小選單；
// 選了之後變成「漏斗 快到期 ✕」膠囊，點膠囊換一項、點 ✕ 取消。一次一項，選單只列有東西符合的
export function FilterMenu({ filters, active, onChange }: {
  filters: PantryFilter[];
  active: PantryFilter | null;
  onChange: (filter: PantryFilter | null) => void;
}) {
  const intl = useIntl();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // 點選單外面或按 Esc 就關掉
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (filters.length === 0) return null;
  const options = ORDER.filter((f) => filters.includes(f));
  const menuLabel = intl.formatMessage({ id: 'pantry.filter.aria' });

  function pick(f: PantryFilter) {
    setOpen(false);
    onChange(f === active ? null : f);
  }

  return (
    <div ref={root} className="relative">
      {active ? (
        <div className="flex h-11 items-center rounded-full bg-bulb-soft text-caption font-bold text-ink">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`${menuLabel}：${intl.formatMessage({ id: OPTION[active].label })}`}
            onClick={() => setOpen((v) => !v)}
            className="flex h-11 items-center gap-1 rounded-l-full border-0 bg-transparent pr-1 pl-3 font-[inherit] text-[length:inherit] font-bold text-ink"
          >
            <Icon name="filter" size={18} />
            <FormattedMessage id={OPTION[active].label} />
          </button>
          <button
            type="button"
            aria-label={intl.formatMessage({ id: 'pantry.filter.clear' })}
            onClick={() => onChange(null)}
            className="flex size-11 items-center justify-center rounded-r-full border-0 bg-transparent text-ink"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={menuLabel}
          onClick={() => setOpen((v) => !v)}
          className="flex h-11 items-center gap-1 rounded-card border-0 bg-transparent px-2 font-[inherit] text-caption font-bold text-ink-muted"
        >
          <Icon name="filter" size={18} />
          <FormattedMessage id="pantry.filter.button" />
        </button>
      )}
      {open && (
        <ul
          role="menu"
          aria-label={menuLabel}
          className="absolute top-full left-0 z-20 m-0 mt-1 min-w-44 list-none rounded-card border border-line bg-surface p-1 shadow-md"
        >
          {options.map((f) => (
            <li key={f} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={active === f}
                onClick={() => pick(f)}
                className={`flex min-h-11 w-full items-center gap-2 rounded-card border-0 px-3 text-left text-body text-ink ${
                  active === f ? 'bg-bulb-soft font-bold' : 'bg-transparent'
                }`}
              >
                <Icon name={OPTION[f].icon} size={18} />
                <span className="flex-1">
                  <FormattedMessage id={OPTION[f].label} />
                </span>
                {active === f && <Icon name="check" size={18} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
