import { useIntl } from 'react-intl';
import type { StorageZone } from '@zhusha/ingredients';
import { ItemIcon } from '../../icons/ItemIcon.tsx';
import { Icon } from '../shell/Icon.tsx';
import type { Draft } from './addDrafts.ts';
import { shortDate } from './dates.ts';
import { ItemOptions } from './ItemOptions.tsx';
import { ZoneSelect } from './ZoneSelect.tsx';

// 一張食材卡：平常收成一行（圖示、名稱、設定摘要），點一下展開改設定（17 新增食材頁）
export function DraftCard({ draft, zone, today, open, onToggle, onChange, onRemove }: {
  draft: Draft;
  zone: StorageZone; // 畫面上顯示、送出時存的放哪裡
  today: string;
  open: boolean;
  onToggle: () => void;
  onChange: (d: Draft) => void;
  onRemove: () => void;
}) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);
  const summary = [
    t(`pantry.zone.${zone}.short`),
    draft.expires_at &&
      t(draft.expires_at < today ? 'pantry.expiry.untilPast' : 'pantry.summary.until', { date: shortDate(draft.expires_at, today) }),
    draft.want_to_use_soon && t('pantry.useSoon'),
    draft.running_low && t('pantry.runningLow'),
  ].filter(Boolean).join(t('pantry.summary.separator'));
  return (
    <li className="rounded-card bg-surface">
      <div className="flex min-h-14 items-center pl-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-ink"
        >
          <ItemIcon kind="ingredient" id={draft.ingredient_id} size={32} />
          <span className="min-w-0 truncate text-card-title font-bold">{draft.name}</span>
          <span className="ml-auto min-w-0 truncate text-small text-ink-muted">{!open && summary}</span>
          <span aria-hidden="true" className={`text-ink-muted ${open ? 'rotate-180' : ''}`}>▾</span>
        </button>
        <button
          type="button"
          aria-label={intl.formatMessage({ id: 'pantry.card.remove' }, { name: draft.name })}
          onClick={onRemove}
          className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
        >
          <Icon name="close" size={20} />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-3 px-3 pb-3">
          <ZoneSelect value={zone} onChange={(z) => onChange({ ...draft, zone: z as StorageZone })} />
          <ItemOptions
            zone={zone}
            soon={draft.want_to_use_soon}
            onSoon={(want_to_use_soon) => onChange({ ...draft, want_to_use_soon })}
            runningLow={draft.running_low}
            onRunningLow={(running_low) => onChange({ ...draft, running_low })}
            expiresAt={draft.expires_at}
            today={today}
            onExpiresAt={(expires_at) => onChange({ ...draft, expires_at })}
          />
        </div>
      )}
    </li>
  );
}
