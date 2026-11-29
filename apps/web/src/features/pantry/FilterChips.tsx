import { FormattedMessage, useIntl } from 'react-intl';
import type { PantryFilter } from './status.ts';

const LABEL: Record<PantryFilter, string> = {
  expiring: 'kitchen.badge.soon',
  running_low: 'pantry.runningLow',
  use_soon: 'pantry.useSoon',
};

// 清單上方的篩選：一次一個，再點一次取消。只給有東西符合的那幾顆
export function FilterChips({ filters, active, onChange }: {
  filters: PantryFilter[];
  active: PantryFilter | null;
  onChange: (filter: PantryFilter | null) => void;
}) {
  const intl = useIntl();
  return (
    <div role="group" aria-label={intl.formatMessage({ id: 'pantry.filter.aria' })} className="flex flex-wrap gap-2">
      {filters.map((f) => (
        <button
          key={f}
          type="button"
          aria-pressed={active === f}
          onClick={() => onChange(active === f ? null : f)}
          className={`relative h-9 rounded-full border px-4 text-caption text-ink after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] ${
            active === f ? 'border-bulb-soft bg-bulb-soft font-bold' : 'border-line bg-surface'
          }`}
        >
          <FormattedMessage id={LABEL[f]} />
        </button>
      ))}
    </div>
  );
}
