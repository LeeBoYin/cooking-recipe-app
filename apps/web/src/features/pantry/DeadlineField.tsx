import { useIntl } from 'react-intl';
import type { StorageZone } from '@zhusha/ingredients';
import { daysBetween, shortDate } from './dates.ts';
import { QUICK_EXPIRY } from './expiryOptions.ts';

const CHIP = 'flex min-h-11 items-center rounded-full border border-line bg-surface px-3 text-caption text-ink';

// 期限（選填）：快捷按鈕依放哪裡給，最後一顆選日期；選了換成一行「到 12/6（還有 7 天）」（02 期限）
//
// 日期欄位在兩種畫面之間是同一個元素（同一個 key），不會被拿掉再重建：
// iPhone 的 Safari 一打開日曆就先把值設成今天、觸發 change，如果這時欄位被換掉，日曆會跟著關掉、
// 只留下今天。欄位留著，日曆就會繼續開著讓使用者選。選好之後點「到 12/6」那行可以再改日期。
export function DeadlineField({ value, zone, today, onChange }: {
  value: string | null;
  zone: StorageZone;
  today: string;
  onChange: (date: string | null) => void;
}) {
  const intl = useIntl();
  const dateLabel = intl.formatMessage({ id: 'pantry.expiry.date' });
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-small text-ink-muted">{intl.formatMessage({ id: 'pantry.expiry.help' })}</p>
      <div className={value ? 'flex items-center justify-between gap-2' : 'flex flex-wrap gap-2'}>
        {!value &&
          QUICK_EXPIRY[zone].map((q) => (
            <button key={q.id} type="button" onClick={() => onChange(q.apply(today))} className={CHIP}>
              {intl.formatMessage({ id: `pantry.expiry.${q.id}` })}
            </button>
          ))}
        {/* 看起來是一顆 chip（或「到 12/6」那行字），實際點到的是蓋在上面的日期欄位 */}
        <label
          key="date"
          className={`relative focus-within:outline-2 ${value ? 'flex min-h-11 items-center text-body font-bold text-ink' : CHIP}`}
        >
          <span aria-hidden="true">
            {value
              ? intl.formatMessage(
                  { id: value < today ? 'pantry.expiry.untilPast' : 'pantry.expiry.until' },
                  { date: shortDate(value, today), days: daysBetween(today, value) },
                )
              : dateLabel}
          </span>
          <input
            type="date"
            aria-label={dateLabel}
            min={today}
            value={value ?? ''}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker();
              } catch {
                // 不支援的瀏覽器用它自己的點法
              }
            }}
            // 桌面瀏覽器打年份打到一半會是很早以前的日期，那種不算；日曆裡按「清除」是空字串，不動
            onChange={(e) => e.target.value >= today && onChange(e.target.value)}
            className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
          />
        </label>
        {value && (
          <button
            key="clear"
            type="button"
            onClick={() => onChange(null)}
            className="min-h-11 border-0 bg-transparent px-2 text-caption font-bold text-ink underline underline-offset-4"
          >
            {intl.formatMessage({ id: 'pantry.expiry.clear' })}
          </button>
        )}
      </div>
    </div>
  );
}
