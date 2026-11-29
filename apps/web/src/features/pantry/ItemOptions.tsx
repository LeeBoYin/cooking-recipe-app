import { useIntl } from 'react-intl';
import type { StorageZone } from '@zhusha/ingredients';
import { DeadlineField } from './DeadlineField.tsx';

const PILL = 'min-h-11 rounded-full border px-4 text-caption';

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`${PILL} ${on ? 'border-ink bg-bulb font-bold text-ink' : 'border-line bg-surface text-ink'}`}
    >
      {label}
    </button>
  );
}

// 食材卡放哪裡以下的部分：標記膠囊（想先用掉、快用完了）和期限。新增與編輯共用
export function ItemOptions({ zone, soon, onSoon, runningLow, onRunningLow, expiresAt, today, onExpiresAt }: {
  zone: StorageZone;
  soon: boolean;
  onSoon: (v: boolean) => void;
  runningLow?: boolean;
  onRunningLow?: (v: boolean) => void; // 沒給就不顯示「快用完了」
  expiresAt: string | null;
  today: string;
  onExpiresAt: (date: string | null) => void;
}) {
  const intl = useIntl();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Toggle label={intl.formatMessage({ id: 'pantry.useSoon' })} on={soon} onChange={onSoon} />
        {onRunningLow && (
          <Toggle label={intl.formatMessage({ id: 'pantry.runningLow' })} on={runningLow === true} onChange={onRunningLow} />
        )}
      </div>
      <DeadlineField value={expiresAt} zone={zone} today={today} onChange={onExpiresAt} />
    </div>
  );
}
