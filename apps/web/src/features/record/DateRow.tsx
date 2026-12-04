import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { dayLabel } from '../mine/model.ts';

// 「做的日期」一列（17 5b）：右邊顯示日期，點了開系統的日期選擇器，最晚到今天
export function DateRow({ value, max, onChange }: { value: string; max: string; onChange: (ymd: string) => void }) {
  return (
    <label className="relative flex min-h-12 w-full items-center gap-3 px-3 py-2 text-list text-ink">
      <Icon name="clock" size={22} />
      <span className="flex-1">{t('record.date.label')}</span>
      <span className="text-caption text-ink-muted">{dayLabel(value)}</span>
      <Icon name="right" size={18} className="text-ink-muted" />
      <input
        type="date"
        value={value}
        max={max}
        aria-label={t('record.date.label')}
        onChange={(e) => {
          const v = e.target.value;
          // 清掉或選了未來的日期：不理它，維持原本的
          if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v <= max) onChange(v);
        }}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {
            /* 不支援就靠瀏覽器原本的行為 */
          }
        }}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </label>
  );
}
