import { useIntl } from 'react-intl';
import type { StorageZone } from '@zhusha/ingredients';
import { DeadlineField } from './DeadlineField.tsx';
import { Icon, type IconName } from '../shell/Icon.tsx';

const PILL = 'min-h-11 rounded-full border px-4 text-caption';

// 標記膠囊：圖示和清單上的狀態小圖示同一個（想先用掉＝燈泡、快用完了＝快沒電的電池）
function Toggle({ label, icon, on, onChange }: { label: string; icon: IconName; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`${PILL} inline-flex items-center gap-1.5 ${on ? 'border-ink bg-bulb font-bold text-ink' : 'border-line bg-surface text-ink'}`}
    >
      <Icon name={icon} size={18} />
      {label}
    </button>
  );
}

// 食材卡放哪裡以下的部分：標記膠囊（想先用掉、快用完了）和期限。新增與編輯共用
export function ItemOptions({ zone, soon, onSoon, runningLow, onRunningLow, expiresAt, today, onExpiresAt }: {
  zone: StorageZone;
  soon: boolean;
  onSoon: (v: boolean) => void;
  runningLow: boolean;
  onRunningLow: (v: boolean) => void;
  expiresAt: string | null;
  today: string;
  onExpiresAt: (date: string | null) => void;
}) {
  const intl = useIntl();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Toggle label={intl.formatMessage({ id: 'pantry.useSoon' })} icon="bulb" on={soon} onChange={onSoon} />
        <Toggle label={intl.formatMessage({ id: 'pantry.runningLow' })} icon="batteryLow" on={runningLow} onChange={onRunningLow} />
      </div>
      <DeadlineField value={expiresAt} zone={zone} today={today} onChange={onExpiresAt} />
    </div>
  );
}
